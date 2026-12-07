// ============================================================
//  send-shift-report — emails an end-of-shift report (Gmail SMTP or Resend)
//  DEPLOYED ON SUPABASE AS "Email-Handler" (the client calls that name).
// ------------------------------------------------------------
//  Security (2026-12-07):
//   * Caller must be a signed-in, APPROVED (status = 'active')
//     portal user. Anonymous calls and pending accounts get 401/403.
//   * Every value placed in the HTML is escaped; a client-supplied
//     `html` body is ignored, so this can't be used to send
//     arbitrary HTML from our domain.
//   * Recipients are limited to (a) emails of active portal users
//     and (b) domains in ALLOWED_RECIPIENT_DOMAINS (comma list,
//     default "richmix.org.uk"). Others are skipped and returned
//     in `rejected`. Max 25 recipients per call.
//
//  Sending provider (first one configured wins):
//   1. SMTP (e.g. a Gmail account) - secrets SMTP_USER + SMTP_PASS
//      (Gmail: a 16-char App Password, needs 2-Step Verification).
//      Optional SMTP_HOST (default smtp.gmail.com), SMTP_PORT (465).
//      Uses implicit TLS on 465: Supabase blocks outbound 25 and 587.
//      The From ADDRESS is always SMTP_USER (Gmail rewrites anything
//      else, and a foreign From would fail DMARC); EMAIL_FROM only
//      supplies the display name in this mode.
//   2. Resend - secret RESEND_API_KEY, From = EMAIL_FROM.
//   Neither set -> 503, so the client falls back to "Open in Email App".
//
//  Other secrets (optional): EMAIL_FROM, EMAIL_REPLY_TO (where replies
//  go, e.g. tech@richmix.org.uk), ALLOWED_RECIPIENT_DOMAINS.
//  SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by the
//  Edge runtime automatically.
//  Single self-contained file so it can be pasted into the
//  Supabase dashboard editor.
// ============================================================
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const SMTP_USER = (Deno.env.get("SMTP_USER") || "").trim();
const SMTP_PASS = (Deno.env.get("SMTP_PASS") || "").replace(/\s+/g, ""); // Gmail shows app passwords with spaces
const SMTP_HOST = (Deno.env.get("SMTP_HOST") || "smtp.gmail.com").trim();
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") || 465);
const SMTP_FROM = Deno.env.get("EMAIL_FROM") || "Rich Mix Tech Portal <tech@richmix.org.uk>";
const REPLY_TO = (Deno.env.get("EMAIL_REPLY_TO") || "").trim();

// "Name <addr>" -> "Name" (or a default) for use with the SMTP account address.
function displayName(from: string): string {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*</);
  const name = (m ? m[1] : "").replace(/[\r\n"<>]/g, "").trim();
  return name || "Rich Mix Tech Portal";
}
const ALLOWED_DOMAINS = (Deno.env.get("ALLOWED_RECIPIENT_DOMAINS") || "richmix.org.uk")
  .split(",").map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
const MAX_RECIPIENTS = 25;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => "\\" + c);
}

const EMAIL_RE = /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/;

// Verify the caller's Supabase session and that they're an active portal user.
async function requireActiveUser(req: Request, admin: ReturnType<typeof createClient>) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { error: "Sign in required", status: 401 } as const;
  const { data, error } = await admin.auth.getUser(token);
  const email = data?.user?.email;
  if (error || !email) return { error: "Invalid or expired session", status: 401 } as const;
  const { data: profile } = await admin.from("users")
    .select("id, email, status")
    .ilike("email", escapeLike(email))
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  if (!profile) return { error: "Your portal account is not approved", status: 403 } as const;
  return { email } as const;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) return json({ error: "Function is missing Supabase environment" }, 500);
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

    const caller = await requireActiveUser(req, admin);
    if ("error" in caller) return json({ error: caller.error }, caller.status);

    let payload: Record<string, any>;
    try { payload = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const { to, subject: rawSubject, body, event, report } = payload || {};

    // ---- Recipients: dedupe, validate, allowlist ----
    const requested = (Array.isArray(to) ? to : (to ? [to] : []))
      .map((r: unknown) => String(r || "").trim().toLowerCase())
      .filter(Boolean);
    const unique = Array.from(new Set(requested));
    if (!unique.length) return json({ error: "Missing required field: to (recipient list)" }, 400);
    if (unique.length > MAX_RECIPIENTS) return json({ error: `Too many recipients (max ${MAX_RECIPIENTS})` }, 400);

    const { data: activeUsers } = await admin.from("users").select("email").eq("status", "active");
    const userEmails = new Set((activeUsers || []).map((u: any) => String(u.email || "").toLowerCase()));
    const recipients: string[] = [];
    const rejected: string[] = [];
    for (const r of unique) {
      const domain = r.split("@")[1] || "";
      if (EMAIL_RE.test(r) && (userEmails.has(r) || ALLOWED_DOMAINS.includes(domain))) recipients.push(r);
      else rejected.push(r);
    }
    if (!recipients.length) {
      return json({ error: "None of the recipients are allowed", rejected }, 400);
    }

    const subject = String(rawSubject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    if (!subject) return json({ error: "Missing required field: subject" }, 400);

    const submittedAt = report?.submittedAt ? new Date(report.submittedAt) : new Date();
    const submittedStr = isNaN(submittedAt.getTime())
      ? new Date().toLocaleString("en-GB", { timeZone: "Europe/London" })
      : submittedAt.toLocaleString("en-GB", { timeZone: "Europe/London" });
    const space = Array.isArray(event?.space) ? event.space.join(", ") : event?.space;

    const emailHtml = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 640px; margin: 0 auto; padding: 24px; color: #1e293b; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px;">
        <div style="border-bottom: 2px solid #0ea5e9; padding-bottom: 12px; margin-bottom: 20px;">
          <h2 style="margin: 0; color: #0f172a; font-size: 20px;">Rich Mix Technical Operations</h2>
          <p style="margin: 4px 0 0 0; color: #64748b; font-size: 14px;">End of Shift Report</p>
        </div>

        <div style="background: #f8fafc; padding: 16px; border-radius: 6px; margin-bottom: 20px; border: 1px solid #e2e8f0;">
          <h3 style="margin: 0 0 8px 0; color: #0f172a; font-size: 16px;">${esc(subject)}</h3>
          <p style="margin: 4px 0; font-size: 13px; color: #475569;"><strong>Submitted By:</strong> ${esc(report?.author || "Technician")}</p>
          <p style="margin: 4px 0; font-size: 13px; color: #475569;"><strong>Timestamp:</strong> ${esc(submittedStr)}</p>
          ${space ? `<p style="margin: 4px 0; font-size: 13px; color: #475569;"><strong>Space:</strong> ${esc(space)}</p>` : ""}
          ${event?.date ? `<p style="margin: 4px 0; font-size: 13px; color: #475569;"><strong>Event Date:</strong> ${esc(event.date)}</p>` : ""}
        </div>

        <div style="margin-bottom: 16px;">
          <h4 style="margin: 0 0 6px 0; color: #0f172a; font-size: 14px; text-transform: uppercase; letter-spacing: 0.5px;">1. Shift Summary</h4>
          <div style="background: #ffffff; padding: 12px; border-left: 3px solid #0ea5e9; font-size: 14px; line-height: 1.5; white-space: pre-wrap; background-color: #f1f5f9; border-radius: 0 4px 4px 0;">${esc(report?.summary || "No summary provided.")}</div>
        </div>

        <div style="margin-bottom: 16px;">
          <h4 style="margin: 0 0 6px 0; color: #0f172a; font-size: 14px; text-transform: uppercase; letter-spacing: 0.5px;">2. Issues & Equipment Faults</h4>
          <div style="background: #ffffff; padding: 12px; border-left: 3px solid ${report?.issues ? "#ef4444" : "#10b981"}; font-size: 14px; line-height: 1.5; white-space: pre-wrap; background-color: #f1f5f9; border-radius: 0 4px 4px 0;">${esc(report?.issues || "None reported (All equipment operational).")}</div>
        </div>

        <div style="margin-bottom: 20px;">
          <h4 style="margin: 0 0 6px 0; color: #0f172a; font-size: 14px; text-transform: uppercase; letter-spacing: 0.5px;">3. Handover & Follow-Up</h4>
          <div style="background: #ffffff; padding: 12px; border-left: 3px solid #8b5cf6; font-size: 14px; line-height: 1.5; white-space: pre-wrap; background-color: #f1f5f9; border-radius: 0 4px 4px 0;">${esc(report?.followUp || "None required.")}</div>
        </div>

        <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; margin-top: 24px; font-size: 12px; color: #94a3b8; text-align: center;">
          Sent automatically via Rich Mix Technical Portal
        </div>
      </div>
    `;

    const text = String(body || subject).slice(0, 20000);
    const replyTo = EMAIL_RE.test(REPLY_TO.toLowerCase()) ? REPLY_TO : undefined;

    // ---- 1. SMTP (Gmail etc.) ----
    if (SMTP_USER && SMTP_PASS) {
      const client = new SMTPClient({
        connection: {
          hostname: SMTP_HOST,
          port: SMTP_PORT,
          tls: true,
          auth: { username: SMTP_USER, password: SMTP_PASS },
        },
      });
      try {
        await client.send({
          from: `${displayName(SMTP_FROM)} <${SMTP_USER}>`,
          to: recipients,
          ...(replyTo ? { replyTo } : {}),
          subject,
          content: text,
          html: emailHtml,
        });
      } catch (e: any) {
        // Don't echo provider internals to the browser; the log has details.
        console.error("[send-shift-report] SMTP send failed:", e && e.message);
        return json({ ok: false, provider: "smtp", error: "Email provider rejected the message (check SMTP_USER / SMTP_PASS)", recipients, rejected }, 502);
      } finally {
        try { await client.close(); } catch { /* already closed */ }
      }
      return json({ ok: true, provider: "smtp", recipients, rejected });
    }

    // ---- 2. Resend ----
    if (RESEND_API_KEY) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
        body: JSON.stringify({
          from: SMTP_FROM,
          to: recipients,
          ...(replyTo ? { reply_to: replyTo } : {}),
          subject,
          html: emailHtml,
          text,
        }),
      });
      const data = await res.json().catch(() => ({}));
      return json({ ok: res.ok, provider: "resend", data, recipients, rejected }, res.ok ? 200 : res.status);
    }

    // ---- No provider: report failure (503) so the client falls back to
    // "Open in Email App" instead of believing the report was sent. ----
    console.warn("No email provider configured. Email NOT sent:", { to: recipients, subject });
    return json({
      ok: false,
      mode: "logged",
      error: "Email not sent: set SMTP_USER + SMTP_PASS (or RESEND_API_KEY) on Supabase.",
      recipients,
      rejected,
      subject,
    }, 503);
  } catch (err: any) {
    console.error("[send-shift-report]", err);
    return json({ ok: false, error: "Failed to dispatch email" }, 500);
  }
});

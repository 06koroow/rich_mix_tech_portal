// ============================================================
//  Email-Handler — every email the Tech Portal sends goes through here.
//  (File lives in send-shift-report/ for history; it is DEPLOYED ON
//  SUPABASE AS "Email-Handler", which is the name the client calls.)
// ------------------------------------------------------------
//  Kinds of email (payload.kind):
//   * "shift_report"   (default) end-of-shift report from Advancing
//   * "notification"   generic portal notification: Hires Desk,
//                      task/fault assignment, account approved, rota
//                      PDF. Optional single PDF attachment.
//   * "access_request" sent by a PENDING user after signing up; the
//                      recipients (admins + technical managers) are
//                      chosen here, never by the client. Once per
//                      email address per 7 days.
//   * "shift_reminders" called by a Supabase cron job (not a person):
//                      emails everyone with a CONFIRMED shift tomorrow.
//                      Needs header x-cron-secret = CRON_SECRET. Only
//                      runs at SHIFT_REMINDER_HOUR (default 18) London
//                      time and once per date, so the job can be
//                      scheduled at 17:00 and 18:00 UTC to cover BST.
//                      Test with {"kind":"shift_reminders","force":true,
//                      "date":"YYYY-MM-DD"}.
//
//  Security:
//   * Caller must be signed in. "access_request" allows a pending
//     account; everything else needs an APPROVED (active) account.
//   * Every value placed in the HTML is escaped; client-supplied HTML
//     is never used.
//   * Recipients are limited to emails of active portal users and
//     domains in ALLOWED_RECIPIENT_DOMAINS (default richmix.org.uk).
//     Others are skipped and returned in `rejected`. Max 25.
//   * Links can only point into the portal: the client sends a path
//     ("#/hires?id=…") and PORTAL_URL is put in front of it here.
//
//  Sending provider (first one configured wins):
//   1. SMTP (e.g. Gmail) - secrets SMTP_USER + SMTP_PASS (Gmail: a
//      16-char App Password; needs 2-Step Verification). Optional
//      SMTP_HOST (default smtp.gmail.com), SMTP_PORT (465). Implicit TLS
//      on 465 because Supabase blocks outbound 25 and 587. The From
//      ADDRESS is always SMTP_USER; EMAIL_FROM supplies the name.
//   2. Resend - secret RESEND_API_KEY, From = EMAIL_FROM.
//   Neither set -> 503 {mode:"logged"}; the client treats it as unsent.
//
//  Per-person opt-outs: payload.type (e.g. "hires_updates") is checked
//  against app_settings "email_prefs:<email>"; people who switched that
//  type off are dropped (returned in `optedOut`). See OPTIONAL_TYPES.
//
//  Other secrets (optional): EMAIL_FROM, EMAIL_REPLY_TO,
//  ALLOWED_RECIPIENT_DOMAINS, PORTAL_URL, CRON_SECRET (needed for shift
//  reminders), SHIFT_REMINDER_HOUR, EMAIL_CC (default
//  production@richmix.org.uk, copied on every email; "none" turns it off).
//  SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided automatically.
//  Single self-contained file so it can be pasted into the dashboard.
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
// Copied (CC) on every email the portal sends. Override with the EMAIL_CC
// secret (comma-separated), or set it to "none" to turn it off.
const ALWAYS_CC = ((Deno.env.get("EMAIL_CC") ?? "production@richmix.org.uk").trim().toLowerCase() === "none"
  ? "" : (Deno.env.get("EMAIL_CC") ?? "production@richmix.org.uk"))
  .split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
const PORTAL_URL = (Deno.env.get("PORTAL_URL") || "https://06koroow.github.io/rich_mix_tech_portal/").replace(/#.*$/, "");
const ALLOWED_DOMAINS = (Deno.env.get("ALLOWED_RECIPIENT_DOMAINS") || "richmix.org.uk")
  .split(",").map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
const MAX_RECIPIENTS = 25;
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const ACCESS_REQUEST_COOLDOWN_MS = 7 * 24 * 3600 * 1000;
const CRON_SECRET = (Deno.env.get("CRON_SECRET") || "").trim();
const REMINDER_HOUR = Number(Deno.env.get("SHIFT_REMINDER_HOUR") || 18);

// Email types people can switch off for themselves (stored per person in
// app_settings as "email_prefs:<email>" = { off: [types] }). Anything sent
// without one of these types (shift reports, account approved) always goes.
const OPTIONAL_TYPES = new Set([
  "hires_new", "hires_updates", "hires_assigned",
  "task_assigned", "fault_assigned", "access_requests", "rota",
  "shift_reminders", "shift_changes", "maintenance_updates", "availability_reminders",
]);

// Drop recipients who've switched this type of email off.
async function applyPreferences(admin: Admin, recipients: string[], type: string) {
  if (!OPTIONAL_TYPES.has(type) || !recipients.length) return { recipients, optedOut: [] as string[] };
  const keys = recipients.map((r) => "email_prefs:" + r);
  const { data } = await admin.from("app_settings").select("key, value").in("key", keys);
  const off = new Set<string>();
  (data || []).forEach((row: any) => {
    const list = Array.isArray(row?.value?.off) ? row.value.off : [];
    if (list.includes(type)) off.add(String(row.key).slice("email_prefs:".length));
  });
  return { recipients: recipients.filter((r) => !off.has(r)), optedOut: recipients.filter((r) => off.has(r)) };
}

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
function oneLine(v: unknown, max: number): string {
  return String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
}
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => "\\" + c);
}
// "Name <addr>" -> "Name" (or a default) for use with the SMTP account address.
function displayName(from: string): string {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*</);
  const name = (m ? m[1] : "").replace(/[\r\n"<>]/g, "").trim();
  return name || "Rich Mix Tech Portal";
}

const EMAIL_RE = /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/;
// deno-lint-ignore no-explicit-any
type Admin = any; // service-role client (untyped schema)

// Who is calling? Returns their portal profile (any status).
async function identifyCaller(req: Request, admin: Admin) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { error: "Sign in required", status: 401 } as const;
  const { data, error } = await admin.auth.getUser(token);
  const email = data?.user?.email;
  if (error || !email) return { error: "Invalid or expired session", status: 401 } as const;
  const { data: profile } = await admin.from("users")
    .select('id, email, status, "firstName", "lastName", position')
    .ilike("email", escapeLike(email))
    .limit(1)
    .maybeSingle();
  return { email, profile } as const;
}

async function activeUserEmails(admin: Admin): Promise<Set<string>> {
  const { data } = await admin.from("users").select("email").eq("status", "active");
  return new Set((data || []).map((u: any) => String(u.email || "").toLowerCase()));
}

// Split requested addresses into allowed / rejected. Re-checks once after a
// short pause, so an account approved a moment ago (still syncing) gets its
// "you're approved" email.
async function filterRecipients(admin: Admin, to: unknown) {
  const requested = (Array.isArray(to) ? to : (to ? [to] : []))
    .map((r: unknown) => String(r || "").trim().toLowerCase())
    .filter(Boolean);
  const unique = Array.from(new Set(requested));
  if (unique.length > MAX_RECIPIENTS) return { error: `Too many recipients (max ${MAX_RECIPIENTS})` } as const;
  const check = (emails: Set<string>) => {
    const ok: string[] = [], bad: string[] = [];
    for (const r of unique) {
      const domain = r.split("@")[1] || "";
      if (EMAIL_RE.test(r) && (emails.has(r) || ALLOWED_DOMAINS.includes(domain))) ok.push(r);
      else bad.push(r);
    }
    return { ok, bad };
  };
  let res = check(await activeUserEmails(admin));
  if (res.bad.some((r) => EMAIL_RE.test(r))) {
    await new Promise((r) => setTimeout(r, 2000));
    res = check(await activeUserEmails(admin));
  }
  return { recipients: res.ok, rejected: res.bad } as const;
}

/* ---------------- Templates ---------------- */
function frame(title: string, subtitle: string, inner: string): string {
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#1e293b;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;">
    <div style="border-bottom:2px solid #0ea5e9;padding-bottom:12px;margin-bottom:20px;">
      <h2 style="margin:0;color:#0f172a;font-size:20px;">${esc(title)}</h2>
      ${subtitle ? `<p style="margin:4px 0 0 0;color:#64748b;font-size:14px;">${esc(subtitle)}</p>` : ""}
    </div>
    ${inner}
    <div style="border-top:1px solid #e2e8f0;padding-top:12px;margin-top:24px;font-size:12px;color:#94a3b8;text-align:center;">
      Sent automatically by the Rich Mix Tech Portal
    </div>
  </div>`;
}
function fieldsTable(fields: [string, string][]): string {
  if (!fields.length) return "";
  return `<table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:13px;">${
    fields.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;vertical-align:top;">${esc(k)}</td><td style="padding:4px 0;color:#0f172a;">${esc(v)}</td></tr>`).join("")
  }</table>`;
}
function messageBlock(text: string): string {
  if (!text) return "";
  return `<div style="padding:12px;border-left:3px solid #0ea5e9;background:#f1f5f9;border-radius:0 4px 4px 0;font-size:14px;line-height:1.5;white-space:pre-wrap;margin-bottom:16px;">${esc(text)}</div>`;
}
function button(url: string, label: string): string {
  return `<p style="margin:20px 0 0 0;"><a href="${esc(url)}" style="display:inline-block;background:#0ea5e9;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:600;font-size:14px;">${esc(label)}</a></p>`;
}
function portalLink(path: unknown): string | null {
  const p = String(path || "").trim();
  if (!p) return null;
  if (!/^#\/[A-Za-z0-9_\-\/?=&%.]*$/.test(p)) return null; // portal routes only
  return PORTAL_URL + p;
}

function shiftReportHtml(subject: string, event: any, report: any): string {
  const submittedAt = report?.submittedAt ? new Date(report.submittedAt) : new Date();
  const submittedStr = (isNaN(submittedAt.getTime()) ? new Date() : submittedAt)
    .toLocaleString("en-GB", { timeZone: "Europe/London" });
  const space = Array.isArray(event?.space) ? event.space.join(", ") : event?.space;
  const section = (n: string, title: string, colour: string, text: string) => `
    <div style="margin-bottom:16px;">
      <h4 style="margin:0 0 6px 0;color:#0f172a;font-size:14px;text-transform:uppercase;letter-spacing:0.5px;">${n}. ${esc(title)}</h4>
      <div style="padding:12px;border-left:3px solid ${colour};font-size:14px;line-height:1.5;white-space:pre-wrap;background:#f1f5f9;border-radius:0 4px 4px 0;">${esc(text)}</div>
    </div>`;
  const fields: [string, string][] = [["Submitted by", String(report?.author || "Technician")], ["Time", submittedStr]];
  if (space) fields.push(["Space", String(space)]);
  if (event?.date) fields.push(["Event date", String(event.date)]);
  return frame("Rich Mix Technical Operations", "End of Shift Report",
    `<h3 style="margin:0 0 8px 0;color:#0f172a;font-size:16px;">${esc(subject)}</h3>` +
    fieldsTable(fields) +
    section("1", "Shift Summary", "#0ea5e9", report?.summary || "No summary provided.") +
    section("2", "Issues & Equipment Faults", report?.issues ? "#ef4444" : "#10b981", report?.issues || "None reported (All equipment operational).") +
    section("3", "Handover & Follow-Up", "#8b5cf6", report?.followUp || "None required."));
}

/* ---------------- Sending ---------------- */
type Attachment = { filename: string; content: Uint8Array };

function decodePdf(att: any): Attachment | { error: string } | null {
  if (!att) return null;
  const filename = oneLine(att.filename, 120).replace(/[^\w.\- ()]/g, "_") || "attachment.pdf";
  if (!/\.pdf$/i.test(filename)) return { error: "Only PDF attachments are allowed" };
  const b64 = String(att.contentBase64 || "").replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!b64) return { error: "Attachment is empty" };
  if (b64.length * 0.75 > MAX_ATTACHMENT_BYTES) return { error: "Attachment is too large (max 4 MB)" };
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bin.slice(0, 4) !== "%PDF") return { error: "Attachment is not a PDF" };
    return { filename, content: bytes };
  } catch {
    return { error: "Attachment is not valid base64" };
  }
}

async function deliver(recipients: string[], subject: string, html: string, text: string, attachment: Attachment | null, bcc: boolean) {
  const replyTo = EMAIL_RE.test(REPLY_TO.toLowerCase()) ? REPLY_TO : undefined;
  const cc = ALWAYS_CC.filter((e) => EMAIL_RE.test(e) && !recipients.includes(e));
  if (SMTP_USER && SMTP_PASS) {
    const client = new SMTPClient({
      connection: { hostname: SMTP_HOST, port: SMTP_PORT, tls: true, auth: { username: SMTP_USER, password: SMTP_PASS } },
    });
    try {
      await client.send({
        from: `${displayName(SMTP_FROM)} <${SMTP_USER}>`,
        // Group emails go out as BCC so recipients don't see each other's addresses.
        ...(bcc ? { to: SMTP_USER, bcc: recipients } : { to: recipients }),
        ...(cc.length ? { cc } : {}),
        ...(replyTo ? { replyTo } : {}),
        subject,
        content: text,
        html,
        ...(attachment ? { attachments: [{ filename: attachment.filename, content: attachment.content, encoding: "binary", contentType: "application/pdf" }] } : {}),
      });
      return { ok: true, provider: "smtp" } as const;
    } catch (e: any) {
      console.error("[Email-Handler] SMTP send failed:", e && e.message);
      return { ok: false, provider: "smtp", status: 502, error: "Email provider rejected the message (check SMTP_USER / SMTP_PASS)" } as const;
    } finally {
      try { await client.close(); } catch { /* already closed */ }
    }
  }
  if (RESEND_API_KEY) {
    let b64 = "";
    if (attachment) {
      let bin = "";
      attachment.content.forEach((b) => { bin += String.fromCharCode(b); });
      b64 = btoa(bin);
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({
        from: SMTP_FROM,
        ...(bcc ? { to: [recipients[0]], bcc: recipients.slice(1) } : { to: recipients }),
        ...(cc.length ? { cc } : {}),
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject, html, text,
        ...(attachment ? { attachments: [{ filename: attachment.filename, content: b64 }] } : {}),
      }),
    });
    if (res.ok) return { ok: true, provider: "resend" } as const;
    console.error("[Email-Handler] Resend failed:", res.status, await res.text().catch(() => ""));
    return { ok: false, provider: "resend", status: 502, error: "Email provider rejected the message" } as const;
  }
  console.warn("[Email-Handler] No email provider configured. Not sent:", { to: recipients, subject });
  return { ok: false, mode: "logged", status: 503, error: "Email not sent: set SMTP_USER + SMTP_PASS (or RESEND_API_KEY) on Supabase." } as const;
}

/* ---------------- Shift reminders (cron) ---------------- */
// Today's date and hour in London.
function londonNow(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return { ymd: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}
function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
// Bookings store dates as YYYY-MM-DD, but older rows may be DD/MM/YYYY.
function dateVariants(ymd: string): string[] {
  const [y, m, d] = ymd.split("-");
  return [ymd, `${d}/${m}/${y}`, `${Number(d)}/${Number(m)}/${y}`, `${y}/${m}/${d}`];
}
function longDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
}
function hhmm(v: unknown): string {
  return String(v || "").slice(0, 5) || "TBC";
}

async function sendShiftReminders(admin: Admin, payload: Record<string, any>) {
  const now = londonNow();
  const force = payload.force === true;
  if (!force && now.hour !== REMINDER_HOUR) return { ok: true, skipped: `only sends at ${REMINDER_HOUR}:00 London time` };
  const target = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || "")) ? String(payload.date) : addDays(now.ymd, 1);
  const sentKey = "shift_reminders_sent:" + target;
  if (!force) {
    const { data: prev } = await admin.from("app_settings").select("value").eq("key", sentKey).maybeSingle();
    if (prev) return { ok: true, skipped: "already sent for " + target };
  }

  const { data: rows, error } = await admin.from("bookings")
    .select('id, "eventId", "eventName", space, date, "startTime", "finishTime", "userId", role, status')
    .in("date", dateVariants(target));
  if (error) return { ok: false, status: 500, error: "Couldn't read bookings: " + error.message };

  // Confirmed shifts with a real person, one line per event/time per person.
  const byUser = new Map<string, any[]>();
  for (const b of rows || []) {
    if (String(b.status || "").toLowerCase() !== "confirmed" || !b.userId) continue;
    const list = byUser.get(b.userId) || [];
    const key = [b.eventId || b.eventName, b.space, b.startTime, b.finishTime].join("|");
    const same = list.find((x) => x._key === key);
    if (same) { if (b.role && !String(same.role || "").includes(b.role)) same.role = [same.role, b.role].filter(Boolean).join(" / "); continue; }
    list.push({ ...b, _key: key });
    byUser.set(b.userId, list);
  }
  if (!byUser.size) {
    await admin.from("app_settings").upsert({ key: sentKey, value: { sentAt: Date.now(), sent: 0 } }, { onConflict: "key" });
    return { ok: true, sent: 0, date: target };
  }

  const { data: people } = await admin.from("users")
    .select('id, email, status, "firstName"').in("id", Array.from(byUser.keys())).eq("status", "active");
  const link = portalLink("#/rota");
  const day = longDate(target);
  let sent = 0, failed = 0, optedOut = 0;
  for (const u of people || []) {
    const email = String(u.email || "").toLowerCase();
    if (!EMAIL_RE.test(email)) continue;
    const pref = await applyPreferences(admin, [email], "shift_reminders");
    if (!pref.recipients.length) { optedOut++; continue; }
    const shifts = (byUser.get(u.id) || []).sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
    const first = shifts[0];
    const subject = oneLine(`Shift reminder: ${first.eventName || "Shift"} tomorrow, ${hhmm(first.startTime)}` + (shifts.length > 1 ? ` (+${shifts.length - 1} more)` : ""), 200);
    const intro = `Hi ${u.firstName || "there"}, a reminder that you're working tomorrow, ${day}.`;
    const fields: [string, string][] = [];
    shifts.slice(0, 4).forEach((b, i) => {
      const n = shifts.length > 1 ? ` ${i + 1}` : "";
      fields.push([`Shift${n}`, oneLine(b.eventName || "Shift", 200)]);
      fields.push([`Time${n}`, `${hhmm(b.startTime)}\u2013${hhmm(b.finishTime)}`]);
      fields.push([`Where${n}`, oneLine([b.space, b.role].filter(Boolean).join(", ") || "TBC", 200)]);
    });
    const html = frame("Your shift tomorrow", "Rich Mix Tech Portal",
      `<p style="font-size:14px;line-height:1.5;margin:0 0 16px 0;">${esc(intro)}</p>` + fieldsTable(fields) +
      (link ? button(link, "Open the rota") : ""));
    const text = [intro, "", ...fields.map(([k, v]) => `${k}: ${v}`), "", link ? `Open the rota: ${link}` : ""].join("\n").trim();
    const res = await deliver([email], subject, html, text, null, false);
    if (res.ok) sent++; else failed++;
  }
  await admin.from("app_settings").upsert({ key: sentKey, value: { sentAt: Date.now(), sent, failed, optedOut } }, { onConflict: "key" });
  return { ok: failed === 0, sent, failed, optedOut, date: target };
}

/* ---------------- Handler ---------------- */
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) return json({ error: "Function is missing Supabase environment" }, 500);
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

    let payload: Record<string, any>;
    try { payload = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const kind = String(payload?.kind || "shift_report");

    // ---------- shift_reminders: called by the cron job, not a person ----------
    if (kind === "shift_reminders") {
      if (CRON_SECRET.length < 16) return json({ error: "Set a CRON_SECRET (16+ characters) on the function first" }, 503);
      if ((req.headers.get("x-cron-secret") || "") !== CRON_SECRET) return json({ error: "Forbidden" }, 403);
      const res: any = await sendShiftReminders(admin, payload);
      return json(res, res.ok === false && res.status ? res.status : 200);
    }

    const caller = await identifyCaller(req, admin);
    if ("error" in caller) return json({ error: caller.error }, caller.status);
    const profile: any = caller.profile;

    // ---------- access_request: pending user -> admins ----------
    if (kind === "access_request") {
      if (!profile) return json({ error: "No portal account for this email" }, 404);
      if (profile.status === "active") return json({ ok: true, skipped: "already active" });
      const key = "email_access_request:" + String(caller.email).toLowerCase();
      const { data: prev } = await admin.from("app_settings").select("value").eq("key", key).maybeSingle();
      const lastSent = Number(prev?.value?.sentAt || 0);
      if (Date.now() - lastSent < ACCESS_REQUEST_COOLDOWN_MS) return json({ ok: true, skipped: "already notified" });

      const { data: approvers } = await admin.from("users")
        .select('email, admin, position').eq("status", "active");
      const approverEmails = (approvers || [])
        .filter((u: any) => u.admin === true || /technical manager|tech manager/i.test(String(u.position || "")))
        .map((u: any) => String(u.email || "").toLowerCase())
        .filter((e: string) => EMAIL_RE.test(e))
        .slice(0, MAX_RECIPIENTS);
      const { recipients: to } = await applyPreferences(admin, approverEmails, "access_requests");
      if (!to.length) return json({ ok: true, skipped: "no admins want access-request emails" });

      const name = [profile.firstName, profile.lastName].filter(Boolean).join(" ") || caller.email;
      const subject = oneLine(`Portal access request: ${name}`, 200);
      const link = portalLink("#/users");
      const html = frame("New access request", "Rich Mix Tech Portal",
        fieldsTable([["Name", name], ["Email", String(caller.email)], ["Position", String(profile.position || "—")]]) +
        `<p style="font-size:14px;margin:0;">They can't use the portal until an admin approves them.</p>` +
        (link ? button(link, "Review in the portal") : ""));
      const text = `${name} (${caller.email}, ${profile.position || "no position"}) has asked for access to the Rich Mix Tech Portal.\n\nApprove or reject them on the Users page: ${link || PORTAL_URL}`;
      const sent = await deliver(to, subject, html, text, null, true);
      if (sent.ok) {
        await admin.from("app_settings").upsert({ key, value: { sentAt: Date.now() } }, { onConflict: "key" });
        return json({ ok: true, provider: sent.provider, recipients: to.length });
      }
      return json(sent, sent.status || 502);
    }

    // ---------- everything else needs an approved account ----------
    if (!profile || profile.status !== "active") return json({ error: "Your portal account is not approved" }, 403);

    const filtered = await filterRecipients(admin, payload.to);
    if ("error" in filtered) return json({ error: filtered.error }, 400);
    const { rejected } = filtered;
    if (!filtered.recipients.length) return json({ error: "None of the recipients are allowed", rejected }, 400);
    const { recipients, optedOut } = await applyPreferences(admin, filtered.recipients, String(payload.type || ""));
    if (!recipients.length) return json({ ok: true, skipped: "all recipients have switched this email off", optedOut, rejected });

    const subject = oneLine(payload.subject, 200);
    if (!subject) return json({ error: "Missing required field: subject" }, 400);

    let html: string, text: string, attachment: Attachment | null = null;
    if (kind === "notification") {
      const heading = oneLine(payload.heading || subject, 200);
      const intro = String(payload.intro || "").slice(0, 2000);
      const message = String(payload.message || "").slice(0, 10000);
      const fields: [string, string][] = (Array.isArray(payload.fields) ? payload.fields : [])
        .slice(0, 12)
        .map((f: any) => [oneLine(Array.isArray(f) ? f[0] : f?.label, 60), oneLine(Array.isArray(f) ? f[1] : f?.value, 300)] as [string, string])
        .filter(([k, v]: [string, string]) => k && v);
      const link = portalLink(payload.linkPath);
      const linkLabel = oneLine(payload.linkLabel || "Open in the portal", 60);
      const att = decodePdf(payload.attachment);
      if (att && "error" in att) return json({ error: att.error }, 400);
      attachment = att as Attachment | null;

      html = frame(heading, "Rich Mix Tech Portal",
        (intro ? `<p style="font-size:14px;line-height:1.5;margin:0 0 16px 0;white-space:pre-wrap;">${esc(intro)}</p>` : "") +
        fieldsTable(fields) + messageBlock(message) + (link ? button(link, linkLabel) : ""));
      text = [heading, "", intro, ...fields.map(([k, v]) => `${k}: ${v}`), "", message, link ? `\n${linkLabel}: ${link}` : ""]
        .filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n").trim();
    } else if (kind === "shift_report") {
      html = shiftReportHtml(subject, payload.event, payload.report);
      text = String(payload.body || subject).slice(0, 20000);
    } else {
      return json({ error: "Unknown email kind" }, 400);
    }

    const sent = await deliver(recipients, subject, html, text, attachment, !!payload.bcc && recipients.length > 1);
    if (sent.ok) return json({ ok: true, provider: sent.provider, recipients, rejected, optedOut });
    return json({ ...sent, recipients, rejected, optedOut }, sent.status || 502);
  } catch (err: any) {
    console.error("[Email-Handler]", err);
    return json({ ok: false, error: "Failed to dispatch email" }, 500);
  }
});

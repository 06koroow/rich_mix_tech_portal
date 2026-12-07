/* ============================================================
   supabase.js — Supabase client: auth + data + storage
   ------------------------------------------------------------
   Thin wrapper over @supabase/supabase-js (loaded from a CDN in
   index.html as the global `supabase`). Nothing here touches the
   network at load time; it only acts when the app boots in backend
   mode (supabase-config.js filled in).

   This is a working-shaped skeleton — it needs your project URL +
   anon key and testing against your database. See
   docs/SUPABASE-SETUP.md.
   ============================================================ */
RMTP.supabase = (function () {
  let client = null;
  const cfg = () => RMTP.supabaseConfig || {};

  // Backend mode is on only when url + anonKey are set AND the SDK loaded.
  function isConfigured() {
    return !!cfg().url && !!cfg().anonKey && typeof window.supabase !== 'undefined' && !!window.supabase.createClient;
  }

  // Quota-resilient storage adapter for Supabase Auth JWTs.
  // If browser localStorage is full (5MB quota), automatically evict large
  // re-fetchable portal caches, retry localStorage, and fall back cleanly to
  // sessionStorage / memory so sign-in can NEVER fail with QuotaExceededError.
  const memAuthStore = Object.create(null);
  const safeAuthStorage = {
    getItem(key) {
      try {
        const v = window.localStorage.getItem(key);
        if (v != null) return v;
      } catch (e) {}
      try {
        const sv = window.sessionStorage.getItem(key);
        if (sv != null) return sv;
      } catch (e) {}
      return Object.prototype.hasOwnProperty.call(memAuthStore, key) ? memAuthStore[key] : null;
    },
    setItem(key, value) {
      const str = String(value);
      memAuthStore[key] = str;
      try {
        window.localStorage.setItem(key, str);
        return;
      } catch (e) {
        // Free space by evicting large cloud-backed caches from localStorage, then retry
        try {
          if (RMTP.store && typeof RMTP.store.freeCacheSpace === 'function') {
            RMTP.store.freeCacheSpace();
          } else {
            const prefix = (RMTP.meta && RMTP.meta.storageKey ? RMTP.meta.storageKey : 'rmtp') + ':';
            Object.keys(window.localStorage).forEach((k) => {
              if (k.indexOf(prefix) === 0 && k !== prefix + 'currentUser' && k !== prefix + 'role_views') {
                window.localStorage.removeItem(k);
              }
            });
          }
          window.localStorage.setItem(key, str);
          return;
        } catch (e2) {
          // Final fallback: sessionStorage (still survives refreshes in this tab) + memory
          try { window.sessionStorage.setItem(key, str); } catch (e3) {}
        }
      }
    },
    removeItem(key) {
      delete memAuthStore[key];
      try { window.localStorage.removeItem(key); } catch (e) {}
      try { window.sessionStorage.removeItem(key); } catch (e) {}
    },
  };

  function init() {
    if (client) return client;
    if (RMTP.store && typeof RMTP.store.pruneLocalStorageForCloud === 'function') {
      RMTP.store.pruneLocalStorageForCloud();
    }
    client = window.supabase.createClient(cfg().url, cfg().anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'rmtp-sb-auth',
        storage: safeAuthStorage,
        // Avoid browser navigator.locks deadlocks inside embedded previews / multi-tab refreshes
        lock: async (_name, _acquireTimeout, fn) => await fn(),
      },
    });
    return client;
  }
  function db() { return client || init(); }

  /* ---- Auth ---- */
  async function restoreSession() {
    try {
      const { data } = await db().auth.getSession();
      const email = data && data.session && data.session.user && data.session.user.email;
      return email || null;
    } catch (e) {
      console.warn('[supabase] restoreSession failed:', e);
      return null;
    }
  }
  async function signIn(email, password) {
    try {
      const { data, error } = await db().auth.signInWithPassword({ email: email, password: password });
      if (error) return { ok: false, message: error.message, error: error };
      return { ok: true, email: data && data.user && data.user.email };
    } catch (e) {
      return { ok: false, message: (e && e.message) || 'Network error while signing in', error: e };
    }
  }
  // `profile` ({ firstName, lastName, position }) is stored as sign-up
  // metadata; a database trigger turns it into the pending users row.
  async function signUp(email, password, profile) {
    const { data, error } = await db().auth.signUp({
      email: email,
      password: password,
      options: { data: profile || {} },
    });
    if (error) return { ok: false, message: error.message, error: error };
    return { ok: true, email: data.user && data.user.email };
  }
  async function signOut() { try { await db().auth.signOut(); } catch (e) { /* ignore */ } }
  async function currentEmail() {
    const { data } = await db().auth.getUser();
    return (data && data.user && data.user.email) || null;
  }

  /* ---- Clock skew & retry helpers ----
     Supabase gateway opaque keys (sb_publishable_...) or auth sessions can occasionally
     experience clock drift between the edge gateway and PostgREST (PGRST303: "JWT issued at future").
     Briefly waiting (400-800ms) allows PostgREST clock to reach the token timestamp. */
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function isClockSkewError(err) {
    if (!err) return false;
    const code = err.code || (err.error && err.error.code);
    const msg = String(err.message || (err.error && err.error.message) || '').toLowerCase();
    return code === 'PGRST303' || msg.includes('jwt issued at future') || msg.includes('issued at future');
  }

  async function withRetry(fn, maxRetries = 3, delayMs = 600) {
    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fn();
        if (res && res.error && isClockSkewError(res.error)) {
          if (attempt < maxRetries) {
            await sleep(delayMs * (attempt + 1));
            continue;
          }
        }
        return res;
      } catch (err) {
        lastErr = err;
        if (isClockSkewError(err) && attempt < maxRetries) {
          await sleep(delayMs * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  /* ---- Data (tables mirror the app's collection names) ---- */
  /* Supabase caps every response (1,000 rows by default), so a plain
     select('*') silently drops anything past the cap. Fetch in pages,
     ordered by id so pages don't overlap, until an empty page comes back
     (advancing by what was actually returned, in case the server's cap is
     lower than PAGE_SIZE). `build` must return a fresh query (with any
     filters) each time it's called. */
  const PAGE_SIZE = 1000;
  async function selectPaged(build) {
    const rows = [];
    let ordered = true;
    let offset = 0;
    for (let guard = 0; guard < 1000; guard++) {
      let q = build();
      if (ordered) q = q.order('id', { ascending: true });
      const { data, error } = await q.range(offset, offset + PAGE_SIZE - 1);
      if (error) {
        // A table without an "id" column: retry unordered from the start.
        if (ordered && offset === 0 && (error.code === '42703' || /column .*id.* does not exist/i.test(error.message || ''))) {
          ordered = false;
          continue;
        }
        throw error;
      }
      const page = data || [];
      if (!page.length) break;
      for (let i = 0; i < page.length; i++) rows.push(page[i]);
      offset += page.length;
    }
    return rows;
  }
  async function selectAll(table) {
    return withRetry(() => selectPaged(() => db().from(table).select('*')));
  }
  async function upsertRow(table, row) {
    return withRetry(async () => {
      const { error } = await db().from(table).upsert(row, { onConflict: 'id' });
      if (error) {
        if (isClockSkewError(error)) throw error;
        return { ok: false, error, message: error.message };
      }
      return { ok: true };
    });
  }
  async function deleteRow(table, id) {
    return withRetry(async () => {
      const { error } = await db().from(table).delete().eq('id', id);
      if (error) {
        if (isClockSkewError(error)) throw error;
        return { ok: false, error, message: error.message };
      }
      return { ok: true };
    });
  }

  /* ---- Storage (fault photos + tech specs) ---- */
  // Uploads a Blob and returns a public URL (bucket must be public, or
  // swap getPublicUrl for createSignedUrl if you keep it private).
  async function uploadFile(path, blob, contentType) {
    const bucket = cfg().bucket || 'techfiles';
    const { error } = await db().storage.from(bucket).upload(path, blob, { upsert: true, contentType: contentType || 'application/octet-stream' });
    if (error) throw error;
    const { data } = db().storage.from(bucket).getPublicUrl(path);
    return data && data.publicUrl;
  }

  /* ---- Edge Functions ---- */
  async function invokeFunction(name, body) {
    const { data, error } = await db().functions.invoke(name, { body: body || {} });
    
    // If the edge function returns a 500 error, the Supabase JS client throws a FunctionsHttpError.
    // However, our edge function sends a JSON body `{ error: "message" }` when it crashes.
    // The SDK sometimes attaches that context to the error object, or returns it in `data`.
    if (error) {
      // Try to parse out the real error message if the function sent one
      let msg = error.message;
      try {
        if (error.context && typeof error.context.text === 'function') {
           const bodyText = await error.context.text();
           const bodyJson = JSON.parse(bodyText);
           if (bodyJson.error) msg = bodyJson.error;
        }
      } catch(e) {}
      
      return { ok: false, message: msg, error: error };
    }
    return { ok: true, data: data };
  }

  return { isConfigured, init, getClient: db, restoreSession, signIn, signUp, signOut, currentEmail, selectAll, selectPaged, upsertRow, deleteRow, uploadFile, invokeFunction, isClockSkewError, withRetry };
})();

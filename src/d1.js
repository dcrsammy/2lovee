// d1-browser: the browser side of d1-engine. A stand-in for the Supabase browser client
// that talks to this site's own /api/d1 routes (Cloudflare D1) with the same
// `from().select()`, `auth.*` and `storage.from()` calls and { data, error } results.
// The session is an HttpOnly cookie, so nothing secret is kept in the browser.

const BASE = '/api/d1';
async function call(path, body, method = 'POST', raw) {
  try {
    const res = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      headers: raw ? { 'content-type': raw.type || 'application/octet-stream' } : body === undefined ? {} : { 'content-type': 'application/json' },
      body: raw ? raw : body === undefined ? undefined : JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
    if (!res.ok || out.error) return { data: null, error: { message: out.error?.message || `HTTP ${res.status}`, code: out.error?.code, status: res.status }, count: null };
    return { data: out.data ?? null, error: null, count: out.count ?? null };
  } catch (e) {
    // the request never got an answer: no connection, or the browser could not send it
    return { data: null, error: { message: 'Failed to fetch', network: true, detail: e?.message }, count: null };
  }
}
const list = (v) => (Array.isArray(v) ? v : String(v).replace(/^\(|\)$/g, '').split(',').map((s) => s.trim().replace(/^"|"$/g, '')));

class Query {
  constructor(table) { this.q = { table, action: 'select', columns: '*', filters: [], order: [] }; this.mode = null; this.returning = false; }
  select(columns = '*', opts = {}) {
    if (this.q.action === 'select') { this.q.columns = columns; if (opts.count) this.q.count = true; if (opts.head) this.q.head = true; }
    else this.returning = true;
    return this;
  }
  insert(v) { this.q.action = 'insert'; this.q.values = v; return this; }
  upsert(v, o = {}) { this.q.action = 'upsert'; this.q.values = v; this.q.onConflict = o.onConflict; this.q.ignoreDuplicates = o.ignoreDuplicates; return this; }
  update(v) { this.q.action = 'update'; this.q.values = v; return this; }
  delete() { this.q.action = 'delete'; return this; }
  f(op, col, val, not = false) { this.q.filters.push({ op, col, val, not }); return this; }
  eq(c, v) { return this.f('eq', c, v); }
  neq(c, v) { return this.f('neq', c, v); }
  gt(c, v) { return this.f('gt', c, v); }
  gte(c, v) { return this.f('gte', c, v); }
  lt(c, v) { return this.f('lt', c, v); }
  lte(c, v) { return this.f('lte', c, v); }
  like(c, v) { return this.f('like', c, v); }
  ilike(c, v) { return this.f('ilike', c, v); }
  is(c, v) { return this.f('is', c, v); }
  in(c, v) { return this.f('in', c, list(v)); }
  contains(c, v) { return this.f('contains', c, v); }
  or(expr) { return this.f('or', null, expr); }
  not(c, op, v) { return this.f(op, c, op === 'in' ? list(v) : v, true); }
  match(o) { Object.entries(o).forEach(([c, v]) => this.eq(c, v)); return this; }
  order(col, o = {}) { this.q.order.push({ col, asc: o.ascending !== false }); return this; }
  limit(n) { this.q.limit = n; return this; }
  range(a, b) { this.q.offset = a; this.q.limit = b - a + 1; return this; }
  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybe'; return this; }
  async run() {
    const r = await call('/db', this.q);
    if (r.error) return r;
    let data = r.data;
    if (this.q.action !== 'select' && !this.returning && !this.mode) data = null;
    if (this.mode && Array.isArray(data)) {
      if (data.length > 1 || (!data.length && this.mode === 'single')) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }, count: r.count };
      data = data[0] ?? null;
    }
    return { data, error: null, count: r.count };
  }
  then(res, rej) { return this.run().then(res, rej); }
}

const enc = (path) => String(path).split('/').map(encodeURIComponent).join('/');

// Realtime stand-in: `channel().on('postgres_changes', { event: 'INSERT', table, filter }, cb)`
// looks for new rows every few seconds (D1 has no push), and calls cb for each one it can see.
function makeChannel(from) {
  const subs = [];
  let timer = null, tick = () => {};
  const ch = {
    on(_type, opts, cb) { subs.push({ table: opts.table, filter: opts.filter, cb, last: null }); return ch; },
    subscribe(status) {
      let busy = false;
      tick = async () => {
        // nothing is checked while the app is in the background; it catches up when opened again
        if (busy || (typeof document !== 'undefined' && document.hidden)) return;
        busy = true;
        try { await look(); } finally { busy = false; }
      };
      const look = async () => {
        for (const s of subs) {
          let q = from(s.table).select('*').order('id', { ascending: false }).limit(s.last === null ? 1 : 50);
          const m = s.filter && String(s.filter).match(/^([a-z_][a-z0-9_]*)=eq\.(.+)$/i);
          if (m) q = q.eq(m[1], m[2]);
          if (s.last !== null) q = q.gt('id', s.last);
          const { data } = await q;
          if (!data) continue;
          const top = data.reduce((mx, r) => Math.max(mx, Number(r.id) || 0), s.last ?? 0);
          if (s.last !== null) for (const row of data.slice().reverse()) s.cb({ eventType: 'INSERT', new: row, table: s.table });
          s.last = top;
        }
      };
      tick();
      timer = setInterval(tick, 3000);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', tick);
      if (typeof status === 'function') status('SUBSCRIBED');
      return ch;
    },
    unsubscribe() { clearInterval(timer); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', tick); return Promise.resolve('ok'); }
  };
  return ch;
}

export function createClient() {
  const listeners = new Set();
  const emit = (event, session) => listeners.forEach((cb) => { try { cb(event, session); } catch (e) { console.error(e); } });
  const withToken = (s) => (s ? { ...s, access_token: 'cookie' } : null);
  const getSession = async () => {
    const r = await call('/auth/session', undefined, 'GET');
    return { data: { session: withToken(r.data?.session || null) }, error: r.error };
  };
  return {
    from: (table) => new Query(table),
    rpc: (fn, args = {}) => call(`/rpc/${encodeURIComponent(fn)}`, args),
    channel: () => makeChannel((t) => new Query(t)),
    removeChannel: (ch) => ch?.unsubscribe(),
    // Server functions (the old Supabase Edge Functions), served by the site at /api/fn/<name>.
    functions: {
      async invoke(name, { body } = {}) {
        try {
          const res = await fetch(`/api/fn/${encodeURIComponent(name)}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
          const out = await res.json().catch(() => ({}));
          return res.ok ? { data: out, error: null } : { data: null, error: { message: out.error || `HTTP ${res.status}` } };
        } catch { return { data: null, error: { message: 'Failed to fetch' } }; }
      }
    },
    auth: {
      getSession,
      getUser: async () => { const { data } = await getSession(); return { data: { user: data.session?.user || null }, error: null }; },
      onAuthStateChange(cb) {
        listeners.add(cb);
        getSession().then(({ data }) => {
          if (!listeners.has(cb)) return;
          cb('INITIAL_SESSION', data.session);
          // Arrived from a password-reset email: the server has signed them in.
          if (typeof location !== 'undefined' && location.hash.includes('type=recovery')) {
            history.replaceState(null, '', location.pathname + location.search);
            cb('PASSWORD_RECOVERY', data.session);
          }
        });
        return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
      },
      async signInWithPassword({ email, password }) {
        const r = await call('/auth/login', { email, password });
        const session = withToken(r.data?.session);
        if (!r.error) emit('SIGNED_IN', session);
        return { data: { user: r.data?.user || null, session }, error: r.error };
      },
      async signUp({ email, password, options = {} }) {
        const r = await call('/auth/signup', { email, password, data: options.data || {} });
        const session = withToken(r.data?.session);
        if (!r.error && session) emit('SIGNED_IN', session);
        return { data: { user: r.data?.user || null, session }, error: r.error };
      },
      async signOut() { const r = await call('/auth/logout', {}); emit('SIGNED_OUT', null); return { error: r.error }; },
      async updateUser({ password, data }) {
        const r = await call('/auth/update', { password, data });
        if (!r.error) emit('USER_UPDATED', withToken({ user: r.data?.user }));
        return { data: { user: r.data?.user || null }, error: r.error };
      },
      resetPasswordForEmail: (email, opts = {}) => call('/auth/recover', { email, redirectTo: opts.redirectTo })
    },
    storage: {
      from: (bucket) => ({
        upload: (path, file, opts = {}) => call(`/storage/${encodeURIComponent(bucket)}/${enc(path)}${opts.upsert ? '?upsert=1' : ''}`, undefined, 'PUT', opts.contentType && file instanceof Blob ? new Blob([file], { type: opts.contentType }) : file),
        remove: (paths) => call(`/storage/${encodeURIComponent(bucket)}`, { paths }, 'DELETE'),
        createSignedUrls: (paths, expiresIn) => call(`/storage/${encodeURIComponent(bucket)}/sign`, { paths, expiresIn }),
        createSignedUrl: async (path, expiresIn) => { const r = await call(`/storage/${encodeURIComponent(bucket)}/sign`, { paths: [path], expiresIn }); return r.error ? r : { data: { signedUrl: r.data?.[0]?.signedUrl || null }, error: r.data?.[0]?.error ? { message: r.data[0].error } : null }; },
        getPublicUrl: (path) => ({ data: { publicUrl: `${typeof location !== 'undefined' ? location.origin : ''}/api/files/${encodeURIComponent(bucket)}/${enc(path)}` } })
      })
    }
  };
}

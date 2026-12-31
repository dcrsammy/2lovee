// d1-engine: a Supabase-style server client backed by Cloudflare D1, for apps that
// already run on Cloudflare (Next.js with OpenNext, or a plain Worker).
//
// The app's code keeps calling `supabase.from(...)`, `supabase.auth.*`, `supabase.rpc(...)`
// and `supabase.storage.from(...)`. Row level security becomes per-table rules in the
// project's config (who may read and change which rows), the old SQL functions become
// JavaScript `rpc` functions, and uploaded files are kept in D1 in 1 MB pieces, so the
// whole app runs on Cloudflare's free plan with nothing else to switch on.
//
// Config (per project):
//   schema       SQL text, run once per Worker start (CREATE TABLE IF NOT EXISTS ...)
//   migrations   optional list of ALTER TABLE ... ADD COLUMN statements, run after the schema
//   cookie       session cookie name
//   rules        { table: { read, insert, update, delete, json, bool, relations, touch, readonly, beforeInsert, afterInsert } }
//                read/update/delete: (ctx) => true | false | [sql, ...args]  (a row condition)
//                insert: (ctx, row) => true | false (may be async)
//                Leave one out and only admins may do it.
//                ownOnly: { key, columns } hides those columns from everyone but the row's owner (row[key]) and admins
//   rpc          { name: async (ctx, args) => result }   throw new Error('code') to fail
//   isAdmin      async (ctx) => boolean
//   onSignup     async (ctx, user, meta) => void        e.g. create the profile row
//   storage      { bucket: { public, maxBytes, types, upload: (ctx, path) => bool, read: (ctx, path) => Promise<bool> } }
//   onConfirm    async (ctx, user) => void        runs once the email is proven (or at sign-up when email isn't set up)
//   mail         optional async (env, { to, subject, text }); default: Resend when RESEND_API_KEY + MAIL_FROM are set
//   confirmEmail false to skip email confirmation even when email is set up

const enc = new TextEncoder();
const IDENT = /^[a-z_][a-z0-9_]*$/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const CHUNK = 900_000;
export const nowIso = () => new Date().toISOString();

export class DbError extends Error {
  constructor(message, code, status = 400) { super(message); this.code = code; this.status = status; }
}

// ---------- values ----------
function toDb(v, c, rule) {
  if (v === undefined || v === null) return null;
  if (rule?.json?.includes(c)) return typeof v === 'string' ? v : JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  if (typeof v === 'string' && ISO_TS.test(v) && !rule?.text?.includes(c)) {
    const d = new Date(v);
    if (!isNaN(d)) return d.toISOString();
  }
  return v;
}
function fromDb(row, rule, ctx) {
  if (!row || !rule) return row;
  if (rule.ownOnly && ctx && !ctx.isAdmin && row[rule.ownOnly.key] !== ctx.user?.id) for (const c of rule.ownOnly.columns) delete row[c];
  for (const c of rule.bool || []) if (c in row && row[c] !== null) row[c] = !!row[c];
  for (const c of rule.json || []) if (c in row && typeof row[c] === 'string') { try { row[c] = JSON.parse(row[c]); } catch { /* keep text */ } }
  for (const c of rule.hidden || []) delete row[c];
  return row;
}

// ---------- secrets, signing, passwords ----------
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const randomB64 = (n = 32) => b64(crypto.getRandomValues(new Uint8Array(n)));
async function kv(env, key, make) {
  const row = await env.DB.prepare('SELECT v FROM _kv WHERE k = ?').bind(key).first();
  if (row) return row.v;
  await env.DB.prepare('INSERT OR IGNORE INTO _kv (k, v) VALUES (?, ?)').bind(key, make()).run();
  return (await env.DB.prepare('SELECT v FROM _kv WHERE k = ?').bind(key).first()).v;
}
async function hmacKey(env) {
  const secret = env.SESSION_SECRET || await kv(env, 'session_secret', () => randomB64(32));
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function sign(env, payload) {
  const body = b64(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body)))}`;
}
async function verifyToken(env, token) {
  try {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    if (!await crypto.subtle.verify('HMAC', await hmacKey(env), unb64(sig), enc.encode(body))) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64(body)));
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
// PBKDF2-SHA256, 30,000 rounds: keeps a sign-in inside the free plan's 10 ms CPU limit.
// The per-email attempt limit in signInWithPassword makes up for the lower count.
const ROUNDS = 30000;
export async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, key, 256);
  return `pbkdf2$${ROUNDS}$${b64(salt)}$${b64(bits)}`;
}
async function checkPassword(pw, stored) {
  const [kind, iter, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2') return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const a = b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: Number(iter) }, key, 256));
  let d = a.length ^ hash.length;
  for (let i = 0; i < Math.min(a.length, hash.length); i++) d |= a.charCodeAt(i) ^ hash.charCodeAt(i);
  return d === 0;
}
async function sha256(s) { return b64(await crypto.subtle.digest('SHA-256', enc.encode(s))); }

// ---------- base tables every app gets ----------
const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS _kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  session_version INTEGER NOT NULL DEFAULT 0,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS _login_fails (email TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS _resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, exp INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'recover', password_hash TEXT);
CREATE TABLE IF NOT EXISTS _files (bucket TEXT NOT NULL, path TEXT NOT NULL, type TEXT, size INTEGER NOT NULL, chunks INTEGER NOT NULL, owner TEXT, created_at TEXT NOT NULL, PRIMARY KEY (bucket, path));
CREATE TABLE IF NOT EXISTS _file_chunks (bucket TEXT NOT NULL, path TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (bucket, path, n));
`;
const splitSql = (sql) => sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').split(/;\s*(?:\n|$)/).map((x) => x.trim()).filter(Boolean);

// ---------- select-list parsing (supports one level of `rel(cols)` embedding) ----------
function splitTop(s) {
  const out = []; let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function parseSelect(str) {
  const plain = [], embeds = [];
  for (const part of splitTop(str || '*')) {
    const m = part.match(/^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*)(?:!inner)?\((.*)\)$/i);
    if (m) embeds.push({ as: m[1] || m[2], rel: m[2], cols: m[3] });
    else plain.push(part);
  }
  return { plain, embeds };
}

// Email through Resend's free plan when RESEND_API_KEY and a sender (MAIL_FROM) are set in Cloudflare.
const resendMail = (from) => async (env, { to, subject, text }) => {
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, text }) });
  if (!r.ok) throw new DbError('Could not send the email. Please try again later.', 'email_send_failed', 502);
};

export function createEngine(cfg) {
  const rules = cfg.rules || {};
  const mailer = (env) => {
    if (cfg.mail) return cfg.mail;
    const from = env.MAIL_FROM || env.EMAIL_FROM || cfg.mailFrom;
    const send = env.RESEND_API_KEY && from ? resendMail(from) : null;
    // every email says which app it is from, so it isn't taken for spam
    return send && cfg.appName ? (e, m) => send(e, { ...m, subject: `${cfg.appName}: ${m.subject}`, text: `${m.text}\n\n${cfg.appName}` }) : send;
  };
  const siteBase = (ctx) => String(cfg.siteUrl?.(ctx.env) || ctx.env.SITE_URL || ctx.origin || '').replace(/\/$/, '');
  async function emailLink(ctx, userId, kind, extra = {}) {
    const token = randomB64(32);
    await ctx.db.prepare('INSERT INTO _resets (token_hash, user_id, exp, kind, password_hash) VALUES (?,?,?,?,?)').bind(await sha256(token), userId, Date.now() + (kind === 'confirm' ? 72 : 1) * 3600e3, kind, extra.password_hash || null).run();
    return token;
  }
  const cookieName = cfg.cookie || 'sid';
  const days = cfg.sessionDays || 30;
  let ready = null;
  const colCache = new Map();

  async function setup(env) {
    if (!ready) ready = (async () => {
      const stmts = [...splitSql(BASE_SCHEMA), ...splitSql(cfg.schema || '')];
      await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
      // columns added after launch: ALTER TABLE ... ADD COLUMN fails once the column exists, so each runs alone
      for (const m of cfg.migrations || []) {
        try { await env.DB.prepare(m).run(); } catch (e) { if (!/duplicate column/i.test(String(e?.message || e))) throw e; }
      }
    })().catch((e) => { ready = null; throw e; });
    return ready;
  }
  async function columns(env, table) {
    if (colCache.has(table)) return colCache.get(table);
    const { results } = await env.DB.prepare(`PRAGMA table_info("${table}")`).all();
    const info = { names: new Set(results.map((r) => r.name)), pk: results.filter((r) => r.pk > 0).sort((a, b) => a.pk - b.pk).map((r) => r.name), types: Object.fromEntries(results.map((r) => [r.name, r.type])) };
    if (info.names.size) colCache.set(table, info);
    return info;
  }
  const colName = (info, c) => {
    if (!IDENT.test(c) || !info.names.has(c)) throw new DbError(`column "${c}" does not exist`, '42703');
    return `"${c}"`;
  };

  // ---------- who is asking ----------
  async function context(env, jar, origin, service) {
    await setup(env);
    const ctx = { env, db: env.DB, user: null, isAdmin: false, jar, origin };
    // Server code acting for the site itself (the old service_role key): every rule passes.
    if (service) { ctx.isAdmin = true; ctx.service = true; return ctx; }
    const token = jar?.get(cookieName);
    const s = token ? await verifyToken(env, token) : null;
    if (s && s.uid) {
      const u = await env.DB.prepare('SELECT * FROM auth_users WHERE id = ?').bind(s.uid).first();
      if (u && u.session_version === (s.v ?? 0)) ctx.user = publicUser(u);
    }
    ctx.isAdmin = ctx.user && cfg.isAdmin ? !!(await cfg.isAdmin(ctx)) : false;
    return ctx;
  }
  const publicUser = (u) => {
    let meta = {};
    try { meta = JSON.parse(u.meta || '{}'); } catch { /* empty */ }
    return { id: u.id, email: u.email, user_metadata: meta, created_at: u.created_at, email_confirmed_at: u.confirmed_at || null, identities: [{ id: u.id, provider: 'email' }] };
  };
  async function setSession(ctx, row) {
    const token = await sign(ctx.env, { uid: row.id, v: row.session_version ?? 0, exp: Date.now() + days * 864e5 });
    ctx.jar?.set(cookieName, token, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: days * 86400 });
    ctx.user = publicUser(row);
    ctx.isAdmin = cfg.isAdmin ? !!(await cfg.isAdmin(ctx)) : false;
  }

  // ---------- the query runner (row level security as rules) ----------
  function cond(ctx, rule, op, fallbackAdminOnly = true) {
    if (ctx.isAdmin) return true;
    const f = rule[op];
    if (f === undefined) return fallbackAdminOnly ? false : true;
    const r = typeof f === 'function' ? f(ctx) : f;
    return r;
  }
  function filterSql(info, rule, filters, args) {
    const parts = [];
    for (const f of filters) {
      if (f.op === 'or') {
        const ors = [];
        for (const item of splitTop(f.val)) {
          const m = item.match(/^([a-z_][a-z0-9_]*)\.(eq|neq|gt|gte|lt|lte|like|ilike|is)\.(.*)$/i);
          if (!m) throw new DbError('Unsupported or() filter', 'PGRST100');
          ors.push(...filterSql(info, rule, [{ op: m[2], col: m[1], val: m[3] === 'null' ? null : m[3].replace(/\*/g, '%') }], args));
        }
        parts.push(`(${ors.join(' OR ')})`);
        continue;
      }
      const c = colName(info, f.col);
      let sql;
      switch (f.op) {
        case 'eq': sql = `${c} = ?`; args.push(toDb(f.val, f.col, rule)); break;
        case 'neq': sql = `${c} IS NOT ?`; args.push(toDb(f.val, f.col, rule)); break;
        case 'gt': case 'gte': case 'lt': case 'lte':
          sql = `${c} ${{ gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.op]} ?`; args.push(toDb(f.val, f.col, rule)); break;
        case 'like': sql = `${c} LIKE ? ESCAPE '\\'`; args.push(f.val); break; // backslash escapes, as in Postgres
        case 'ilike': sql = `LOWER(${c}) LIKE LOWER(?) ESCAPE '\\'`; args.push(f.val); break;
        case 'is': if (f.val === null || f.val === 'null') sql = `${c} IS NULL`; else { sql = `${c} IS ?`; args.push(toDb(f.val, f.col, rule)); } break;
        case 'in': {
          const vals = Array.isArray(f.val) ? f.val : [];
          if (!vals.length) { sql = '0'; break; }
          sql = `${c} IN (${vals.map(() => '?').join(',')})`;
          vals.forEach((v) => args.push(toDb(v, f.col, rule)));
          break;
        }
        case 'contains': sql = `EXISTS (SELECT 1 FROM json_each(${c}) WHERE value IN (${(f.val || []).map(() => '?').join(',') || 'NULL'}))`; (f.val || []).forEach((v) => args.push(v)); break;
        default: throw new DbError(`Unsupported filter ${f.op}`, 'PGRST100');
      }
      parts.push(f.not ? `NOT (${sql})` : sql);
    }
    return parts;
  }
  function addRowCond(conds, args, r) {
    if (r === true) return true;
    if (!r) return false;
    const [sql, ...a] = r;
    conds.push(`(${sql})`); args.push(...a);
    return true;
  }

  async function run(ctx, q) {
    const env = ctx.env;
    const table = q.table;
    const rule = rules[table];
    if (!IDENT.test(table || '') || !rule) throw new DbError(`relation "${table}" does not exist`, '42P01', 404);
    const info = await columns(env, table);
    const args = [];
    const conds = filterSql(info, rule, q.filters, args);
    const action = q.action;

    if (action === 'select') {
      // a column only its owner may see can't be used to pick rows either
      if (rule.ownOnly && !ctx.isAdmin && JSON.stringify(q.filters || []).match(new RegExp(`"(${rule.ownOnly.columns.join('|')})[".]`))) throw new DbError('permission denied for that column', '42501', 403);
      if (!addRowCond(conds, args, cond(ctx, rule, 'read'))) return { data: [], count: 0 };
      const w = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
      let count = null;
      if (q.count) count = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM "${table}"${w}`).bind(...args).first()).n;
      if (q.head) return { data: null, count };
      const { plain, embeds } = parseSelect(q.columns);
      let cols = plain.length === 0 || plain.includes('*') ? ['*'] : plain.map((c) => colName(info, c));
      for (const e of embeds) {
        const rel = rule.relations?.[e.rel];
        if (!rel) throw new DbError(`Could not find a relationship for ${e.rel}`, 'PGRST200');
        if (cols[0] !== '*' && !cols.includes(`"${rel.local}"`)) cols.push(colName(info, rel.local));
      }
      const order = (q.order || []).map((o) => `${colName(info, o.col)} ${o.asc ? 'ASC NULLS LAST' : 'DESC NULLS FIRST'}`);
      let sql = `SELECT ${cols.join(', ')} FROM "${table}"${w}${order.length ? ' ORDER BY ' + order.join(', ') : ''}`;
      sql += ` LIMIT ${q.limit != null ? Math.max(0, Math.min(5000, Number(q.limit) | 0)) : 1000}`;
      if (q.offset) sql += ` OFFSET ${Math.max(0, Number(q.offset) | 0)}`;
      const rows = (await env.DB.prepare(sql).bind(...args).all()).results.map((r) => fromDb(r, rule, ctx));
      for (const e of embeds) {
        const rel = rule.relations[e.rel];
        const keys = [...new Set(rows.map((r) => r[rel.local]).filter((v) => v != null))];
        const relRule = rules[rel.table];
        const cols2 = e.cols.split(',').map((s) => s.trim()).filter(Boolean);
        const found = keys.length ? (await run(ctx, { table: rel.table, action: 'select', columns: [...new Set([...cols2, rel.foreign])].join(','), filters: [{ op: 'in', col: rel.foreign, val: keys }], order: [] })).data : [];
        const byKey = new Map(found.map((x) => [x[rel.foreign], x]));
        for (const r of rows) {
          const hit = byKey.get(r[rel.local]);
          if (!hit) { r[e.as] = rel.many ? [] : null; continue; }
          const pick = cols2.includes('*') ? { ...hit } : Object.fromEntries(cols2.map((c) => [c, hit[c]]));
          r[e.as] = rel.many ? [pick] : pick;
        }
        void relRule;
      }
      return { data: rows, count };
    }

    if (action === 'insert' || action === 'upsert') {
      const list = (Array.isArray(q.values) ? q.values : [q.values]).filter(Boolean);
      const stmts = [];
      for (const raw of list) {
        const row = { ...raw };
        if (info.pk.length === 1 && info.pk[0] === 'id' && /TEXT/i.test(info.types.id || '') && row.id == null) row.id = crypto.randomUUID();
        for (const c of rule.readonly || []) if (!ctx.isAdmin) delete row[c];
        if (rule.beforeInsert) await rule.beforeInsert(ctx, row);
        if (!ctx.isAdmin) {
          const ok = typeof rule.insert === 'function' ? await rule.insert(ctx, row) : rule.insert === true;
          if (!ok) throw new DbError(`new row violates row-level security policy for table "${table}"`, '42501', 403);
        }
        const keys = Object.keys(row).filter((k) => row[k] !== undefined);
        keys.forEach((k) => colName(info, k));
        let sql = `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
        if (action === 'upsert') {
          if (!ctx.isAdmin && !(typeof rule.update === 'function' ? rule.update(ctx) : rule.update)) throw new DbError(`new row violates row-level security policy for table "${table}"`, '42501', 403);
          const target = q.onConflict ? q.onConflict.split(',').map((s) => s.trim()) : info.pk;
          target.forEach((k) => colName(info, k));
          const upd = keys.filter((k) => !target.includes(k));
          sql += q.ignoreDuplicates || !upd.length ? ` ON CONFLICT (${target.map((k) => `"${k}"`).join(', ')}) DO NOTHING` : ` ON CONFLICT (${target.map((k) => `"${k}"`).join(', ')}) DO UPDATE SET ${upd.map((k) => `"${k}" = excluded."${k}"`).join(', ')}`;
        }
        stmts.push(env.DB.prepare(sql + ' RETURNING *').bind(...keys.map((k) => toDb(row[k], k, rule))));
      }
      if (!stmts.length) return { data: [] };
      const res = await env.DB.batch(stmts);
      const out = [];
      res.forEach((r) => (r.results || []).forEach((x) => out.push(fromDb(x, rule, ctx))));
      // side effects after a saved insert (for example an alert); a failure here never undoes the insert
      if (rule.afterInsert) { try { await rule.afterInsert(ctx, out); } catch (e) { console.error(e); } }
      return { data: out };
    }

    if (action === 'update' || action === 'delete') {
      if (!addRowCond(conds, args, cond(ctx, rule, action))) throw new DbError(`permission denied for table ${table}`, '42501', 403);
      if (!conds.length) throw new DbError('UPDATE and DELETE need a filter', '21000');
      const w = ` WHERE ${conds.join(' AND ')}`;
      if (action === 'delete') {
        const { results } = await env.DB.prepare(`DELETE FROM "${table}"${w} RETURNING *`).bind(...args).all();
        return { data: results.map((r) => fromDb(r, rule, ctx)) };
      }
      const vals = { ...(q.values || {}) };
      for (const c of rule.readonly || []) if (!ctx.isAdmin) delete vals[c];
      for (const c of rule.touch || []) if (info.names.has(c)) vals[c] = nowIso();
      const keys = Object.keys(vals).filter((k) => vals[k] !== undefined);
      if (!keys.length) return { data: [] };
      keys.forEach((k) => colName(info, k));
      const { results } = await env.DB.prepare(`UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')}${w} RETURNING *`).bind(...keys.map((k) => toDb(vals[k], k, rule)), ...args).all();
      return { data: results.map((r) => fromDb(r, rule, ctx)) };
    }
    throw new DbError('Unknown action', 'PGRST000');
  }

  const asError = (e) => {
    const m = String(e?.message || e);
    if (e instanceof DbError) return { message: e.message, code: e.code, status: e.status };
    if (/UNIQUE constraint/i.test(m)) return { message: 'duplicate key value violates unique constraint', code: '23505' };
    if (/CHECK constraint/i.test(m)) return { message: 'new row violates check constraint', code: '23514' };
    if (/NOT NULL constraint/i.test(m)) return { message: m.replace(/^.*?:\s*/, 'null value violates not-null constraint: '), code: '23502' };
    if (/FOREIGN KEY constraint/i.test(m)) return { message: 'violates foreign key constraint', code: '23503' };
    if (/^[a-z_]+$/.test(m)) return { message: m, code: 'P0001' }; // rpc error codes, like Postgres RAISE
    console.error(e);
    return { message: m, code: 'XX000' };
  };

  // ---------- the chainable query object ----------
  class Query {
    constructor(ctxP, table) { this.ctxP = ctxP; this.q = { table, action: 'select', columns: '*', filters: [], order: [] }; this.mode = null; }
    select(columns = '*', opts = {}) {
      if (this.q.action === 'select') { this.q.columns = columns; if (opts.count) this.q.count = true; if (opts.head) this.q.head = true; }
      else this.q.returning = columns;
      return this;
    }
    insert(values) { this.q.action = 'insert'; this.q.values = values; return this; }
    upsert(values, opts = {}) { this.q.action = 'upsert'; this.q.values = values; this.q.onConflict = opts.onConflict; this.q.ignoreDuplicates = opts.ignoreDuplicates; return this; }
    update(values) { this.q.action = 'update'; this.q.values = values; return this; }
    delete() { this.q.action = 'delete'; return this; }
    f(op, col, val, not) { this.q.filters.push({ op, col, val, not }); return this; }
    eq(c, v) { return this.f('eq', c, v); }
    neq(c, v) { return this.f('neq', c, v); }
    gt(c, v) { return this.f('gt', c, v); }
    gte(c, v) { return this.f('gte', c, v); }
    lt(c, v) { return this.f('lt', c, v); }
    lte(c, v) { return this.f('lte', c, v); }
    like(c, v) { return this.f('like', c, v); }
    ilike(c, v) { return this.f('ilike', c, v); }
    is(c, v) { return this.f('is', c, v); }
    in(c, v) { return this.f('in', c, v); }
    contains(c, v) { return this.f('contains', c, v); }
    or(expr) { return this.f('or', null, expr); }
    not(c, op, v) { return this.f(op, c, op === 'in' && typeof v === 'string' ? v.replace(/^\(|\)$/g, '').split(',') : v, true); }
    match(obj) { for (const [k, v] of Object.entries(obj)) this.eq(k, v); return this; }
    order(c, opts = {}) { this.q.order.push({ col: c, asc: opts.ascending !== false }); return this; }
    limit(n) { this.q.limit = n; return this; }
    range(a, b) { this.q.offset = a; this.q.limit = b - a + 1; return this; }
    single() { this.mode = 'single'; return this; }
    maybeSingle() { this.mode = 'maybe'; return this; }
    async exec() {
      try {
        const ctx = await this.ctxP;
        const r = await run(ctx, this.q);
        let data = r.data;
        if (this.q.action !== 'select' && this.q.returning == null && !this.mode) data = null;
        if (this.mode && Array.isArray(data)) {
          if (data.length > 1) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }, count: r.count ?? null };
          if (!data.length) return this.mode === 'maybe' ? { data: null, error: null, count: r.count ?? null } : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }, count: r.count ?? null };
          data = data[0];
        }
        return { data, error: null, count: r.count ?? null, status: 200 };
      } catch (e) {
        return { data: null, error: asError(e), count: null };
      }
    }
    then(res, rej) { return this.exec().then(res, rej); }
  }

  // ---------- files, kept in D1 in pieces ----------
  async function putFile(ctx, bucket, path, body, type) {
    const buf = new Uint8Array(body instanceof ArrayBuffer ? body : body.arrayBuffer ? await body.arrayBuffer() : body);
    const max = cfg.storage?.[bucket]?.maxBytes || 10_000_000;
    if (buf.byteLength > max) throw new DbError('The object exceeded the maximum allowed size', '413', 413);
    const n = Math.max(1, Math.ceil(buf.byteLength / CHUNK));
    const stmts = [
      ctx.db.prepare('DELETE FROM _file_chunks WHERE bucket = ? AND path = ?').bind(bucket, path),
      ctx.db.prepare('INSERT OR REPLACE INTO _files (bucket, path, type, size, chunks, owner, created_at) VALUES (?,?,?,?,?,?,?)').bind(bucket, path, type || 'application/octet-stream', buf.byteLength, n, ctx.user?.id || null, nowIso())
    ];
    for (let i = 0; i < n; i++) stmts.push(ctx.db.prepare('INSERT INTO _file_chunks (bucket, path, n, data) VALUES (?,?,?,?)').bind(bucket, path, i, buf.slice(i * CHUNK, (i + 1) * CHUNK)));
    await ctx.db.batch(stmts);
  }
  const safePath = (p) => {
    const s = String(p || '').replace(/^\/+/, '');
    if (!s || s.length > 400 || s.includes('..') || !/^[A-Za-z0-9._\-/ @]+$/.test(s)) throw new DbError('Invalid key', 'InvalidKey');
    return s;
  };
  const fileUrl = (bucket, path) => `/api/files/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
  async function signedUrl(env, bucket, path, secs) {
    const exp = Date.now() + Math.max(60, Number(secs) || 3600) * 1000;
    const t = await sign(env, { f: `${bucket}/${path}`, exp });
    return `${fileUrl(bucket, path)}?token=${encodeURIComponent(t)}`;
  }
  function bucketApi(ctxP, bucket) {
    const b = cfg.storage?.[bucket];
    const wrap = (fn) => async (...a) => {
      try { return { data: await fn(await ctxP, ...a), error: null }; } catch (e) { return { data: null, error: asError(e) }; }
    };
    return {
      upload: wrap(async (ctx, path, body, opts = {}) => {
        path = safePath(path);
        if (!b) throw new DbError('Bucket not found', '404', 404);
        if (!ctx.isAdmin && !(b.upload && await b.upload(ctx, path))) throw new DbError('new row violates row-level security policy', '42501', 403);
        const type = opts.contentType || body?.type || 'application/octet-stream';
        if (b.types && !b.types.includes(type)) throw new DbError(`mime type ${type} is not supported`, '415', 415);
        if (!opts.upsert && await ctx.db.prepare('SELECT 1 FROM _files WHERE bucket = ? AND path = ?').bind(bucket, path).first()) throw new DbError('The resource already exists', '409', 409);
        await putFile(ctx, bucket, path, body, type);
        return { path, fullPath: `${bucket}/${path}` };
      }),
      remove: wrap(async (ctx, paths) => {
        const out = [];
        for (let p of paths || []) {
          p = safePath(p);
          const row = await ctx.db.prepare('SELECT owner FROM _files WHERE bucket = ? AND path = ?').bind(bucket, p).first();
          if (!row) continue;
          if (!ctx.isAdmin && !(b?.remove ? await b.remove(ctx, p, row) : row.owner && row.owner === ctx.user?.id)) continue;
          await ctx.db.batch([ctx.db.prepare('DELETE FROM _file_chunks WHERE bucket = ? AND path = ?').bind(bucket, p), ctx.db.prepare('DELETE FROM _files WHERE bucket = ? AND path = ?').bind(bucket, p)]);
          out.push({ name: p });
        }
        return out;
      }),
      list: wrap(async (ctx, prefix = '') => {
        if (!ctx.isAdmin && !(b?.list && await b.list(ctx, prefix))) return [];
        const { results } = await ctx.db.prepare('SELECT path, size, created_at FROM _files WHERE bucket = ? AND path LIKE ? ORDER BY path').bind(bucket, `${prefix ? prefix.replace(/\/?$/, '/') : ''}%`).all();
        return results.map((r) => ({ name: r.path.slice(prefix ? prefix.replace(/\/?$/, '/').length : 0), id: r.path, created_at: r.created_at, metadata: { size: r.size } }));
      }),
      createSignedUrl: wrap(async (ctx, path, secs) => {
        path = safePath(path);
        if (!ctx.isAdmin && !(b?.read && await b.read(ctx, path))) throw new DbError('Object not found', '404', 404);
        return { signedUrl: await signedUrl(ctx.env, bucket, path, secs) };
      }),
      createSignedUrls: wrap(async (ctx, paths, secs) => {
        const out = [];
        for (const p0 of paths || []) {
          const path = safePath(p0);
          const ok = ctx.isAdmin || (b?.read && await b.read(ctx, path));
          out.push(ok ? { path, signedUrl: await signedUrl(ctx.env, bucket, path, secs), error: null } : { path, signedUrl: null, error: 'Object not found' });
        }
        return out;
      }),
      getPublicUrl: (path) => ({ data: { publicUrl: fileUrl(bucket, safePath(path)) } })
    };
  }
  // GET /api/files/<bucket>/<path>[?token=...]
  async function serveFile(request, env) {
    await setup(env);
    const url = new URL(request.url);
    const [bucket, ...rest] = url.pathname.replace(/^\/api\/files\//, '').split('/');
    let path;
    try { path = safePath(rest.map(decodeURIComponent).join('/')); } catch { return new Response('Not found', { status: 404 }); }
    const b = cfg.storage?.[bucket];
    if (!b) return new Response('Not found', { status: 404 });
    if (!b.public) {
      const t = await verifyToken(env, url.searchParams.get('token'));
      if (!t || t.f !== `${bucket}/${path}`) return new Response('Not found', { status: 404 });
    }
    const f = await env.DB.prepare('SELECT type, size, chunks FROM _files WHERE bucket = ? AND path = ?').bind(bucket, path).first();
    if (!f) return new Response('Not found', { status: 404 });
    const { results } = await env.DB.prepare('SELECT data FROM _file_chunks WHERE bucket = ? AND path = ? ORDER BY n').bind(bucket, path).all();
    const out = new Uint8Array(f.size);
    let at = 0;
    for (const r of results) { const d = new Uint8Array(r.data); out.set(d, at); at += d.byteLength; }
    return new Response(out, { headers: { 'content-type': f.type || 'application/octet-stream', 'cache-control': b.public ? 'public, max-age=31536000, immutable' : 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
  }

  // ---------- auth ----------
  function authApi(ctxP) {
    const wrap = (fn) => async (...a) => {
      try { return { data: await fn(await ctxP, ...a), error: null }; } catch (e) { return { data: { user: null, session: null }, error: asError(e) }; }
    };
    return {
      getUser: async (token) => { const ctx = await ctxP; return { data: { user: ctx.user }, error: ctx.user ? null : { message: 'Auth session missing!', code: 'session_missing' } }; },
      getSession: async () => { const ctx = await ctxP; return { data: { session: ctx.user ? { user: ctx.user } : null }, error: null }; },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: wrap(async (ctx, { email, password }) => {
        email = String(email || '').trim().toLowerCase();
        const since = Date.now() - 15 * 60000;
        const fails = (await ctx.db.prepare('SELECT COUNT(*) AS n FROM _login_fails WHERE email = ? AND at > ?').bind(email, since).first()).n;
        if (fails >= 8) throw new DbError('Too many attempts. Please wait 15 minutes and try again.', 'over_request_rate_limit', 429);
        const u = await ctx.db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(email).first();
        if (!u || !u.password_hash || !await checkPassword(String(password || ''), u.password_hash)) {
          await ctx.db.batch([ctx.db.prepare('INSERT INTO _login_fails (email, at) VALUES (?, ?)').bind(email, Date.now()), ctx.db.prepare('DELETE FROM _login_fails WHERE at < ?').bind(since)]);
          throw new DbError('Invalid login credentials', 'invalid_credentials', 400);
        }
        if (!u.confirmed_at && mailer(ctx.env) && cfg.confirmEmail !== false) throw new DbError('Email not confirmed', 'email_not_confirmed', 400);
        await setSession(ctx, u);
        return { user: ctx.user, session: { user: ctx.user } };
      }),
      signUp: wrap(async (ctx, { email, password, options = {} }) => {
        email = String(email || '').trim().toLowerCase();
        if (cfg.signup === false) throw new DbError('Signups not allowed for this instance', 'signup_disabled', 403);
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new DbError('Unable to validate email address: invalid format', 'validation_failed');
        if (String(password || '').length < (cfg.minPassword || 8)) throw new DbError(`Password should be at least ${cfg.minPassword || 8} characters.`, 'weak_password');
        const mail = cfg.confirmEmail !== false ? mailer(ctx.env) : null;
        const hash = await hashPassword(String(password));
        const existing = await ctx.db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(email).first();
        if (existing) {
          // An account copied over from Supabase has no password yet. With email set up, the
          // owner can claim it by signing up again: the new password counts once they click the link.
          if (existing.password_hash || !mail) throw new DbError('User already registered', 'user_already_exists');
          const token = await emailLink(ctx, existing.id, 'claim', { password_hash: hash });
          await mail(ctx.env, { to: email, subject: 'Confirm your email', text: `Click this link to confirm your email and finish setting up your account:\n\n${siteBase(ctx)}/api/auth/confirm?token=${token}\n\nIf you didn't ask for this, ignore this email.` });
          return { user: publicUser(existing), session: null };
        }
        const row = { id: crypto.randomUUID(), email, password_hash: hash, meta: JSON.stringify(options.data || {}), session_version: 0, confirmed_at: mail ? null : nowIso(), created_at: nowIso() };
        await ctx.db.prepare('INSERT INTO auth_users (id, email, password_hash, meta, session_version, confirmed_at, created_at) VALUES (?,?,?,?,?,?,?)').bind(row.id, row.email, row.password_hash, row.meta, 0, row.confirmed_at, row.created_at).run();
        const user = publicUser(row);
        if (cfg.onSignup) await cfg.onSignup({ ...ctx, user }, user, options.data || {});
        if (mail) {
          const token = await emailLink(ctx, row.id, 'confirm');
          await mail(ctx.env, { to: email, subject: 'Confirm your email', text: `Click this link to confirm your email:\n\n${siteBase(ctx)}/api/auth/confirm?token=${token}\n\nIf you didn't sign up, ignore this email.` });
          return { user, session: null };
        }
        if (cfg.onConfirm) await cfg.onConfirm({ ...ctx, user }, user);
        await setSession(ctx, row);
        return { user: ctx.user, session: { user: ctx.user } };
      }),
      signOut: async () => { const ctx = await ctxP; ctx.jar?.delete(cookieName); ctx.user = null; ctx.isAdmin = false; return { error: null }; },
      updateUser: wrap(async (ctx, { password, data, email }) => {
        if (!ctx.user) throw new DbError('Auth session missing!', 'session_missing', 401);
        if (email) throw new DbError('Changing the email address is not available', 'not_supported');
        const u = await ctx.db.prepare('SELECT * FROM auth_users WHERE id = ?').bind(ctx.user.id).first();
        if (data) {
          const meta = { ...JSON.parse(u.meta || '{}'), ...data };
          await ctx.db.prepare('UPDATE auth_users SET meta = ? WHERE id = ?').bind(JSON.stringify(meta), u.id).run();
        }
        if (password) {
          if (String(password).length < (cfg.minPassword || 8)) throw new DbError(`Password should be at least ${cfg.minPassword || 8} characters.`, 'weak_password');
          await ctx.db.prepare('UPDATE auth_users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?').bind(await hashPassword(String(password)), u.id).run();
        }
        await setSession(ctx, await ctx.db.prepare('SELECT * FROM auth_users WHERE id = ?').bind(u.id).first());
        return { user: ctx.user };
      }),
      // Emails a one-time link. Following it signs the person in and lands on `redirectTo`
      // with #type=recovery, just as Supabase did, so the app's "set a new password" screen works.
      resetPasswordForEmail: async (email, opts = {}) => {
        const ctx = await ctxP;
        try {
          const mail = mailer(ctx.env);
          if (!mail) throw new DbError('Password reset emails are not set up yet', 'email_not_configured');
          email = String(email || '').trim().toLowerCase();
          const u = await ctx.db.prepare('SELECT id FROM auth_users WHERE email = ?').bind(email).first();
          if (u) {
            const token = await emailLink(ctx, u.id, 'recover');
            const base = siteBase(ctx);
            let next = '/';
            try { const t = new URL(opts.redirectTo, base || 'https://x'); if (!base || t.origin === new URL(base).origin) next = t.pathname + t.search; } catch { /* default */ }
            await mail(ctx.env, { to: email, subject: 'Reset your password', text: `Use this link within an hour to set a new password:\n\n${base}/api/auth/recover?token=${token}&next=${encodeURIComponent(next)}\n\nIf you didn't ask for this, ignore this email.` });
          }
          return { data: {}, error: null };
        } catch (e) { return { data: null, error: asError(e) }; }
      }
    };
  }
  // GET /api/auth/recover?token=...&next=/path   (password reset link)
  // GET /api/auth/confirm?token=...                (email confirmation link)
  // Both sign the person in. Returns { redirect } for the route handler to send.
  async function authLink(request, env, jar) {
    const url = new URL(request.url);
    const ctx = await context(env, jar, url.origin);
    const kindWanted = url.pathname.endsWith('/confirm') ? 'confirm' : 'recover';
    const r = await env.DB.prepare('DELETE FROM _resets WHERE token_hash = ? RETURNING user_id, exp, kind, password_hash').bind(await sha256(url.searchParams.get('token') || '')).first();
    const nextRaw = url.searchParams.get('next') || '/';
    const next = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/';
    const after = cfg.confirmRedirect || '/';
    if (!r || r.exp < Date.now() || (kindWanted === 'recover') !== (r.kind === 'recover')) return { redirect: `${kindWanted === 'recover' ? next : after}#error=link_expired` };
    if (r.kind === 'claim') await env.DB.prepare('UPDATE auth_users SET password_hash = ?, confirmed_at = COALESCE(confirmed_at, ?), session_version = session_version + 1 WHERE id = ?').bind(r.password_hash, nowIso(), r.user_id).run();
    else await env.DB.prepare('UPDATE auth_users SET confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?').bind(nowIso(), r.user_id).run();
    const u = await env.DB.prepare('SELECT * FROM auth_users WHERE id = ?').bind(r.user_id).first();
    if (!u) return { redirect: `${after}#error=link_expired` };
    if (r.kind !== 'recover' && cfg.onConfirm) await cfg.onConfirm({ ...ctx, user: publicUser(u) }, publicUser(u));
    await setSession(ctx, u);
    return { redirect: r.kind === 'recover' ? `${next}#type=recovery` : after };
  }

  // ---------- HTTP API for browser code (see browser.js) ----------
  // POST /api/d1/db, POST /api/d1/rpc/<name>, GET /api/d1/auth/session,
  // POST /api/d1/auth/<login|signup|logout|update|recover>,
  // PUT|DELETE /api/d1/storage/<bucket>/<path>, POST /api/d1/storage/<bucket>/sign
  async function handleApi(request, env, jar) {
    const url = new URL(request.url);
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    const send = (r) => (r.error ? json({ error: r.error }, r.error.status || 400) : json({ data: r.data ?? null, count: r.count ?? null }));
    if (request.method !== 'GET') {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) return json({ error: { message: 'Cross-site request refused' } }, 403);
    }
    const c = client(env, jar, { origin: url.origin });
    const parts = url.pathname.replace(/^\/api\/d1\/?/, '').split('/');
    const body = async () => (request.headers.get('content-type') || '').includes('json') ? await request.json().catch(() => ({})) : {};
    try {
      if (parts[0] === 'db' && request.method === 'POST') {
        const q = await body();
        const query = c.from(q.table);
        query.q = { table: q.table, action: ['select', 'insert', 'update', 'upsert', 'delete'].includes(q.action) ? q.action : 'select', columns: q.columns || '*', filters: Array.isArray(q.filters) ? q.filters : [], order: Array.isArray(q.order) ? q.order : [], values: q.values, onConflict: q.onConflict, ignoreDuplicates: q.ignoreDuplicates, count: !!q.count, head: !!q.head, limit: q.limit, offset: q.offset, returning: '*' };
        return send(await query.exec());
      }
      if (parts[0] === 'rpc' && request.method === 'POST') return send(await c.rpc(parts[1], await body()));
      if (parts[0] === 'auth') {
        const a = parts[1], b = request.method === 'POST' ? await body() : {};
        if (a === 'session') { const { data } = await c.auth.getSession(); return json({ data: { session: data.session } }); }
        if (request.method !== 'POST') return json({ error: { message: 'Not found' } }, 404);
        if (a === 'login') return send(await c.auth.signInWithPassword({ email: b.email, password: b.password }));
        if (a === 'signup') return send(await c.auth.signUp({ email: b.email, password: b.password, options: { data: b.data || {} } }));
        if (a === 'logout') return send(await c.auth.signOut());
        if (a === 'update') return send(await c.auth.updateUser({ password: b.password, data: b.data }));
        if (a === 'recover') return send(await c.auth.resetPasswordForEmail(b.email, { redirectTo: b.redirectTo }));
      }
      if (parts[0] === 'storage') {
        const bucket = parts[1];
        const st = c.storage.from(bucket);
        if (request.method === 'PUT') return send(await st.upload(parts.slice(2).map(decodeURIComponent).join('/'), await request.arrayBuffer(), { contentType: request.headers.get('content-type') || undefined, upsert: url.searchParams.get('upsert') === '1' }));
        if (request.method === 'DELETE') return send(await st.remove((await body()).paths || []));
        if (request.method === 'POST' && parts[2] === 'sign') { const b = await body(); return send(await st.createSignedUrls(b.paths || [], b.expiresIn)); }
      }
      return json({ error: { message: 'Not found' } }, 404);
    } catch (e) {
      const err = asError(e);
      return json({ error: err }, err.status || 400);
    }
  }

  // ---------- the client ----------
  function client(env, jar, opts = {}) {
    const ctxP = context(env, jar, opts.origin, opts.service);
    return {
      from: (table) => new Query(ctxP, table),
      rpc: async (name, args = {}) => {
        try {
          const fn = cfg.rpc?.[name];
          if (!fn) throw new DbError(`Could not find the function ${name}`, 'PGRST202', 404);
          return { data: (await fn(await ctxP, args)) ?? null, error: null };
        } catch (e) { return { data: null, error: asError(e) }; }
      },
      auth: authApi(ctxP),
      storage: { from: (bucket) => bucketApi(ctxP, bucket) },
      context: () => ctxP
    };
  }

  return { client, serveFile, authLink, handleApi, setup, context, run };
}

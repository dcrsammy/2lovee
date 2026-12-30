// Browser push alerts for 2lovee, with no outside service and no keys to set up.
// The Worker makes its own VAPID key pair on first use and keeps it in the database.
// Pushes carry no message text: the phone wakes the app's service worker, which asks
// /api/push/latest what happened, so the push services never see who wrote what.

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = new TextEncoder();
// only real browser push services, so the Worker never posts to an address a member made up
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export const okEndpoint = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && PUSH_HOSTS.some((r) => r.test(x.hostname)); } catch { return false; } };

let cached = null;
export async function vapid(env) {
  if (cached) return cached;
  let row = await env.DB.prepare("SELECT v FROM _kv WHERE k = 'vapid'").first();
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const v = JSON.stringify({ jwk: await crypto.subtle.exportKey('jwk', pair.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)) });
    await env.DB.prepare("INSERT OR IGNORE INTO _kv (k, v) VALUES ('vapid', ?)").bind(v).run();
    row = await env.DB.prepare("SELECT v FROM _kv WHERE k = 'vapid'").first();
  }
  const { jwk, pub } = JSON.parse(row.v);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  cached = { key, pub };
  return cached;
}

async function jwt(key, aud, sub) {
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `${body}.${b64u(sig)}`;
}

// Saves what happened for the member, then wakes each of their devices. Alerts for the
// same chat within a minute are folded into one, so a fast chat doesn't buzz every line.
export async function alert(env, userId, { title, body, tag, url = '/' }) {
  const db = env.DB;
  const recent = await db.prepare("SELECT 1 FROM push_notes WHERE user_id = ? AND tag = ? AND created_at > ?").bind(userId, tag, new Date(Date.now() - 60e3).toISOString()).first();
  await db.batch([
    db.prepare('DELETE FROM push_notes WHERE created_at < ?').bind(new Date(Date.now() - 864e5).toISOString()),
    db.prepare('INSERT INTO push_notes (user_id, title, body, tag, url) VALUES (?, ?, ?, ?, ?)').bind(userId, title, body, tag, url),
  ]);
  if (recent) return 0;
  const { results } = await db.prepare('SELECT endpoint FROM push_subs WHERE user_id = ?').bind(userId).all();
  if (!results.length) return 0;
  const { key, pub } = await vapid(env);
  const sub = env.VAPID_SUBJECT || `mailto:${env.ADMIN_EMAIL || 'admin@2lovee.app'}`;
  let sent = 0;
  await Promise.all(results.map(async ({ endpoint }) => {
    const res = await fetch(endpoint, { method: 'POST', headers: { TTL: '86400', Urgency: 'high', 'Content-Length': '0', Authorization: `vapid t=${await jwt(key, new URL(endpoint).origin, sub)}, k=${pub}` } }).catch(() => null);
    if (res && (res.status === 404 || res.status === 410)) await db.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
    else if (res?.ok) sent++;
  }));
  return sent;
}

// runs the alert after the reply goes out, when the Worker gives us a way to (waitUntil)
export const later = (ctx, job) => {
  const p = job().catch((e) => console.error('push', e));
  if (ctx?.env?.waitUntil) ctx.env.waitUntil(p); else return p;
};

// 2lovee on Cloudflare: one Worker serves the app (dist/), its D1 database (replacing
// Supabase), file storage, sign-in and the Paystack payment functions.
import { engine, applyPayment } from './config.js';

function cookieJar(request) {
  const have = Object.fromEntries((request.headers.get('cookie') || '').split(/;\s*/).filter(Boolean).map((c) => {
    const i = c.indexOf('=');
    return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))];
  }));
  const out = [];
  return {
    jar: {
      get: (n) => have[n],
      set: (n, v, o) => out.push(`${n}=${encodeURIComponent(v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${o?.maxAge ?? 2592000}`),
      delete: (n) => out.push(`${n}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`),
    },
    apply(res) {
      if (!out.length) return res;
      const r = new Response(res.body, res);
      out.forEach((c) => r.headers.append('set-cookie', c));
      return r;
    },
  };
}
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

// Starts a Paystack checkout. The amount is always worked out here, never taken from the browser.
// a creator can take subscriptions, tips and sales while verified, not suspended and listed (fee paid, or an admin)
const LISTED = 'SELECT price, subaccount, is_creator, (verified = 1 AND suspended = 0 AND (is_admin = 1 OR creator_paid_until > ?)) AS listed FROM profiles WHERE id = ?';
async function pay(request, env, jar) {
  const url = new URL(request.url);
  if (request.headers.get('origin') && request.headers.get('origin') !== url.origin) return reply({ error: 'Cross-site request refused' }, 403);
  const ctx = await engine.client(env, jar, { origin: url.origin }).context();
  if (!ctx.user) return reply({ error: 'Log in' }, 401);
  if (!env.PAYSTACK_SECRET_KEY) return reply({ error: 'Payments are not set up yet' }, 503);
  const { kind, target, amount: tipAmount } = await request.json().catch(() => ({}));
  const db = env.DB;
  let amount = 0, subaccount = null, sale = null;
  if (kind === 'creator_fee') amount = Number(env.CREATOR_FEE || 2000);
  else if (kind === 'subscription') {
    const c = await db.prepare(LISTED).bind(new Date().toISOString(), String(target || '')).first();
    if (!c?.is_creator || !c.listed || String(target) === ctx.user.id) return reply({ error: 'Creator unavailable' }, 400);
    amount = c.price; subaccount = c.subaccount;
    if (!subaccount) return reply({ error: 'Creator has no payout account yet' }, 400);
  } else if (kind === 'task') {
    const t = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(Number(target)).first();
    if (!t || t.member !== ctx.user.id || t.status !== 'accepted') return reply({ error: 'Not payable' }, 400);
    const c = await db.prepare('SELECT subaccount FROM profiles WHERE id = ?').bind(t.concierge).first();
    amount = t.budget; subaccount = c?.subaccount ?? null;
    if (!subaccount) return reply({ error: 'Concierge has no payout account yet' }, 400);
  } else if (kind === 'tip' || kind === 'unlock' || kind === 'dm') {
    // one-off payments to a creator: a tip, one post, or one paid message
    let creator = String(target || '');
    if (kind === 'tip') amount = Math.round(Number(tipAmount));
    else if (kind === 'unlock') {
      const p = await db.prepare('SELECT creator, price FROM posts WHERE id = ? AND removed = 0 AND free = 0 AND price IS NOT NULL').bind(Number(target)).first();
      if (!p) return reply({ error: 'This post is not for sale' }, 400);
      if (await db.prepare('SELECT 1 FROM unlocks WHERE member = ? AND post_id = ?').bind(ctx.user.id, Number(target)).first()) return reply({ error: 'You already have this post' }, 400);
      creator = p.creator; amount = p.price;
    } else {
      const m = await db.prepare('SELECT creator, price FROM dms WHERE id = ? AND member = ? AND sender = creator AND price IS NOT NULL AND paid = 0').bind(Number(target), ctx.user.id).first();
      if (!m) return reply({ error: 'Nothing to pay for' }, 400);
      creator = m.creator; amount = m.price;
    }
    const c = await db.prepare(LISTED).bind(new Date().toISOString(), creator).first();
    if (!c?.is_creator || !c.listed || creator === ctx.user.id) return reply({ error: 'Creator unavailable' }, 400);
    if (!(amount >= 100 && amount <= 500000)) return reply({ error: 'Amounts are between ₦100 and ₦500,000' }, 400);
    subaccount = c.subaccount;
    if (!subaccount) return reply({ error: 'Creator has no payout account yet' }, 400);
    sale = { creator, item: kind === 'tip' ? null : Number(target) };
  } else return reply({ error: 'Unknown payment' }, 400);
  // no payments between people who have blocked each other
  const payee = sale?.creator ?? (kind === 'subscription' ? String(target) : null);
  if (payee && await db.prepare('SELECT 1 FROM blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?)').bind(ctx.user.id, payee, payee, ctx.user.id).first()) return reply({ error: 'Creator unavailable' }, 400);

  const reference = crypto.randomUUID();
  if (sale) await db.prepare('INSERT INTO sales (reference, payer, creator, kind, item, amount) VALUES (?, ?, ?, ?, ?, ?)').bind(reference, ctx.user.id, sale.creator, kind, sale.item, amount).run();
  else await db.prepare('INSERT INTO payments (reference, payer, kind, target, amount) VALUES (?, ?, ?, ?, ?)').bind(reference, ctx.user.id, kind, target == null ? null : String(target), amount).run();
  const res = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, 'content-type': 'application/json' },
    // subaccount split: the platform share is set on each Paystack subaccount
    body: JSON.stringify({ email: ctx.user.email, amount: amount * 100, reference, callback_url: env.APP_URL || url.origin, ...(subaccount && { subaccount }) }),
  }).catch(() => null);
  const out = res ? await res.json().catch(() => ({})) : {};
  return out.status ? reply({ url: out.data.authorization_url }) : reply({ error: out.message || 'Paystack error' }, 502);
}

// Paystack calls this after a payment. Set its URL in Paystack to https://<site>/api/paystack-webhook
async function webhook(request, env) {
  if (!env.PAYSTACK_SECRET_KEY) return new Response('not configured', { status: 503 });
  const raw = await request.text();
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PAYSTACK_SECRET_KEY), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (sig !== request.headers.get('x-paystack-signature')) return new Response('bad signature', { status: 401 });
  const { event, data } = JSON.parse(raw);
  if (event !== 'charge.success') return new Response('ignored');
  await engine.setup(env);
  try { await applyPayment(env.DB, String(data.reference), Number(data.amount)); } catch (e) { console.error(e); return new Response('retry', { status: 500 }); }
  return new Response('ok');
}

// Profile photos never change at the same address, so Cloudflare's edge keeps a copy for a day
// and most photos load without touching the database. (The edge cache works on a custom
// domain; on workers.dev it is skipped and photos come from D1 as before.)
async function cachedPhoto(request, env, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const hit = cache && await cache.match(request).catch(() => null);
  if (hit) return hit;
  const res = await engine.serveFile(request, env);
  if (cache && res.ok) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('cache-control', 'public, max-age=86400');
    ctx?.waitUntil(cache.put(request, copy).catch(() => {}));
  }
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(request);
    const { jar, apply } = cookieJar(request);
    // the same bindings, plus a way to finish work (like push alerts) after the reply has gone
    env = { ...env, waitUntil: (p) => ctx?.waitUntil(p) };
    try {
      if (p.startsWith('/api/d1/')) return apply(await engine.handleApi(request, env, jar));
      if (p.startsWith('/api/files/photos/') && request.method === 'GET') return await cachedPhoto(request, env, ctx);
      if (p.startsWith('/api/files/') && request.method === 'GET') return await engine.serveFile(request, env);
      if ((p === '/api/auth/confirm' || p === '/api/auth/recover') && request.method === 'GET') {
        const { redirect } = await engine.authLink(request, env, jar);
        return apply(new Response(null, { status: 302, headers: { location: new URL(redirect, url).toString() } }));
      }
      if (p === '/api/fn/pay' && request.method === 'POST') return await pay(request, env, jar);
      if (p === '/api/paystack-webhook' && request.method === 'POST') return await webhook(request, env);
      return reply({ error: 'Not found' }, 404);
    } catch (e) {
      console.error(e);
      return reply({ error: 'Server error' }, 500);
    }
  },
};

// Starts a Paystack checkout. The amount is always worked out here, never taken from the browser.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k)!

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const { data: { user } } = await db.auth.getUser(req.headers.get('Authorization')?.replace('Bearer ', '') ?? '')
  if (!user) return reply({ error: 'Log in' }, 401)
  const { kind, target } = await req.json()
  let amount = 0, subaccount: string | null = null

  if (kind === 'creator_fee') amount = Number(env('CREATOR_FEE') || 2000)
  else if (kind === 'subscription') {
    const { data: c } = await db.from('profiles').select('price,subaccount,is_creator,suspended').eq('id', target).single()
    if (!c?.is_creator || c.suspended) return reply({ error: 'Creator unavailable' }, 400)
    amount = c.price; subaccount = c.subaccount
    if (!subaccount) return reply({ error: 'Creator has no payout account yet' }, 400)
  } else if (kind === 'task') {
    const { data: t } = await db.from('tasks').select().eq('id', target).single()
    if (!t || t.member !== user.id || t.status !== 'accepted') return reply({ error: 'Not payable' }, 400)
    const { data: c } = await db.from('profiles').select('subaccount').eq('id', t.concierge).single()
    amount = t.budget; subaccount = c?.subaccount ?? null
    if (!subaccount) return reply({ error: 'Concierge has no payout account yet' }, 400)
  } else return reply({ error: 'Unknown payment' }, 400)

  const reference = crypto.randomUUID()
  await db.from('payments').insert({ reference, payer: user.id, kind, target: target ?? null, amount })
  const res = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('PAYSTACK_SECRET_KEY')}`, 'Content-Type': 'application/json' },
    // subaccount split: the platform share is set on each Paystack subaccount
    body: JSON.stringify({ email: user.email, amount: amount * 100, reference, callback_url: env('APP_URL'), ...(subaccount && { subaccount }) }),
  })
  const out = await res.json()
  return out.status ? reply({ url: out.data.authorization_url }) : reply({ error: out.message }, 502)
})

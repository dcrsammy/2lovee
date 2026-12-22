import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const env = (k: string) => Deno.env.get(k)!

Deno.serve(async req => {
  const raw = await req.text()
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('PAYSTACK_SECRET_KEY')), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))].map(b => b.toString(16).padStart(2, '0')).join('')
  if (sig !== req.headers.get('x-paystack-signature')) return new Response('bad signature', { status: 401 })
  const { event, data } = JSON.parse(raw)
  if (event !== 'charge.success') return new Response('ignored')
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const { error } = await db.rpc('apply_payment', { p_ref: data.reference, p_kobo: data.amount })
  return new Response(error ? 'retry' : 'ok', { status: error ? 500 : 200 })
})

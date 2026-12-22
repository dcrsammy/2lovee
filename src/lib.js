import { createClient } from '@supabase/supabase-js'
import { useEffect, useState, useCallback } from 'react'
import { demo } from './demo'
import { tell } from './ui'
const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_ANON_KEY
export const isDemo = !(url && key)
// soft launch: the live app opens dating and chat only. Set VITE_ALL=1 to open everything.
export const soft = !isDemo && !import.meta.env.VITE_ALL
export const db = isDemo ? demo : createClient(url, key)

// run a supabase call, show errors to the user
export async function run(q) {
  const { data, error } = await q
  if (error) { tell(error.message); throw error }
  return data
}
export function useLoad(fn, deps = []) {
  const [data, set] = useState(null)
  const reload = useCallback(() => fn().then(set), deps)
  useEffect(() => { reload() }, [reload])
  return [data, reload]
}
export async function upload(bucket, uid, file) {
  if (!file.type.startsWith('image/') || file.size > 5e6) { tell('Use an image under 5 MB'); throw new Error('bad file') }
  const path = `${uid}/${crypto.randomUUID()}.${file.name.split('.').pop()}`
  await run(db.storage.from(bucket).upload(path, file))
  return path
}
export async function pay(kind, target, after) {
  const { data, error } = await db.functions.invoke('pay', { body: { kind, target } })
  if (error) return tell('Payment could not start. Check the pay function is deployed.')
  if (data.demo) { await tell('Demo payment successful. No money moved.'); return after?.() }
  location.href = data.url
}
export const naira = n => '₦' + Number(n).toLocaleString('en-NG')

import { createClient } from './d1'
import { useEffect, useState, useCallback } from 'react'
import { demo } from './demo'
import { tell } from './ui'
// read before the client tidies the address bar: true when someone follows a password reset link
export const recovering = location.hash.includes('type=recovery')
// The live app talks to this site's own Worker and D1 database (src/d1.js). VITE_DEMO=1 runs it with sample data.
export const isDemo = import.meta.env.VITE_DEMO === '1'
// soft launch: the live app opens dating and chat only. Set VITE_ALL=1 to open everything.
export const soft = !isDemo && !import.meta.env.VITE_ALL
export const db = isDemo ? demo : createClient()

// run a database call, show errors to the user
export async function run(q) {
  const { data, error } = await q
  if (error) { tell(error.message); error.told = true; throw error }
  return data
}
const seen = new Map() // last result per key, shown at once while fresh data loads
export function useLoad(fn, deps = [], key) {
  const [data, set] = useState(() => seen.get(key) ?? null)
  const reload = useCallback(() => fn().then(d => { if (key) seen.set(key, d); set(d) }), deps)
  useEffect(() => { reload() }, [reload])
  return [data, reload]
}
// resize on the phone before uploading; keeps the original if the browser cannot
async function shrink(file, max) {
  try {
    const img = await createImageBitmap(file), k = Math.min(1, max / Math.max(img.width, img.height))
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82))
    return blob && blob.size < file.size ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
  } catch { return file }
}
const SHOWN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const pause = ms => new Promise(r => setTimeout(r, ms))
export async function upload(bucket, uid, file) {
  if (!file.type.startsWith('image/') || file.size > 15e6) { tell('Use an image under 15 MB'); throw new Error('bad file') }
  file = await shrink(file, bucket === 'ids' ? 1600 : 1080) // IDs stay larger so they can be read
  // a phone format the browser could not convert (often HEIC) would show as a broken picture
  if (!SHOWN.includes(file.type)) { tell('This photo format cannot be shown on 2lovee. Choose a JPG or PNG photo, or take a new one with the camera.'); throw new Error('bad file') }
  if (file.size > 5e6) { tell('That picture is too large. Try another one.'); throw new Error('bad file') }
  // read the photo first: a picture kept in the cloud (Google Photos, iCloud) can fail here, which looks like a network error
  let body
  try { body = new Blob([await file.arrayBuffer()], { type: file.type }) }
  catch { tell('We could not open that photo on your phone. If it is stored online (Google Photos or iCloud), download it to your phone first, or take a new photo.'); throw new Error('unreadable') }
  const path = `${uid}/${(crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2))}.${file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1]}`
  let r = await db.storage.from(bucket).upload(path, body)
  if (r.error?.network) { await pause(1500); r = await db.storage.from(bucket).upload(path, body) } // one retry on a dropped connection
  if (r.error?.network) { tell(`The photo did not send (${r.error.detail || 'connection lost'}). Check your connection and try again. If you opened 2lovee from a link inside another app, open it in Chrome or Safari instead.`); throw new Error('network') }
  if (r.error && !(r.error.status === 409)) { tell(r.error.message); throw r.error } // 409: the first try did arrive
  return path
}
export async function pay(kind, target, after, extra = {}) {
  const { data, error } = await db.functions.invoke('pay', { body: { kind, target, ...extra } })
  if (error) return tell(error.message === 'Payments are not set up yet' ? 'Payments are not switched on yet.' : `Payment could not start: ${error.message}`)
  if (data.demo) { await tell('Demo payment successful. No money moved.'); return after?.() }
  location.href = data.url
}
export const naira = n => '₦' + Number(n).toLocaleString('en-NG')

// distance: the server only ever tells us whole kilometres between people
export const away = km => km == null ? '' : km <= 2 ? 'Less than 2 km away' : `About ${km} km away`
export const locate = () => new Promise(done => {
  if (isDemo) return db.rpc('set_location', { p_lat: 7.62, p_lng: 5.22 }).then(() => done(true))
  if (!navigator.geolocation) return done(false)
  navigator.geolocation.getCurrentPosition(
    p => db.rpc('set_location', { p_lat: p.coords.latitude, p_lng: p.coords.longitude }).then(r => done(!r.error)),
    () => done(false), { timeout: 10000, maximumAge: 600000 })
})
// null until known, and stays null if location is not set up on the server
export function useDistances() {
  const [km, set] = useState(null)
  const reload = useCallback(async () => {
    const r = await db.rpc('distances')
    const map = r.error ? null : Object.fromEntries((r.data || []).map(x => [x.id, x.km]))
    set(map); return map
  }, [])
  useEffect(() => { reload() }, [reload])
  const turnOn = async () => {
    if (!await locate()) return tell('We could not get your location. Allow it for this site in your browser settings, then try again.')
    await reload()
  }
  const turnOff = async () => { await run(db.rpc('set_location', { p_lat: null, p_lng: null })); await reload() }
  return { km, turnOn, turnOff }
}

// the same lists the server accepts (worker/config.js)
export const TASK_CATEGORIES = ['Bookings and reservations', 'Errands and shopping', 'Deliveries and pickups', 'Events and experiences', 'Travel and airport', 'Home help', 'Personal assistant', 'Special request']
export const LOOKING_FOR = ['Something serious', 'Something casual', 'New friends', 'Not sure yet']
export const INTERESTS = ['Music', 'Afrobeats', 'Football', 'Movies', 'Food', 'Cooking', 'Travel', 'Fashion', 'Fitness', 'Dancing', 'Reading', 'Tech', 'Business', 'Art', 'Gaming', 'Faith', 'Nightlife', 'Nature']

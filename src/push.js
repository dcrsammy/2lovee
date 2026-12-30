import { db } from './lib'

// Browser push alerts for new matches and messages.
const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export function registerWorker() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
}

// 'on' | 'off' | 'denied' | 'install' (iPhone: add to Home Screen first) | 'unsupported'
export async function pushState() {
  if (ios() && !installed()) return 'install'
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

const keyBytes = k => { const s = atob(k.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)) }

// asks the browser, then saves this device; true when alerts are on
export async function turnOnPush() {
  if (!pushSupported()) return false
  if (await Notification.requestPermission() !== 'granted') return false
  const reg = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const { data: key, error } = await db.rpc('push_key')
  if (error || !key) return false
  let sub = await reg.pushManager.getSubscription()
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) })
  const r = await db.rpc('push_subscribe', { p_endpoint: sub.endpoint })
  return !r.error
}

// the words and button for each state, shared by Profile and Messages
export const pushText = {
  install: 'On iPhone, alerts work once 2lovee is on your Home Screen. In Safari tap Share, then Add to Home Screen, and open 2lovee from there.',
  denied: 'Alerts are blocked for this site. Allow notifications for 2lovee in your browser or phone settings.',
  unsupported: 'This browser cannot show alerts. Try Chrome, or Safari on an iPhone with 2lovee added to the Home Screen.',
}

export async function turnOffPush() {
  const reg = await navigator.serviceWorker?.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await db.rpc('push_unsubscribe', { p_endpoint: sub.endpoint })
  await sub.unsubscribe()
}

// asked once per device, after a match or in Messages; never on first open
const ASKED = 'push-asked'
export const pushAsked = () => { try { return !!localStorage.getItem(ASKED) } catch { return true } }
export const markPushAsked = () => { try { localStorage.setItem(ASKED, '1') } catch {} }

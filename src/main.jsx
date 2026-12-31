import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { db, useLoad, isDemo, soft, locate, recovering } from './lib'
import { switchUser, reset } from './demo'
import { Auth, Onboard, Profile, ChooseGender, NewPassword } from './account'
import { Discover, Messages } from './social'
import { Concierge } from './market'
import { Creators, goCreator } from './creators'
import Admin from './admin'
import { Icon, Loading, Empty } from './bits'
import { registerWorker } from './push'
import './style.css'

// an error the member has already been shown in a dialog needs no second report in the console
addEventListener('unhandledrejection', e => { if (e.reason?.told) e.preventDefault() })

function App() {
  const [session, setSession] = useState(), [reset, setReset] = useState(recovering)
  useEffect(() => {
    db.auth.getSession().then(r => setSession(r.data.session))
    return db.auth.onAuthStateChange((e, s) => { if (e === 'PASSWORD_RECOVERY') setReset(true); setSession(s) }).data.subscription.unsubscribe
  }, [])
  if (session === undefined) return <main><Loading /></main>
  if (session && reset) return <NewPassword done={() => setReset(false)} />
  return session ? <Home key={session.user.id} uid={session.user.id} /> : <Auth />
}

// a dot on Messages for a new match or message; remembered on this device
function useUnread(uid, looking) {
  const [fresh, set] = useState(false)
  useEffect(() => {
    const key = 'seen:' + uid
    const check = async () => {
      const [m, x] = await Promise.all([db.from('messages').select('id,sender,match_id').order('id', { ascending: false }).limit(30), db.from('matches').select('id')])
      if (m.error || x.error) return
      const now = [Math.max(0, ...(m.data || []).filter(y => y.match_id && y.sender !== uid).map(y => y.id)), Math.max(0, ...(x.data || []).map(y => y.id))]
      let seen = [0, 0]
      try { seen = JSON.parse(localStorage.getItem(key)) || seen; if (looking) localStorage.setItem(key, JSON.stringify(now)) } catch {}
      set(!looking && now.some((n, i) => n > seen[i]))
    }
    check()
    const ch = db.channel('inbox-' + uid).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, check).subscribe()
    const timer = setInterval(check, 30000) // matches are not pushed, so look again now and then
    return () => { clearInterval(timer); db.removeChannel(ch) }
  }, [uid, looking])
  return fresh
}

// what an unverified member still has to do, in order
function VerifyGate({ p, s, go, reload }) {
  const pending = s?.status === 'pending'
  useEffect(() => { if (!pending) return; const t = setInterval(() => { if (!document.hidden) reload() }, 20000); return () => clearInterval(t) }, [pending, reload])
  const steps = [['Add a clear photo of your face', !!p.photo_url], ['Take a selfie copying the pose we show you', pending], ['We check your selfie against your photos', false]]
  return <><h1>{pending ? 'Almost there' : 'Get verified to start'}</h1>
    <p>{pending ? 'We are checking your selfie now. Once it is approved you can swipe and chat. This page updates by itself.' : 'Everyone on 2lovee is checked, so you only meet real people. It takes two minutes.'}</p>
    {s?.status === 'rejected' && <p className="note">Your last selfie was not approved{s.reason ? `: ${s.reason}` : ''}. Please take a new one.</p>}
    <ol className="steps">{steps.map(([t, ok], i) => <li key={t} className={ok ? 'done' : i === steps.findIndex(x => !x[1]) ? 'now' : ''}>{t}</li>)}</ol>
    {!pending && <button className="go" onClick={go}>{p.photo_url ? 'Take my selfie' : 'Add my photo'}</button>}</>
}

// admins see a dot on Admin when selfies wait for a check
function usePending(isAdmin) {
  const [n, set] = useState(0)
  useEffect(() => {
    if (!isAdmin) return
    const look = () => { if (!document.hidden) db.from('private').select('id').eq('status', 'pending').then(r => set(r.data?.length || 0)) }
    look(); const t = setInterval(look, 60000); return () => clearInterval(t)
  }, [isAdmin])
  return n
}

function Home({ uid }) {
  const [me, reload] = useLoad(async () => {
    const [p, s] = await Promise.all([
      db.from('profiles').select().eq('id', uid).maybeSingle(),
      db.from('private').select().eq('id', uid).maybeSingle()])
    return { p: p.data, s: s.data }
  }, [uid])
  // a tapped alert opens the app at ?tab=Messages
  const [tab, setTab] = useState(() => { const t = new URLSearchParams(location.search).get('tab'); if (t) history.replaceState(null, '', location.pathname); return ['Messages', 'Creators'].includes(t) ? t : 'Discover' })
  // a Creator badge in Discover opens that creator's page
  useEffect(() => { const go = e => { goCreator.id = e.detail; setTab('Creators') }; addEventListener('open-creator', go); return () => removeEventListener('open-creator', go) }, [])
  // if location is on and already allowed, refresh it when the app opens
  useEffect(() => {
    Promise.all([db.rpc('distances'), navigator.permissions?.query({ name: 'geolocation' })])
      .then(([r, p]) => { if (p?.state === 'granted' && r.data?.some(x => x.id === uid)) locate() }).catch(() => {})
  }, [uid])
  const fresh = useUnread(uid, tab === 'Messages')
  const waiting = usePending(!!me?.p?.is_admin)
  if (!me) return <main><Loading /></main>
  if (!me.p) return <Onboard done={reload} />
  const { p, s } = me
  if (p.suspended) return <main><h1>Account suspended</h1><p>Contact support.</p></main>
  if (!p.gender) return <ChooseGender done={reload} />
  const tabs = ['Discover', 'Creators', 'Concierge', 'Messages', 'Profile', ...(p.is_admin ? ['Admin'] : [])]
  // in the soft launch Creators and Concierge are open to admins only, so they can be tried on the live site
  const closed = soft && ['Concierge', 'Creators'].includes(tab) && !p.is_admin
  const locked = !p.verified && !['Profile', 'Admin'].includes(tab) && !closed
  const Page = closed ? () => <><h1>{tab}</h1><Empty><p>Coming soon. We are finishing safety checks and payments first.</p></Empty></>
    : { Discover, Creators, Concierge, Messages, Profile, Admin }[tab]
  return <>
    <main key={tab}>
      {locked ? <VerifyGate p={p} s={s} reload={reload} go={() => setTab('Profile')} />
        : <Page me={p} priv={s} reload={reload} />}
    </main>
    <nav className="tabs">{tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => { setTab(t); reload() }}><Icon name={t} />{t}{((t === 'Messages' && fresh) || (t === 'Admin' && waiting > 0)) && <i className="dot" aria-label={t === 'Admin' ? `${waiting} to verify` : 'new'} />}</button>)}</nav>
  </>
}

function Demo() {
  return <><div className="demo"><select aria-label="Try the app as" onChange={e => e.target.value === 'reset' ? (reset(), e.target.value = 'me') : e.target.value === 'new' ? switchUser(null) : switchUser(e.target.value)}>
    <option value="me">Demo: you are a member</option><option value="ada">Demo: you are Ada, a concierge</option><option value="zainab">Demo: you are Zainab, a creator</option>
    <option value="admin">Demo: you are the admin</option><option value="new">Demo: sign up as a new person</option><option value="reset">Start the demo over</option></select></div><App /></>
}

// A Home Screen app can stay open for days, so it never picks up a new version by itself.
// When the app comes back to the front (and every 10 minutes), check whether a newer build
// is live and reload into it.
function watchForUpdates() {
  const mine = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src')
  if (!mine) return
  let last = 0
  const check = async () => {
    if (document.hidden || Date.now() - last < 60e3) return
    last = Date.now()
    try {
      const html = await (await fetch('/', { cache: 'no-store' })).text()
      const live = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
      if (live && live !== mine) location.reload()
    } catch {}
  }
  document.addEventListener('visibilitychange', check)
  setInterval(check, 10 * 60e3)
}

if (!isDemo) { registerWorker(); watchForUpdates() }
createRoot(document.getElementById('root')).render(isDemo ? <Demo /> : <App />)

import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { db, useLoad, isDemo, soft, locate, recovering } from './lib'
import { switchUser, reset } from './demo'
import { Auth, Onboard, Profile, ChooseGender, NewPassword } from './account'
import { Discover, Messages } from './social'
import { Creators, Concierge } from './market'
import Admin from './admin'
import { Icon, Loading, Empty } from './bits'
import './style.css'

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

function Home({ uid }) {
  const [me, reload] = useLoad(async () => {
    const [p, s] = await Promise.all([
      db.from('profiles').select().eq('id', uid).maybeSingle(),
      db.from('private').select().eq('id', uid).maybeSingle()])
    return { p: p.data, s: s.data }
  }, [uid])
  const [tab, setTab] = useState('Discover')
  // if location is on and already allowed, refresh it when the app opens
  useEffect(() => {
    Promise.all([db.rpc('distances'), navigator.permissions?.query({ name: 'geolocation' })])
      .then(([r, p]) => { if (p?.state === 'granted' && r.data?.some(x => x.id === uid)) locate() }).catch(() => {})
  }, [uid])
  const fresh = useUnread(uid, tab === 'Messages')
  if (!me) return <main><Loading /></main>
  if (!me.p) return <Onboard done={reload} />
  const { p, s } = me
  if (p.suspended) return <main><h1>Account suspended</h1><p>Contact support.</p></main>
  if (!p.gender) return <ChooseGender done={reload} />
  const tabs = ['Discover', 'Creators', 'Concierge', 'Messages', 'Profile', ...(p.is_admin ? ['Admin'] : [])]
  const locked = !p.verified && !['Profile', 'Admin'].includes(tab) && !(soft && ['Creators', 'Concierge'].includes(tab))
  const closed = soft && ['Creators', 'Concierge'].includes(tab)
  const Page = closed ? () => <><h1>{tab}</h1><Empty><p>Coming soon. We are finishing safety checks and payments first.</p></Empty></>
    : { Discover, Creators, Concierge, Messages, Profile, Admin }[tab]
  return <>
    <main key={tab}>
      {locked ? <><h1>Verify to continue</h1><p>Your account must be checked before you can swipe, chat or book.</p>
        <button className="go" onClick={() => setTab('Profile')}>Go to verification</button></>
        : <Page me={p} priv={s} reload={reload} />}
    </main>
    <nav className="tabs">{tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => { setTab(t); reload() }}><Icon name={t} />{t}{t === 'Messages' && fresh && <i className="dot" aria-label="new" />}</button>)}</nav>
  </>
}

function Demo() {
  return <><div className="demo"><select aria-label="Try the app as" onChange={e => e.target.value === 'reset' ? (reset(), e.target.value = 'me') : e.target.value === 'new' ? switchUser(null) : switchUser(e.target.value)}>
    <option value="me">Demo: you are a member</option><option value="ada">Demo: you are Ada, a concierge</option><option value="zainab">Demo: you are Zainab, a creator</option>
    <option value="admin">Demo: you are the admin</option><option value="new">Demo: sign up as a new person</option><option value="reset">Start the demo over</option></select></div><App /></>
}

createRoot(document.getElementById('root')).render(isDemo ? <Demo /> : <App />)

import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { db, useLoad, isDemo, soft, locate } from './lib'
import { switchUser, reset } from './demo'
import { Auth, Onboard, Profile } from './account'
import { Discover, Messages } from './social'
import { Creators, Concierge } from './market'
import Admin from './admin'
import { Icon, Loading, Empty } from './bits'
import './style.css'

function App() {
  const [session, setSession] = useState()
  useEffect(() => {
    db.auth.getSession().then(r => setSession(r.data.session))
    return db.auth.onAuthStateChange((_, s) => setSession(s)).data.subscription.unsubscribe
  }, [])
  if (session === undefined) return <main><Loading /></main>
  return session ? <Home key={session.user.id} uid={session.user.id} /> : <Auth />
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
  if (!me) return <main><Loading /></main>
  if (!me.p) return <Onboard done={reload} />
  const { p, s } = me
  if (p.suspended) return <main><h1>Account suspended</h1><p>Contact support.</p></main>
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
    <nav className="tabs">{tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => { setTab(t); reload() }}><Icon name={t} />{t}</button>)}</nav>
  </>
}

function Demo() {
  return <><div className="demo"><select aria-label="Try the app as" onChange={e => e.target.value === 'reset' ? (reset(), e.target.value = 'me') : e.target.value === 'new' ? switchUser(null) : switchUser(e.target.value)}>
    <option value="me">Demo: you are a member</option><option value="ada">Demo: you are Ada, a concierge</option><option value="zainab">Demo: you are Zainab, a creator</option>
    <option value="admin">Demo: you are the admin</option><option value="new">Demo: sign up as a new person</option><option value="reset">Start the demo over</option></select></div><App /></>
}

createRoot(document.getElementById('root')).render(isDemo ? <Demo /> : <App />)

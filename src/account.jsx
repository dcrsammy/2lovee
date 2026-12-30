import { useState, useEffect } from 'react'
import { db, run, pay, soft, useDistances, useLoad, LOOKING_FOR, INTERESTS } from './lib'
import Photos from './photos'
import Selfie from './selfie'
import Legal from './legal'
import { tell, ask, sure } from './ui'
import { Avatar } from './bits'
import { pushState, turnOnPush, turnOffPush, pushText } from './push'

const form = fn => e => { e.preventDefault(); fn(Object.fromEntries(new FormData(e.target))) }

export function Auth() {
  const [isNew, setNew] = useState(true), [legal, setLegal] = useState(null)
  const go = form(async ({ email, password }) => {
    const r = await run(isNew ? db.auth.signUp({ email, password }) : db.auth.signInWithPassword({ email, password }))
    if (isNew && !r.session) tell('Check your email to confirm your account.')
  })
  const forgot = async () => {
    const email = await ask('Your email address')
    if (!email) return
    await run(db.auth.resetPasswordForEmail(email, { redirectTo: location.origin }))
    tell('If that email has an account, we have sent a link to reset the password.')
  }
  if (legal) return <Legal name={legal} back={() => setLegal(null)} />
  return <main><div className="welcome"><strong>2lovee</strong><h1>Meet someone real, near you.</h1><p>Every member is checked before they can like or message.</p></div>
    <form onSubmit={go}>
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password (8+ characters)" minLength="8" required />
      <div className="row"><button className="go">{isNew ? 'Create account' : 'Log in'}</button></div>
    </form>
    <button onClick={() => setNew(!isNew)}>{isNew ? 'I have an account' : 'I am new here'}</button>
    {!isNew && <div className="quiet"><button onClick={forgot}>Forgot password?</button></div>}
    <div className="quiet"><button onClick={() => setLegal('Terms')}>Terms</button><button onClick={() => setLegal('Privacy')}>Privacy</button></div></main>
}

export function NewPassword({ done }) {
  const go = form(async f => {
    await run(db.auth.updateUser({ password: f.password }))
    await tell('Password changed.'); done()
  })
  return <main><h1>Set a new password</h1><form onSubmit={go}><input name="password" type="password" placeholder="New password (8+ characters)" minLength="8" autoComplete="new-password" required /><button className="go">Save password</button></form></main>
}

const Gender = () => <label>I am<select name="gender" required defaultValue=""><option value="" disabled>Choose one</option><option value="woman">A woman</option><option value="man">A man</option></select></label>

const Seek = ({ value = '' }) => <label>Show me<select name="seek" required defaultValue={value}><option value="" disabled>Choose one</option><option value="women">Women</option><option value="men">Men</option><option value="both">Both</option></select><small>Not shown on your profile. You only appear to people whose choice matches yours.</small></label>

// for people who joined before we asked
export function ChooseGender({ done }) {
  const go = form(async f => {
    await run(db.rpc('set_gender', { p_gender: f.gender }))
    await run(db.rpc('set_prefs', { p_seek: f.seek, p_min: 18, p_max: 99 }))
    done()
  })
  return <main><h1>One more thing</h1><form onSubmit={go}><Gender /><Seek /><button className="go">Continue</button></form></main>
}

export function Onboard({ done }) {
  const go = form(async f => {
    await run(db.rpc('signup', { p_name: f.name, p_dob: f.dob, p_creator: !!f.creator, p_concierge: !!f.concierge }))
    await run(db.rpc('set_gender', { p_gender: f.gender }))
    await run(db.rpc('set_prefs', { p_seek: f.seek, p_min: 18, p_max: 99 }))
    done()
  })
  return <main><h1>About you</h1><form onSubmit={go}>
    <input name="name" placeholder="Display name" maxLength="40" required />
    <label>Date of birth (18+ only)<input name="dob" type="date" required /></label>
    <Gender />
    <Seek />
    {!soft && <><label><input type="checkbox" name="creator" />I want to be a creator</label>
    <label><input type="checkbox" name="concierge" />I want to work as a concierge</label></>}
    <label><input type="checkbox" required />I am 18 or older and accept the terms and privacy policy</label>
    <button className="go">Continue</button></form></main>
}

function About({ me, reload }) {
  const [picked, setPicked] = useState(Array.isArray(me.interests) ? me.interests : [])
  const toggle = t => setPicked(l => l.includes(t) ? l.filter(x => x !== t) : l.length < 5 ? [...l, t] : (tell('Pick up to 5'), l))
  const save = form(async f => {
    await run(db.rpc('set_about', { p_looking_for: f.looking_for || null, p_interests: picked }))
    tell('Saved'); reload()
  })
  return <form onSubmit={save} className="box"><b>About you</b>
    <label>Looking for<select name="looking_for" defaultValue={me.looking_for || ''}><option value="">Prefer not to say</option>{LOOKING_FOR.map(x => <option key={x}>{x}</option>)}</select></label>
    <span className="soft">Interests (up to 5)</span>
    <div className="pick">{INTERESTS.map(t => <button type="button" key={t} aria-pressed={picked.includes(t)} onClick={() => toggle(t)}>{t}</button>)}</div>
    <button className="go">Save</button></form>
}

function Alerts() {
  const [state, setState] = useState(null), [busy, setBusy] = useState(false)
  const look = () => pushState().then(setState).catch(() => setState('unsupported'))
  useEffect(() => { look() }, [])
  if (!state) return null
  const flip = async () => {
    setBusy(true)
    try { if (state === 'on') await turnOffPush(); else if (!await turnOnPush()) tell('Alerts could not be turned on. Check that notifications are allowed for this site.') }
    catch { tell('Alerts could not be changed. Try again.') }
    finally { setBusy(false); look() }
  }
  return <div className="box"><b>Alerts on this phone {state === 'on' ? 'are on' : 'are off'}</b>
    <p className="soft">{pushText[state] || 'We tell you about new matches and messages. Alerts never show what a message says.'}</p>
    {(state === 'on' || state === 'off') && <button className={state === 'on' ? '' : 'go'} disabled={busy} onClick={flip}>{state === 'on' ? 'Turn off' : 'Turn on'}</button>}</div>
}

function Blocked() {
  const [list, reload] = useLoad(() => run(db.rpc('my_blocks')))
  if (!list?.length) return null
  const undo = async p => { if (await sure(`Unblock ${p.name}? They can see you in Discover again, and any match you had comes back.`)) { await run(db.rpc('unblock', { p_id: p.id })); reload() } }
  return <div className="box"><b>People you blocked</b>{list.map(p => <div key={p.id} className="row spread"><span className="who-line"><Avatar p={p} />{p.name}</span><button onClick={() => undo(p)}>Unblock</button></div>)}</div>
}

export function Profile({ me, priv, reload }) {
  const { km, turnOn, turnOff } = useDistances(), sharing = km?.[me.id] !== undefined
  const save = form(async f => {
    await run(db.from('profiles').update({ name: f.name, bio: f.bio, area: f.area, category: f.category, price: +f.price }).eq('id', me.id))
    tell('Saved'); reload()
  })
  const ages = form(async f => {
    await run(db.rpc('set_prefs', { p_seek: f.seek, p_min: +f.min, p_max: +f.max }))
    tell('Saved'); reload()
  })
  const erase = async () => {
    const word = await ask('This removes your profile, photos, matches and messages for good. Type DELETE to confirm.')
    if (word?.toUpperCase() !== 'DELETE') return
    const { error } = await db.rpc('delete_account')
    if (error) return tell(`We could not delete your account. Email ${import.meta.env.VITE_CONTACT || 'support'} and we will do it.`)
    for (const bucket of ['photos', 'ids', 'media']) {
      const { data } = await db.storage.from(bucket).list(me.id)
      if (data?.length) await db.storage.from(bucket).remove(data.map(f => `${me.id}/${f.name}`))
    }
    await tell('Your account is deleted.')
    db.auth.signOut({ scope: 'local' })
  }
  const feeOk = new Date(me.creator_paid_until) > new Date()
  return <><div className="cover adire" /><div className="who"><Avatar big p={me} /><h1>{me.name}</h1><span className="chip">{me.verified ? 'Verified' : 'Not verified yet'}</span></div>
    <Photos me={me} changed={reload} />
    {!me.verified && <Selfie me={me} priv={priv} reload={reload} />}
    <form onSubmit={ages} className="box"><b>Who you see</b><Seek value={priv.seek ?? (me.gender === 'woman' ? 'men' : 'women')} />
      <div className="pair"><label>From<input name="min" type="number" min="18" max="99" defaultValue={priv.age_min ?? 18} required /></label><label>To<input name="max" type="number" min="18" max="99" defaultValue={priv.age_max ?? 99} required /></label></div>
      <button className="go">Save</button></form>
    {km && <div className="box"><b>Location {sharing ? 'is on' : 'is off'}</b><p className="soft">People only see how far away you are, never where you are.</p>
      <button className={sharing ? '' : 'go'} onClick={sharing ? turnOff : turnOn}>{sharing ? 'Turn off' : 'Turn on'}</button></div>}
    <Alerts />
    <About me={me} reload={reload} />
    <form onSubmit={save} className="box"><b>Name, bio and area</b>
      <input name="name" defaultValue={me.name} required />
      <textarea name="bio" defaultValue={me.bio} placeholder="Bio" maxLength="300" />
      <input name="area" defaultValue={me.area} placeholder="Your town or area, e.g. Ikole" />
      <div hidden={soft}><input name="category" defaultValue={me.category} placeholder="Creator category, e.g. fashion" />
      <label>Creator monthly price (₦)<input name="price" type="number" min="100" defaultValue={me.price} /></label></div>
      <button className="go">Save</button></form>
    {!soft && me.is_creator && <div className="box">{feeOk ? <p>Creator listing paid until {new Date(me.creator_paid_until).toDateString()}</p>
      : <button className="go" onClick={() => pay('creator_fee', null, reload)}>Pay monthly creator fee</button>}</div>}
    {me.verified && <div className="box"><b>{me.paused ? 'Your profile is paused' : 'Take a break'}</b><p className="soft">{me.paused ? 'Nobody new sees you in Discover. Your matches can still message you.' : 'Pause to stop showing in Discover. Your matches and chats stay.'}</p>
      <button className={me.paused ? 'go' : ''} onClick={async () => { await run(db.rpc('set_paused', { p_paused: !me.paused })); reload() }}>{me.paused ? 'Show me again' : 'Pause my profile'}</button></div>}
    <Blocked />
    <button onClick={() => db.auth.signOut()}>Log out</button>
    <div className="quiet"><button className="danger" onClick={erase}>Delete my account</button></div></>
}

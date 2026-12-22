import { useState } from 'react'
import { db, run, upload, pay, soft, useDistances } from './lib'
import Legal from './legal'
import { tell, ask } from './ui'
import { Avatar } from './bits'

const form = fn => e => { e.preventDefault(); fn(Object.fromEntries(new FormData(e.target))) }

export function Auth() {
  const [isNew, setNew] = useState(true), [legal, setLegal] = useState(null)
  const go = form(async ({ email, password }) => {
    const r = await run(isNew ? db.auth.signUp({ email, password }) : db.auth.signInWithPassword({ email, password }))
    if (isNew && !r.session) tell('Check your email to confirm your account.')
  })
  if (legal) return <Legal name={legal} back={() => setLegal(null)} />
  return <main><div className="welcome"><strong>2lovee</strong><h1>Meet someone real, near you.</h1><p>Every member is checked before they can like or message.</p></div>
    <form onSubmit={go}>
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password (8+ characters)" minLength="8" required />
      <div className="row"><button className="go">{isNew ? 'Create account' : 'Log in'}</button></div>
    </form>
    <button onClick={() => setNew(!isNew)}>{isNew ? 'I have an account' : 'I am new here'}</button>
    <div className="quiet"><button onClick={() => setLegal('Terms')}>Terms</button><button onClick={() => setLegal('Privacy')}>Privacy</button></div></main>
}

export function Onboard({ done }) {
  const go = form(async f => {
    await run(db.rpc('signup', { p_name: f.name, p_dob: f.dob, p_creator: !!f.creator, p_concierge: !!f.concierge }))
    done()
  })
  return <main><h1>About you</h1><form onSubmit={go}>
    <input name="name" placeholder="Display name" maxLength="40" required />
    <label>Date of birth (18+ only)<input name="dob" type="date" required /></label>
    {!soft && <><label><input type="checkbox" name="creator" />I want to be a creator</label>
    <label><input type="checkbox" name="concierge" />I want to work as a concierge</label></>}
    <label><input type="checkbox" required />I am 18 or older and accept the terms and privacy policy</label>
    <button className="go">Continue</button></form></main>
}

export function Profile({ me, priv, reload }) {
  const { km, turnOn, turnOff } = useDistances(), sharing = km?.[me.id] !== undefined
  const save = form(async f => {
    await run(db.from('profiles').update({ name: f.name, bio: f.bio, area: f.area, category: f.category, price: +f.price }).eq('id', me.id))
    tell('Saved'); reload()
  })
  const photo = async e => {
    const path = await upload('photos', me.id, e.target.files[0])
    await run(db.from('profiles').update({ photo_url: db.storage.from('photos').getPublicUrl(path).data.publicUrl }).eq('id', me.id))
    reload()
  }
  const verify = async e => {
    e.preventDefault()
    const f = e.target.elements
    const id = await upload('ids', me.id, f.idfile.files[0]), selfie = await upload('ids', me.id, f.selfie.files[0])
    await run(db.rpc('submit_verification', { p_id: id, p_selfie: selfie, p_contact: f.contact.value }))
    reload()
  }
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
    {!me.verified && <div className="box">
      {priv.status === 'pending' ? <p>Your documents are being checked.</p> : <form onSubmit={verify}>
        <b>Verify your identity</b>{priv.status === 'rejected' && <p className="note">Rejected: {priv.reason || 'try clearer photos'}</p>}
        <label>Government ID photo<input name="idfile" type="file" accept="image/*" required /></label>
        <label>Selfie<input name="selfie" type="file" accept="image/*" capture="user" required /></label>
        <input name="contact" placeholder="Trusted contact phone number" required />
        <label><input type="checkbox" required />I agree to my ID and selfie being stored and checked, as the privacy policy describes</label>
        <button className="go">Send for review</button></form>}
    </div>}
    {km && <div className="box"><b>Location {sharing ? 'is on' : 'is off'}</b><p className="soft">People only see how far away you are, never where you are.</p>
      <button className={sharing ? '' : 'go'} onClick={sharing ? turnOff : turnOn}>{sharing ? 'Turn off' : 'Turn on'}</button></div>}
    <form onSubmit={save} className="box">
      <label>Photo<input type="file" accept="image/*" onChange={photo} /></label>
      <input name="name" defaultValue={me.name} required />
      <textarea name="bio" defaultValue={me.bio} placeholder="Bio" maxLength="300" />
      <input name="area" defaultValue={me.area} placeholder="Your town or area, e.g. Ikole" />
      <div hidden={soft}><input name="category" defaultValue={me.category} placeholder="Creator category, e.g. fashion" />
      <label>Creator monthly price (₦)<input name="price" type="number" min="100" defaultValue={me.price} /></label></div>
      <button className="go">Save</button></form>
    {!soft && me.is_creator && <div className="box">{feeOk ? <p>Creator listing paid until {new Date(me.creator_paid_until).toDateString()}</p>
      : <button className="go" onClick={() => pay('creator_fee', null, reload)}>Pay monthly creator fee</button>}</div>}
    <button onClick={() => db.auth.signOut()}>Log out</button>
    <div className="quiet"><button className="danger" onClick={erase}>Delete my account</button></div></>
}

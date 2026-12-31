import { useEffect, useState, useRef } from 'react'
import { db, run, useLoad, useDistances, away } from './lib'
import { tell, ask, sure, choose, celebrate } from './ui'
import { Loading, Empty, Avatar, Icon } from './bits'
import { pushState, turnOnPush, pushAsked, markPushAsked, pushText } from './push'

// every photo a person has, main one first
function usePhotos(p) {
  const [got, set] = useState({})
  useEffect(() => {
    if (p) db.from('photos').select('url').eq('user_id', p.id).order('id').then(r => set({ id: p.id, urls: (r.data || []).map(x => x.url) }))
  }, [p?.id])
  const rest = got.id === p?.id ? got.urls : []
  return p?.photo_url ? [p.photo_url, ...rest.filter(u => u !== p.photo_url)] : rest
}

const interestsOf = p => Array.isArray(p.interests) ? p.interests : Array.isArray(p.tags) ? p.tags : []

// one swipe card used by every section
export function Deck({ items, onSwipe, no = 'Pass', yes = 'Like', detail, empty = "You've seen everyone for now." }) {
  const [i, setI] = useState(0), [open, setOpen] = useState(false)
  const start = useRef(null), busy = useRef(false), card = useRef(null)
  const p = items[i]
  const urls = usePhotos(p), [n, setN] = useState(0)
  useEffect(() => { const url = items[i + 1]?.photo_url; if (url) new Image().src = url }, [i, items])
  useEffect(() => setN(0), [p?.id])
  if (!p) return <Empty><p>{empty}</p></Empty>
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const stamps = d => {
    const [y, n] = card.current.querySelectorAll('.stamp')
    y.style.opacity = Math.max(0, Math.min(1, d / 90)); n.style.opacity = Math.max(0, Math.min(1, -d / 90))
  }
  const reset = () => {
    start.current = null
    const el = card.current
    if (!el) return
    el.style.transition = 'transform .35s var(--ease)'; el.style.transform = ''; stamps(0)
  }
  const act = async liked => {
    if (busy.current) return
    busy.current = true
    const el = card.current, dir = liked ? 1 : -1
    stamps(dir * 90)
    const fly = el.animate([{ transform: el.style.transform || 'none' }, { transform: `translateX(${dir * 130}%) rotate(${dir * 18}deg)`, opacity: 0 }], { duration: still ? 0 : 200, easing: 'ease-in', fill: 'forwards' })
    try {
      await fly.finished
      setI(i + 1); setOpen(false); busy.current = false
      if (await onSwipe(p, liked) === false) setI(i)
    } catch { setI(i) } finally { busy.current = false }
  }
  return <><div className="deck"><div key={p.id} ref={card} className="card adire" style={urls[n] ? { backgroundImage: `url("${urls[n]}")` } : {}}
    onPointerDown={e => { start.current = e.clientX; e.currentTarget.style.transition = 'none'; e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => { if (start.current === null) return; const d = e.clientX - start.current; e.currentTarget.style.transform = `translateX(${d}px) rotate(${d / 22}deg)`; stamps(d) }}
    onPointerUp={e => { if (start.current === null) return; const d = e.clientX - start.current; start.current = null; if (Math.abs(d) > 90) act(d > 0); else { reset(); if (Math.abs(d) < 5) { if (urls.length > 1) { const box = e.currentTarget.getBoundingClientRect(); setN((n + (e.clientX - box.left < box.width / 2 ? urls.length - 1 : 1)) % urls.length) } else setOpen(!open) } } }}
    onPointerCancel={reset}>
    {urls.length > 1 && <div className="bars" aria-hidden="true">{urls.map((u, k) => <i key={u} className={k === n ? 'on' : ''} />)}</div>}
    {!p.photo_url && <div className="letter" aria-hidden="true">{p.name[0]}</div>}
    <span className="stamp yes" aria-hidden="true">{yes}</span><span className="stamp no" aria-hidden="true">{no}</span>
    <div className="shade"><b>{p.name}, {p.age}<span className="tick" title="Verified">✓</span>{p.creator_badge && <span className="badge">Creator</span>}</b><p>{detail ? detail(p) : p.area}</p>{p.looking_for && <p className="looking">{p.looking_for}</p>}{open && <p>{p.bio}</p>}{open && p.creator_badge && <button className="seepage" onPointerDown={e => e.stopPropagation()} onClick={() => dispatchEvent(new CustomEvent('open-creator', { detail: p.id }))}>See their creator page</button>}{interestsOf(p).length > 0 && <div className="chips">{interestsOf(p).map(t => <span key={t}>{t}</span>)}</div>}</div>
  </div></div>
  <div className="actions"><button aria-label={no} title={no} onClick={() => act(false)}><Icon name="Pass" /></button><button aria-label="Details" title="Details" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="Details" /></button><button className="go" aria-label={yes} title={yes} onClick={() => act(true)}><Icon name={yes} /></button></div>
  <Safety id={p.id} done={() => setI(i + 1)} /></>
}

const REASONS = ['Fake profile or not the person in the photos', 'Asking for money, airtime or gifts', 'Rude, threatening or harassing', 'Sexual messages or photos I did not want', 'Looks under 18', 'Something else']

export function Safety({ id, done, match }) {
  const unmatch = async () => {
    if (!await sure('Unmatch? The chat disappears for both of you.')) return
    await run(db.rpc('unmatch', { p_match: match })); done?.()
  }
  const report = async () => {
    const kind = await choose('What is wrong?', REASONS)
    if (!kind) return
    const more = await ask(kind === 'Something else' ? 'Tell us what happened' : 'Anything to add? (optional)')
    if (more === null && kind === 'Something else') return
    const reason = more ? `${kind}: ${more}`.slice(0, 1000) : kind
    const { data } = await db.auth.getUser()
    await run(db.from('reports').insert({ reporter: data.user.id, target: id, reason }))
    await tell(match ? 'Report sent. We will look at it. You can also unmatch or block them.' : 'Report sent. We will look at it.')
    if (!match) done?.()
  }
  const block = async () => {
    if (!await sure('Block this person?')) return
    const { data } = await db.auth.getUser()
    await run(db.from('blocks').insert({ blocker: data.user.id, blocked: id })); done?.()
  }
  return <div className="quiet">{match && <button onClick={unmatch}>Unmatch</button>}<button onClick={report}>Report</button><button className="danger" onClick={block}>Block</button></div>
}

function Invite() {
  const share = async () => {
    const url = location.origin, data = { title: '2lovee', text: 'Join me on 2lovee', url }
    try { if (navigator.share) return await navigator.share(data); await navigator.clipboard.writeText(url); tell('Link copied. Send it to a friend.') }
    catch (e) { if (e.name !== 'AbortError') tell(`Send your friend this link: ${url}`) }
  }
  return <><b className="end">That's everyone for now</b>New people join all the time, so check back soon.<br /><button className="go invite" onClick={share}>Invite a friend</button></>
}

// right after a first match is the moment alerts make sense, so ask then (once per device)
async function offerAlerts(name) {
  if (pushAsked()) return
  const state = await pushState().catch(() => 'unsupported')
  if (state !== 'off' && state !== 'install') return
  markPushAsked()
  if (state === 'install') return tell(pushText.install)
  if (await sure(`Get an alert on this phone when ${name} messages you, or when you have a new match?`)) {
    if (!await turnOnPush().catch(() => false)) tell('Alerts could not be turned on. You can try again in Profile.')
  }
}

function AlertsAsk({ show }) {
  const [state, setState] = useState(null)
  useEffect(() => { if (show && !pushAsked()) pushState().then(setState).catch(() => {}) }, [show])
  if (!show || state !== 'off') return null
  const later = () => { markPushAsked(); setState('done') }
  const on = async () => { markPushAsked(); setState(await turnOnPush().catch(() => false) ? 'on' : 'off'); }
  return <div className="ask"><span>Get an alert when someone messages you.</span><div className="row"><button onClick={later}>Not now</button><button className="go" onClick={on}>Turn on</button></div></div>
}

const DISTANCES = [['', 'Any distance'], ['5', 'Within 5 km'], ['10', 'Within 10 km'], ['25', 'Within 25 km'], ['50', 'Within 50 km'], ['100', 'Within 100 km']]

// Tinder-style filters on Discover; they save to the same settings as Profile > Who you see
function Filters({ me, priv, on, done, close }) {
  const save = async e => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.target))
    await run(db.rpc('set_prefs', { p_seek: f.seek, p_min: +f.min, p_max: +f.max, ...(on && { p_max_km: f.km ? +f.km : null }) }))
    done()
  }
  return <form className="box filters" onSubmit={save}><b>Who you see</b>
    <label>Show me<select name="seek" defaultValue={priv?.seek ?? (me.gender === 'woman' ? 'men' : 'women')}><option value="women">Women</option><option value="men">Men</option><option value="both">Both</option></select></label>
    <div className="pair"><label>Age from<input name="min" type="number" min="18" max="99" defaultValue={priv?.age_min ?? 18} required /></label><label>To<input name="max" type="number" min="18" max="99" defaultValue={priv?.age_max ?? 99} required /></label></div>
    <label>Distance<select name="km" defaultValue={priv?.max_km ?? ''} disabled={!on}>{DISTANCES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>{!on && <small>Turn on location to filter by distance.</small>}</label>
    <div className="row"><button type="button" onClick={close}>Cancel</button><button className="go">Show people</button></div></form>
}

export function Discover({ me, priv, reload }) {
  const { km, turnOn } = useDistances(), on = km?.[me.id] !== undefined
  const [filtering, setFiltering] = useState(false)
  const [list, refresh] = useLoad(() => run(db.rpc('feed')), [], 'feed:' + me.id)
  const [round, setRound] = useState(0)
  // nearest first; people with no location come last
  const near = list && (on ? [...list].sort((a, b) => (km[a.id] ?? 1e9) - (km[b.id] ?? 1e9)) : list)
  return <><div className="top"><h1>Discover</h1><span className="row tight">{on && <span className="chip">{priv?.max_km ? `Within ${priv.max_km} km` : 'Nearest first'}</span>}<button className="icon" aria-label="Filters" title="Filters" aria-expanded={filtering} onClick={() => setFiltering(!filtering)}><Icon name="Filter" /></button></span></div>
    {filtering && <Filters me={me} priv={priv} on={on} close={() => setFiltering(false)} done={async () => { setFiltering(false); await reload?.(); await refresh(); setRound(r => r + 1) }} />}
    {km && !on && <div className="ask"><span>See how far people are from you.</span><button className="go" onClick={turnOn}>Turn on location</button></div>}
    {!near ? <Loading /> : <Deck key={`${on}-${round}`} empty={<Invite />} items={near} detail={p => [p.area, away(km?.[p.id])].filter(Boolean).join(' · ')} onSwipe={async (p, liked) => {
    const match = await run(db.rpc('swipe', { p_to: p.id, p_kind: 'date', p_liked: liked }))
    if (match) { await celebrate(p.name); await offerAlerts(p.name) }
  }} />}</>
}

// last message seen in each chat, per member, kept on this device
const readKey = uid => 'read:' + uid
export const readMap = uid => { try { return JSON.parse(localStorage.getItem(readKey(uid))) || {} } catch { return {} } }
const markRead = (uid, chat, msgId) => { try { const m = readMap(uid); if ((m[chat] || 0) < msgId) { m[chat] = msgId; localStorage.setItem(readKey(uid), JSON.stringify(m)) } } catch {} }

const day = d => { const t = new Date(), y = new Date(t); y.setDate(t.getDate() - 1); return d.toDateString() === t.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short' }) }
const clock = d => d.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })
export const when = iso => { if (!iso) return ''; const d = new Date(iso), t = day(d); return t === 'Today' ? clock(d) : t }
// a time line when the day changes or after a 30 minute gap
const stampFor = (m, prev) => {
  if (!m.created_at) return null
  const d = new Date(m.created_at), p = prev?.created_at && new Date(prev.created_at)
  if (p && d.toDateString() === p.toDateString() && d - p < 30 * 60e3) return null
  return `${day(d)}, ${clock(d)}`
}

export function Chat({ me, column, id, back, person, note, view }) {
  const [list, setList] = useState([]), [text, setText] = useState('')
  const fetchAll = () => db.from('messages').select().eq(column, id).order('id').then(r => r.data && setList(r.data))
  const end = useRef(null)
  useEffect(() => {
    const load = () => db.from('messages').select().eq(column, id).order('id').then(r => setList(r.data || []))
    load()
    const ch = db.channel(`${column}-${id}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `${column}=eq.${id}` }, load).subscribe()
    return () => { db.removeChannel(ch) }
  }, [column, id])
  useEffect(() => {
    if (list.length) end.current?.scrollIntoView({ block: 'nearest' })
    const top = Math.max(0, ...list.map(m => Number(m.id) || 0))
    if (column === 'match_id' && top) markRead(me.id, id, top)
  }, [list.length])
  const post = async body => {
    const temp = { id: 'sending' + Date.now(), sender: me.id, body }
    setList(l => [...l, temp]); setText('')
    const { error } = await db.from('messages').insert({ [column]: id, sender: me.id, body })
    if (!error) return fetchAll()
    setList(l => l.filter(m => m !== temp)); setText(body)
    // the other person unmatched or blocked, or this account lost its check
    if (error.status === 403 || /security policy/.test(error.message)) { await tell('This chat has ended. You can no longer send messages here.'); back() }
    else tell(error.message === 'Failed to fetch' ? 'Message not sent. Check your connection and try again.' : error.message)
  }
  const send = e => { e.preventDefault(); if (text.trim()) post(text.trim()) }
  const starters = column === 'match_id' ? ['Hi, how is your day?', 'What do you do for fun?'] : ['I am on my way', 'Where exactly should we meet?']
  const tips = column === 'match_id' && !list.some(m => m.sender === me.id)
  return <><div className="chathead"><button onClick={back}>Back</button>{person ? <button className="peek" onClick={view}><Avatar p={person} /><span><b>{person.name}</b><small>{note ? `${note} · ` : ''}View profile</small></span></button> : <b>Task chat</b>}</div>
    <div className="thread">{tips && <div className="box safety"><b>Stay safe</b><ul><li>Never send money, airtime or card details.</li><li>Meet in a busy public place and tell a friend where you are.</li><li>Some people use dating apps to set others up. Never send private pictures.</li><li>Report anyone who pressures you.</li></ul></div>}{list.length === 0 && <div className="starters">{starters.map(t => <button key={t} onClick={() => post(t)}>{t}</button>)}</div>}
      {list.map((m, i) => { const t = stampFor(m, list[i - 1]); return <div key={m.id} className="line">{t && <p className="when">{t}</p>}<div className={'msg' + (m.sender === me.id ? ' mine' : '') + (String(m.id).startsWith('sending') ? ' sending' : '')}>{m.body}</div></div> })}<div ref={end} /></div>
    <form className="composer" onSubmit={send}><input aria-label="Message" value={text} onChange={e => setText(e.target.value)} placeholder="Message" maxLength="2000" /><button className="go">Send</button></form></>
}

function Person({ p, km, back }) {
  const [first, ...more] = usePhotos(p)
  return <><div className="chathead"><button onClick={back}>Back to chat</button></div>
    <div className="portrait adire" style={first ? { backgroundImage: `url("${first}")` } : {}} role="img" aria-label={`Photo of ${p.name}`}>{!first && <span>{p.name[0]}</span>}</div>
    <h1>{p.name}, {p.age}</h1><p className="soft">{[p.area, away(km)].filter(Boolean).join(' · ')}</p>
    {p.looking_for && <p className="looking">{p.looking_for}</p>}
    <p className="bio">{p.bio || `${p.name} has not written a bio yet.`}</p>
    {interestsOf(p).length > 0 && <div className="chips solid">{interestsOf(p).map(t => <span key={t}>{t}</span>)}</div>}
    {more.map(u => <img key={u} className="more" src={u} alt={`Another photo of ${p.name}`} loading="lazy" />)}</>
}

export function Messages({ me }) {
  const [open, setOpen] = useState(null), [viewing, setViewing] = useState(false), { km } = useDistances()
  const [list, reload] = useLoad(async () => {
    const m = await run(db.from('matches').select())
    const ids = m.map(x => x.a === me.id ? x.b : x.a)
    const [people, msgs] = m.length ? await Promise.all([run(db.from('profiles').select('id,name,photo_url,age,bio,area,looking_for,interests').in('id', ids)), run(db.from('messages').select().in('match_id', m.map(x => x.id)).order('id'))]) : [[], []]
    const rows = m.map(x => ({ id: x.id, person: people.find(p => p.id === (x.a === me.id ? x.b : x.a)), last: msgs.filter(y => y.match_id === x.id).at(-1) })).filter(x => x.person)
    // new matches first (newest on top), then chats with the latest message on top
    return [...rows.filter(x => !x.last).sort((a, b) => b.id - a.id), ...rows.filter(x => x.last).sort((a, b) => b.last.id - a.last.id)]
  }, [open], 'messages:' + me.id)
  // new matches and messages show up on the list without leaving the tab
  useEffect(() => { if (open) return; const t = setInterval(() => { if (!document.hidden) reload() }, 15000); return () => clearInterval(t) }, [open, reload])
  if (open && viewing) return <><Person p={open.person} km={km?.[open.person.id]} back={() => setViewing(false)} />
    <Safety id={open.person.id} match={open.id} done={() => { setViewing(false); setOpen(null); reload() }} /></>
  if (open) return <><Chat view={() => setViewing(true)} me={me} column="match_id" id={open.id} person={open.person} note={away(km?.[open.person.id])} back={() => setOpen(null)} />
    <Safety id={open.person.id} match={open.id} done={() => { setOpen(null); reload() }} /></>
  const read = readMap(me.id)
  const unread = x => x.last ? x.last.sender !== me.id && x.last.id > (read[x.id] || 0) : !(x.id in read)
  const openChat = x => { if (!x.last) markRead(me.id, x.id, 0.5); setOpen(x) }
  return <><h1>Messages</h1><AlertsAsk show={list?.length > 0} />{!list && <Loading />}{list?.length === 0 && <Empty><p>No matches yet. Keep swiping in Discover.</p></Empty>}
    {list?.map(x => <button key={x.id} className={'box person' + (unread(x) ? ' unread' : '')} onClick={() => openChat(x)}><Avatar p={x.person} /><span className="grow"><b>{x.person.name}{x.last && <time>{when(x.last.created_at)}</time>}</b>{km?.[x.person.id] != null && <em>{away(km[x.person.id])}</em>}<small>{x.last ? (x.last.sender === me.id ? 'You: ' : '') + x.last.body : 'New match. Say hello.'}</small></span>{unread(x) && <i className="pip" aria-label="Unread" />}</button>)}</>
}

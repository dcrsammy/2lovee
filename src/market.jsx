import { useState } from 'react'
import { db, run, useLoad, pay, naira, soft, TASK_CATEGORIES } from './lib'
import { Deck, Chat } from './social'
import { tell, ask, choose } from './ui'
import { Loading, Empty } from './bits'

const Sub = ({ items, value, set }) => <div className="seg">{items.map(t => <button key={t} aria-pressed={t === value} onClick={() => set(t)}>{t}</button>)}</div>

export const CONCIERGE_RULES = [
  'Concierge is for help with things: bookings, errands, deliveries, events, travel and similar.',
  'No paid companionship, dates, private meetups or sexual services.',
  'Meet in public places, and use Share location and Panic if anything feels wrong.',
  'Pay only through 2lovee, never cash or transfers outside the app.',
]
const REPORT_REASONS = ['Companionship, dates or sexual services', 'Scam or asking to pay outside 2lovee', 'Unsafe or illegal', 'Rude or threatening', 'Something else']
const when = at => new Date(at).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function Concierge({ me, reload }) {
  const [view, setView] = useState('My tasks'), [ask, setAsk] = useState(null)
  const mine = me.is_concierge ? 'Earnings' : 'Become a concierge'
  return <><h1>Concierge</h1>
    {soft && me.is_admin && <p className="note">Only admins can see Concierge for now. Members still see "Coming soon".</p>}
    <Sub items={['My tasks', 'Find helper', 'Post task', ...(me.is_concierge ? ['Open tasks'] : []), mine]} value={view} set={v => { setAsk(null); setView(v) }} />
    {view === 'Find helper' && <Helpers me={me} pick={p => { setAsk(p); setView('Post task') }} />}
    {view === 'Post task' && <PostTask ask={ask} done={() => setView('My tasks')} />}
    {view === 'Open tasks' && <Tasks key="open" me={me} open />}
    {view === 'My tasks' && <Tasks key="mine" me={me} />}
    {view === mine && <Mine me={me} reload={reload} />}</>
}
function Mine({ me, reload }) {
  const [s, again] = useLoad(() => run(db.rpc('concierge_stats')))
  if (!s) return <Loading />
  if (me.is_concierge) return <><div className="stats">{[['Jobs done', s.jobs], ['Earned', naira(s.net)], ['Rating', s.rating ? `${s.rating} (${s.reviews})` : 'None yet']].map(([l, n]) => <div key={l} className="box"><b>{n}</b><span className="soft">{l}</span></div>)}</div>
    <p className="soft">Earnings are after 2lovee's {s.cut}% service fee, paid to your bank through Paystack when the member pays.{me.subaccount ? '' : ' Your payout account is not set up yet; 2lovee will add it before your first job.'}</p></>
  const apply = async () => { await run(db.rpc('apply_concierge')); await tell('Thanks. We will look at it and switch on Concierge for you.'); again(); reload?.() }
  return <div className="box"><b>Earn by helping people</b>
    <p className="soft">Concierges take tasks members post, like bookings, errands and deliveries, and get paid through 2lovee. 2lovee keeps a {s.cut}% service fee from each job.</p>
    <b>Concierge rules</b><ul className="rules">{CONCIERGE_RULES.map(r => <li key={r}>{r}</li>)}</ul>
    {s.applied ? <p className="note">Your request is with 2lovee. We will switch on Concierge for you once we have checked it.</p> : <button className="go" onClick={apply}>Ask to become a concierge</button>}</div>
}
function Helpers({ me, pick }) {
  const [list] = useLoad(async () => {
    const all = await run(db.from('profiles').select().eq('is_concierge', true).eq('verified', true).limit(200))
    const r = await run(db.from('reviews').select('to_id,stars'))
    return all.filter(p => p.id !== me.id).map(p => {
      const s = r.filter(x => x.to_id === p.id)
      return { ...p, rating: s.length ? (s.reduce((a, b) => a + b.stars, 0) / s.length).toFixed(1) : null }
    })
  })
  return !list ? <Loading /> : <Deck items={list} yes="Request" detail={p => p.rating ? `${p.rating} stars` : 'New concierge'}
    onSwipe={(p, liked) => { if (liked) pick(p) }} />
}
function PostTask({ ask, done }) {
  const post = async e => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.target))
    await run(db.rpc('post_task', { p_title: f.title, p_place: f.place, p_at: new Date(f.at).toISOString(), p_budget: +f.budget, p_requested: ask?.id ?? null, p_category: f.category }))
    await tell(ask ? `Request sent to ${ask.name}.` : 'Task posted. A concierge can accept it now.')
    done()
  }
  return <form onSubmit={post}>{ask && <p className="note">Requesting {ask.name}. They can accept or decline.</p>}
    <select name="category" required defaultValue=""><option value="" disabled>What kind of help?</option>{TASK_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
    <textarea name="title" placeholder="What do you need done?" required maxLength="500" />
    <input name="place" placeholder="Public place" required />
    <input name="at" type="datetime-local" required />
    <input name="budget" type="number" min="500" placeholder="Budget in ₦" required />
    <p className="soft">You pay your budget through 2lovee once a concierge accepts. Concierge is for help with things, not companionship or meetups.</p>
    <button className="go">Post task</button></form>
}
function Tasks({ me, open }) {
  const [chat, setChat] = useState(null), [cat, setCat] = useState('')
  const [all, reload] = useLoad(async () => {
    const t = await run(db.from('tasks').select().order('id', { ascending: false }))
    return t.filter(x => open ? x.status === 'open' && x.member !== me.id : x.member === me.id || x.concierge === me.id)
  }, [open])
  const list = all && (cat ? all.filter(t => t.category === cat) : all)
  const report = async t => {
    const kind = await choose('What is wrong with this task?', REPORT_REASONS)
    if (!kind) return
    const more = await ask('Anything to add? (optional)')
    await run(db.from('reports').insert({ reporter: me.id, target: t.member === me.id ? t.concierge : t.member, task_id: t.id, reason: more ? `Task: ${kind}: ${more}`.slice(0, 1000) : `Task: ${kind}` }))
    tell('Report sent. We will look at it.')
  }
  const act = async (t, a) => { await run(db.rpc('task_action', { p_id: t.id, p_action: a })); reload() }
  const panic = t => {
    const send = async pos => {
      await run(db.from('panics').insert({ user_id: me.id, task_id: t.id, lat: pos?.coords.latitude, lng: pos?.coords.longitude }))
      tell('Alert logged for admin. If you are in danger, call 112 now.')
    }
    navigator.geolocation.getCurrentPosition(send, () => send(null), { timeout: 8000 })
  }
  const share = () => navigator.geolocation.getCurrentPosition(pos => {
    const text = `My live task location: https://maps.google.com/?q=${pos.coords.latitude},${pos.coords.longitude}`
    navigator.share ? navigator.share({ text }) : (location.href = `https://wa.me/?text=${encodeURIComponent(text)}`)
  })
  const rate = async t => {
    const stars = Number(await ask('Rate 1 to 5'))
    if (stars >= 1 && stars <= 5) { await run(db.from('reviews').insert({ task_id: t.id, from_id: me.id, to_id: t.member === me.id ? t.concierge : t.member, stars })); tell('Thanks') }
  }
  if (chat) return <Chat me={me} column="task_id" id={chat} back={() => setChat(null)} />
  return <>{open && <select value={cat} onChange={e => setCat(e.target.value)} aria-label="Category"><option value="">All kinds of help</option>{TASK_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>}
    {!list && <Loading />}{list?.length === 0 && <Empty><p>{open ? 'No open tasks right now.' : 'No tasks yet. Post one and a concierge can accept it.'}</p></Empty>}
    {list?.map(t => {
      const boss = t.member === me.id, helper = t.concierge === me.id, live = ['paid', 'started', 'done'].includes(t.status)
      const step = { open: 1, accepted: 2, paid: 3, started: 4, done: 4, confirmed: 5 }[t.status]
      return <div key={t.id} className="box"><span className="price">{naira(t.budget)}</span><b>{t.title}</b>
        <div className="soft">{t.category ? `${t.category} · ` : ''}{t.place}, {when(t.at)}</div><span className={'status ' + t.status}>{t.status === 'held' ? 'Taken down by 2lovee for review' : `Status: ${t.status}`}</span>
        {step && <ol className="steps" aria-label="Progress">{['Posted', 'Accepted', 'Paid', 'Working', 'Done'].map((s, i) => <li key={s} className={i < step ? 'on' : ''}>{s}</li>)}</ol>}
        <div className="row">
          {t.status === 'open' && !boss && <button className="go" onClick={() => act(t, 'accept')}>Accept</button>}
          {t.status === 'open' && t.requested === me.id && <button onClick={() => act(t, 'decline')}>Decline</button>}
          {boss && t.status === 'accepted' && <button className="go" onClick={() => pay('task', String(t.id), reload)}>Pay</button>}
          {helper && t.status === 'paid' && <button className="go" onClick={() => act(t, 'start')}>Start</button>}
          {helper && t.status === 'started' && <button className="go" onClick={() => act(t, 'finish')}>Mark done</button>}
          {boss && t.status === 'done' && <button className="go" onClick={() => act(t, 'confirm')}>Confirm done</button>}
          {boss && ['held', 'open', 'accepted'].includes(t.status) && <button onClick={() => act(t, 'cancel')}>Cancel</button>}
          {t.concierge && (boss || helper) && <button onClick={() => setChat(t.id)}>Chat</button>}
          {t.status === 'confirmed' && <button onClick={() => rate(t)}>Rate</button>}
          {(t.member !== me.id || t.concierge) && <button className="link" onClick={() => report(t)}>Report</button>}
          {live && <><button onClick={share}>Share location</button><button onClick={() => act(t, 'dispute')}>Complain</button><button className="danger" onClick={() => panic(t)}>Panic</button></>}
        </div></div>
    })}</>
}

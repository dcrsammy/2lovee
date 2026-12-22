import { useState } from 'react'
import { db, run, useLoad, upload, pay, naira } from './lib'
import { Deck, Chat, Safety } from './social'
import { tell, ask } from './ui'
import { Loading, Empty, Avatar } from './bits'

const Sub = ({ items, value, set }) => <div className="seg">{items.map(t => <button key={t} aria-pressed={t === value} onClick={() => set(t)}>{t}</button>)}</div>

export function Creators({ me }) {
  const [view, setView] = useState('Browse')
  return <><h1>Creators</h1>
    <Sub items={['Browse', 'Saved', ...(me.is_creator ? ['My page'] : [])]} value={view} set={setView} />
    {view === 'Browse' ? <Browse me={me} /> : view === 'Saved' ? <Saved me={me} /> : <Page me={me} creator={me} />}</>
}
function Browse({ me }) {
  const [list] = useLoad(async () => {
    const seen = await run(db.from('swipes').select('to_id').eq('kind', 'creator'))
    const all = await run(db.from('profiles').select().eq('is_creator', true).eq('verified', true).gt('creator_paid_until', new Date().toISOString()).limit(200))
    return all.filter(p => p.id !== me.id && !seen.some(s => s.to_id === p.id))
  })
  return !list ? <Loading /> : <Deck items={list} yes="Save" detail={p => `${p.category || 'Creator'}, ${naira(p.price)} a month`}
    onSwipe={async (p, liked) => { await run(db.rpc('swipe', { p_to: p.id, p_kind: 'creator', p_liked: liked })) }} />
}
function Saved({ me }) {
  const [open, setOpen] = useState(null)
  const [list] = useLoad(async () => {
    const s = await run(db.from('swipes').select('to_id').eq('kind', 'creator').eq('liked', true))
    return s.length ? run(db.from('profiles').select().in('id', s.map(x => x.to_id))) : []
  })
  if (open) return <><button onClick={() => setOpen(null)}>Back</button><Page me={me} creator={open} /></>
  return <>{list?.length === 0 && <Empty><p>Swipe right on a creator to save them.</p></Empty>}
    {list?.map(p => <button key={p.id} className="box person" onClick={() => setOpen(p)}><Avatar p={p} /><span><b>{p.name}</b><br />{naira(p.price)} a month</span></button>)}</>
}
function Page({ me, creator }) {
  const mine = me.id === creator.id
  const [data, reload] = useLoad(async () => {
    const posts = await run(db.from('posts').select().eq('creator', creator.id).order('id', { ascending: false }))
    for (const p of posts) if (p.media_path) p.url = (await db.storage.from('media').createSignedUrl(p.media_path, 3600)).data?.signedUrl
    const sub = await run(db.from('subscriptions').select().eq('creator', creator.id).eq('member', me.id).maybeSingle())
    return { posts, active: sub && new Date(sub.until) > new Date() }
  }, [creator.id])
  const publish = async e => {
    e.preventDefault()
    const f = e.target, file = f.elements.media.files[0]
    const media_path = file ? await upload('media', me.id, file) : null
    await run(db.from('posts').insert({ creator: me.id, body: f.elements.body.value, media_path }))
    f.reset(); reload()
  }
  const paid = new Date(me.creator_paid_until) > new Date()
  return <><div className="cover adire" /><div className="who"><Avatar big p={creator} /><h2>{creator.name}</h2><p className="soft">{creator.bio}</p><span className="chip">{creator.category || 'Creator'}, {naira(creator.price)} a month</span></div>
    {mine && (paid ? <form onSubmit={publish} className="box"><textarea name="body" placeholder="New post for subscribers" required /><input name="media" type="file" accept="image/*" /><button className="go">Publish</button></form>
      : <p className="note">Pay your creator fee in Profile to publish.</p>)}
    {!mine && !data?.active && <div className="box"><p>Posts are for subscribers.</p><button className="go" onClick={() => pay('subscription', creator.id, reload)}>Subscribe for {naira(creator.price)} (30 days)</button></div>}
    {data?.posts.map(p => <div key={p.id} className="box post">{p.url && <img src={p.url} alt="" />}<p>{p.body}</p></div>)}
    {!mine && <Safety id={creator.id} />}</>
}

export function Concierge({ me }) {
  const [view, setView] = useState('My tasks'), [ask, setAsk] = useState(null)
  return <><h1>Concierge</h1>
    <Sub items={['My tasks', 'Find helper', 'Post task', ...(me.is_concierge ? ['Open tasks'] : [])]} value={view} set={v => { setAsk(null); setView(v) }} />
    {view === 'Find helper' && <Helpers me={me} pick={p => { setAsk(p); setView('Post task') }} />}
    {view === 'Post task' && <PostTask ask={ask} done={() => setView('My tasks')} />}
    {view === 'Open tasks' && <Tasks key="open" me={me} open />}
    {view === 'My tasks' && <Tasks key="mine" me={me} />}</>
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
    const status = await run(db.rpc('post_task', { p_title: f.title, p_place: f.place, p_at: new Date(f.at).toISOString(), p_budget: +f.budget, p_requested: ask?.id ?? null }))
    await tell(status === 'held' ? 'Held for admin review.' : ask ? `Request sent to ${ask.name}.` : 'Task posted.')
    done()
  }
  return <form onSubmit={post}>{ask && <p className="note">Requesting {ask.name}. They can accept or decline.</p>}
    <textarea name="title" placeholder="What do you need done?" required maxLength="500" />
    <input name="place" placeholder="Public place" required />
    <input name="at" type="datetime-local" required />
    <input name="budget" type="number" min="500" placeholder="Budget in ₦" required />
    <button className="go">Post task</button></form>
}
function Tasks({ me, open }) {
  const [chat, setChat] = useState(null)
  const [list, reload] = useLoad(async () => {
    const t = await run(db.from('tasks').select().order('id', { ascending: false }))
    return t.filter(x => open ? x.status === 'open' && x.member !== me.id : x.member === me.id || x.concierge === me.id)
  }, [open])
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
  return <>{list?.length === 0 && <Empty><p>{open ? 'No open tasks right now.' : 'No tasks yet. Post one and a concierge can accept it.'}</p></Empty>}
    {list?.map(t => {
      const boss = t.member === me.id, helper = t.concierge === me.id, live = ['paid', 'started', 'done'].includes(t.status)
      const step = { open: 1, accepted: 2, paid: 3, started: 4, done: 4, confirmed: 5 }[t.status]
      return <div key={t.id} className="box"><span className="price">{naira(t.budget)}</span><b>{t.title}</b>
        <div className="soft">{t.place}, {new Date(t.at).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</div><span className={'status ' + t.status}>Status: {t.status}</span>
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
          {live && <><button onClick={share}>Share location</button><button onClick={() => act(t, 'dispute')}>Complain</button><button className="danger" onClick={() => panic(t)}>Panic</button></>}
        </div></div>
    })}</>
}

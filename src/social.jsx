import { useEffect, useState, useRef } from 'react'
import { db, run, useLoad } from './lib'
import { tell, ask, sure, celebrate } from './ui'
import { Loading, Empty, Avatar, Icon } from './bits'

// one swipe card used by every section
export function Deck({ items, onSwipe, no = 'Pass', yes = 'Like', detail, empty = "You've seen everyone for now." }) {
  const [i, setI] = useState(0), [open, setOpen] = useState(false)
  const start = useRef(null), busy = useRef(false), card = useRef(null)
  const p = items[i]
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
    const fly = el.animate([{ transform: el.style.transform || 'none' }, { transform: `translateX(${dir * 130}%) rotate(${dir * 18}deg)`, opacity: 0 }], { duration: still ? 0 : 300, easing: 'ease-in', fill: 'forwards' })
    try {
      await fly.finished
      if (await onSwipe(p, liked) !== false) { setI(i + 1); setOpen(false) } else { fly.cancel(); reset() }
    } catch { fly.cancel(); reset() } finally { busy.current = false }
  }
  return <><div className="deck"><div key={p.id} ref={card} className="card adire" style={p.photo_url ? { backgroundImage: `url("${p.photo_url}")` } : {}}
    onPointerDown={e => { start.current = e.clientX; e.currentTarget.style.transition = 'none'; e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => { if (start.current === null) return; const d = e.clientX - start.current; e.currentTarget.style.transform = `translateX(${d}px) rotate(${d / 22}deg)`; stamps(d) }}
    onPointerUp={e => { if (start.current === null) return; const d = e.clientX - start.current; start.current = null; if (Math.abs(d) > 90) act(d > 0); else { reset(); if (Math.abs(d) < 5) setOpen(!open) } }}
    onPointerCancel={reset}>
    {!p.photo_url && <div className="letter" aria-hidden="true">{p.name[0]}</div>}
    <span className="stamp yes" aria-hidden="true">{yes}</span><span className="stamp no" aria-hidden="true">{no}</span>
    <div className="shade"><b>{p.name}, {p.age}<span className="tick" title="Verified">✓</span></b><p>{detail ? detail(p) : p.area}</p>{open && <p>{p.bio}</p>}{p.tags?.length > 0 && <div className="chips">{p.tags.map(t => <span key={t}>{t}</span>)}</div>}</div>
  </div></div>
  <div className="actions"><button aria-label={no} title={no} onClick={() => act(false)}><Icon name="Pass" /></button><button aria-label="Details" title="Details" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="Details" /></button><button className="go" aria-label={yes} title={yes} onClick={() => act(true)}><Icon name={yes} /></button></div>
  <Safety id={p.id} done={() => setI(i + 1)} /></>
}

export function Safety({ id, done }) {
  const report = async () => {
    const reason = await ask('What is wrong?')
    if (!reason) return
    const { data } = await db.auth.getUser()
    await run(db.from('reports').insert({ reporter: data.user.id, target: id, reason })); tell('Report sent')
  }
  const block = async () => {
    if (!await sure('Block this person?')) return
    const { data } = await db.auth.getUser()
    await run(db.from('blocks').insert({ blocker: data.user.id, blocked: id })); done?.()
  }
  return <div className="quiet"><button onClick={report}>Report</button><button className="danger" onClick={block}>Block</button></div>
}

export function Discover({ me }) {
  const [list] = useLoad(async () => {
    const seen = await run(db.from('swipes').select('to_id').eq('kind', 'date'))
    const skip = new Set([me.id, ...seen.map(s => s.to_id)])
    const all = await run(db.from('profiles').select().eq('verified', true).limit(200))
    return all.filter(p => !skip.has(p.id))
  })
  return <><div className="top"><h1>Discover</h1><span className="chip">Ado Ekiti</span></div>{!list ? <Loading /> : <Deck items={list} onSwipe={async (p, liked) => {
    const match = await run(db.rpc('swipe', { p_to: p.id, p_kind: 'date', p_liked: liked }))
    if (match) await celebrate(p.name)
  }} />}</>
}

export function Chat({ me, column, id, back, person }) {
  const [list, setList] = useState([]), [text, setText] = useState('')
  const end = useRef(null)
  useEffect(() => {
    const load = () => db.from('messages').select().eq(column, id).order('id').then(r => setList(r.data || []))
    load()
    const ch = db.channel(`${column}-${id}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `${column}=eq.${id}` }, load).subscribe()
    return () => { db.removeChannel(ch) }
  }, [column, id])
  useEffect(() => { if (list.length) end.current?.scrollIntoView({ block: 'nearest' }) }, [list.length])
  const post = async body => { await run(db.from('messages').insert({ [column]: id, sender: me.id, body })); setText('') }
  const send = e => { e.preventDefault(); if (text.trim()) post(text.trim()) }
  const starters = column === 'match_id' ? ['Hi, how is your day?', 'What do you do for fun in Ado?'] : ['I am on my way', 'Where exactly should we meet?']
  return <><div className="chathead"><button onClick={back}>Back</button>{person ? <><Avatar p={person} /><b>{person.name}</b></> : <b>Task chat</b>}</div>
    <div className="thread">{list.length === 0 && <div className="starters">{starters.map(t => <button key={t} onClick={() => post(t)}>{t}</button>)}</div>}
      {list.map(m => <div key={m.id} className={'msg' + (m.sender === me.id ? ' mine' : '')}>{m.body}</div>)}<div ref={end} /></div>
    <form className="composer" onSubmit={send}><input aria-label="Message" value={text} onChange={e => setText(e.target.value)} placeholder="Message" maxLength="2000" /><button className="go">Send</button></form></>
}

export function Messages({ me }) {
  const [open, setOpen] = useState(null)
  const [list, reload] = useLoad(async () => {
    const m = await run(db.from('matches').select())
    const ids = m.map(x => x.a === me.id ? x.b : x.a)
    const people = ids.length ? await run(db.from('profiles').select('id,name,photo_url').in('id', ids)) : []
    const msgs = m.length ? await run(db.from('messages').select().in('match_id', m.map(x => x.id)).order('id')) : []
    return m.map(x => ({ id: x.id, person: people.find(p => p.id === (x.a === me.id ? x.b : x.a)), last: msgs.filter(y => y.match_id === x.id).at(-1) })).filter(x => x.person)
  }, [open])
  if (open) return <><Chat me={me} column="match_id" id={open.id} person={open.person} back={() => setOpen(null)} />
    <Safety id={open.person.id} done={() => { setOpen(null); reload() }} /></>
  return <><h1>Messages</h1>{!list && <Loading />}{list?.length === 0 && <Empty><p>No matches yet. Keep swiping in Discover.</p></Empty>}
    {list?.map(x => <button key={x.id} className="box person" onClick={() => setOpen(x)}><Avatar p={x.person} /><span className="grow"><b>{x.person.name}</b><small>{x.last ? x.last.body : 'New match. Say hello.'}</small></span></button>)}</>
}

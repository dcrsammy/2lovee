import { useState } from 'react'
import { db, run, useLoad, naira } from './lib'
import { ask, sure } from './ui'
import { removePhoto } from './photos'

const signed = async path => path ? (await db.storage.from('ids').createSignedUrl(path, 600)).data?.signedUrl : null

export default function Admin() {
  const [d, reload] = useLoad(async () => {
    const [queue, people, photos, reports, held, panics, paid, docs] = await Promise.all([
      run(db.from('private').select().eq('status', 'pending')),
      run(db.from('profiles').select()),
      run(db.from('photos').select().order('id', { ascending: false }).limit(200)),
      run(db.from('reports').select().eq('status', 'open')),
      run(db.from('tasks').select().eq('status', 'held')),
      run(db.from('panics').select().order('id', { ascending: false }).limit(20)),
      run(db.from('payments').select().eq('status', 'paid').order('created_at', { ascending: false }).limit(50)),
      run(db.from('private').select()),
    ])
    const verified = new Set(people.filter(p => p.verified && !p.is_concierge).map(p => p.id))
    return { queue: await Promise.all(queue.map(async q => ({ ...q, selfie: await signed(q.selfie_path) }))), people, photos, reports, held, panics, paid, docs: docs.filter(x => x.id_path),
      helpers: docs.filter(x => x.wants_concierge && verified.has(x.id)) }
  })
  const [seeing, setSeeing] = useState(null)
  if (!d) return <p>Loading…</p>
  const person = id => d.people.find(p => p.id === id), name = id => person(id)?.name || 'Unknown'
  const shots = id => d.photos.filter(x => x.user_id === id)
  const decide = async (q, ok) => {
    const reason = ok ? null : await ask('Why not? They will see this.')
    if (!ok && reason === null) return
    const files = [q.selfie_path, q.id_path].filter(Boolean)
    if (files.length) await db.storage.from('ids').remove(files)
    await run(db.rpc('admin_verify', { p_user: q.id, p_ok: ok, p_reason: reason })); reload()
  }
  const act = async (w, id) => { await run(db.rpc('admin_act', { p_what: w, p_id: String(id) })); reload() }
  const drop = async id => { if (await sure('Remove this photo for good?')) { await removePhoto(id); setSeeing(null); reload() } }
  const open = async r => {
    if (seeing?.id === r.id) return setSeeing(null)
    if (r.task_id) {
      const task = await run(db.from('tasks').select().eq('id', r.task_id).maybeSingle())
      return setSeeing({ id: r.id, task })
    }
    if (r.post_id) {
      const post = await run(db.rpc('admin_post', { p_id: r.post_id }))
      const url = post?.media_path ? (await db.storage.from('media').createSignedUrl(post.media_path, 600)).data?.signedUrl : null
      return setSeeing({ id: r.id, post: post && { ...post, url } })
    }
    setSeeing({ id: r.id, chat: await run(db.rpc('admin_chat', { p_report: r.id })) })
  }
  const postAct = async (w, r) => { await run(db.rpc('admin_act', { p_what: w, p_id: String(r.post_id) })); setSeeing(null); reload() }
  const clearIds = async () => {
    if (!await sure('Delete every government ID photo still stored? This cannot be undone.')) return
    const files = d.docs.map(x => x.id_path)
    const { error } = await db.storage.from('ids').remove(files)
    if (error) return
    await run(db.rpc('admin_clear_ids')); reload()
  }
  const gallery = list => <div className="grid">{list.map(x => <figure key={x.id}><img src={x.url} alt={`Photo of ${name(x.user_id)}`} loading="lazy" /><figcaption><span>{name(x.user_id)}</span><button className="danger" onClick={() => drop(x.id)}>Remove</button></figcaption></figure>)}</div>
  const off = d.people.filter(p => p.suspended)
  return <><h1>Admin</h1>
    <div className="stats">{[['People', d.people.length], ['To verify', d.queue.length], ['Open reports', d.reports.length], ['Paid in', naira(d.paid.reduce((s, p) => s + p.amount, 0))]].map(([label, n]) => <div key={label} className="box"><b>{n}</b><span className="soft">{label}</span></div>)}</div>
    {d.panics.length > 0 && <><h2>Panic alerts</h2>{d.panics.map(a => <div key={a.id} className="box note">{name(a.user_id)}, task {a.task_id}, {new Date(a.created_at).toLocaleString()} {a.lat && <a href={`https://maps.google.com/?q=${a.lat},${a.lng}`} target="_blank">Map</a>}</div>)}</>}
    <h2>Verification ({d.queue.length})</h2>{d.queue.map(q => <div key={q.id} className="box"><b>{name(q.id)}</b>, {person(q.id)?.gender || 'gender not set'}, born {q.dob}{q.wants_creator && ', creator'}{q.wants_concierge && ', concierge'}
      <p className="soft">{q.pose ? `Asked to: ${q.pose}` : 'Sent with the old ID form'}. Check it is the same person as the photos, doing the pose, and looks 18 or older.</p>
      {q.selfie && <img className="proof" src={q.selfie} alt="Selfie to check" />}
      {gallery(shots(q.id))}
      <div className="row"><button className="go" onClick={() => decide(q, true)}>Approve</button><button className="danger" onClick={() => decide(q, false)}>Reject</button></div></div>)}
    <h2>Reports ({d.reports.length})</h2>{d.reports.map(r => <div key={r.id} className="box">{name(r.reporter)} about {r.target ? name(r.target) : 'a deleted account'}: {r.reason}{r.task_id && ` (task ${r.task_id})`}
      <div className="row">{(r.target || r.post_id || r.task_id) && <button onClick={() => open(r)}>{seeing?.id === r.id ? 'Hide' : r.post_id ? 'View post' : r.task_id ? 'View task' : 'View'}</button>}{r.target && <button className="danger" onClick={() => act('suspend', r.target)}>Suspend</button>}<button onClick={() => act('close', r.id)}>Close</button></div>
      {seeing?.id === r.id && 'post' in seeing && (seeing.post ? <div className="box cpost">
        <p className="soft">{seeing.post.free ? 'Free post' : 'Subscribers only'}{seeing.post.removed ? ', taken down' : ''}, {new Date(seeing.post.created_at).toLocaleString()}</p>
        {seeing.post.body && <p>{seeing.post.body}</p>}{seeing.post.url && <img src={seeing.post.url} alt="Reported post" />}
        <div className="row">{seeing.post.removed ? <button onClick={() => postAct('restore_post', r)}>Put back</button> : <button className="danger" onClick={() => postAct('remove_post', r)}>Take post down</button>}</div>
      </div> : <p className="soft">The creator already deleted this post.</p>)}
      {seeing?.id === r.id && 'task' in seeing && (seeing.task ? <div className="box">
        <p><b>{seeing.task.title}</b><br />{seeing.task.category || 'No category'} · {seeing.task.place} · {naira(seeing.task.budget)} · {seeing.task.status}</p>
        <p className="soft">Posted by {name(seeing.task.member)}{seeing.task.concierge ? `, taken by ${name(seeing.task.concierge)}` : ''}</p>
        <div className="row">{['open', 'accepted'].includes(seeing.task.status) && <button className="danger" onClick={async () => { await act('hold_task', seeing.task.id); setSeeing(null) }}>Take task down</button>}</div>
      </div> : <p className="soft">This task no longer exists.</p>)}
      {seeing?.id === r.id && !('post' in seeing) && !('task' in seeing) && person(r.target) && <><p><b>{name(r.target)}, {person(r.target).age}</b><br />{person(r.target).bio || 'No bio.'}</p>{gallery(shots(r.target))}
        <h2>Their chat</h2>{seeing.chat.length === 0 ? <p className="soft">No messages between them.</p> : seeing.chat.map((m, i) => <p key={i}><b>{name(m.sender)}:</b> {m.body}</p>)}</>}</div>)}
    {d.helpers.length > 0 && <><h2>Concierge requests ({d.helpers.length})</h2>{d.helpers.map(h => <div key={h.id} className="box"><b>{name(h.id)}</b> wants to become a concierge.
      <div className="row"><button className="go" onClick={() => act('concierge', h.id)}>Approve</button><button onClick={() => act('no_concierge', h.id)}>Decline</button></div></div>)}</>}
    <h2>Suspended ({off.length})</h2>{off.map(p => <div key={p.id} className="box">{p.name}<div className="row"><button onClick={() => act('unsuspend', p.id)}>Lift suspension</button></div></div>)}
    <h2>Latest photos</h2>{gallery(d.photos.slice(0, 12))}
    {d.docs.length > 0 && <><h2>Old ID uploads</h2><div className="box">{d.docs.length} still stored.<div className="row"><button className="danger" onClick={clearIds}>Delete them all</button></div></div></>}
    {d.held.length > 0 && <><h2>Held tasks</h2>{d.held.map(t => <div key={t.id} className="box">{t.title}, {t.place}{t.category ? ` (${t.category})` : ''}<button onClick={() => act('release', t.id)}>Put back</button></div>)}</>}
    {d.people.some(p => (p.is_creator || p.is_concierge) && !p.subaccount) && <><h2>Missing payout account</h2>{d.people.filter(p => (p.is_creator || p.is_concierge) && !p.subaccount).map(p => <div key={p.id} className="box">{p.name}
      <button onClick={async () => { const c = await ask('Paystack subaccount code (starts ACCT_)'); if (c?.startsWith('ACCT_')) act(c, p.id) }}>Add</button></div>)}</>}
    {d.paid.length > 0 && <><h2>Payments</h2>{d.paid.map(p => <div key={p.reference} className="box">{name(p.payer)}, {p.kind}, {naira(p.amount)}</div>)}</>}</>
}

import { db, run, useLoad, naira } from './lib'
import { ask } from './ui'

export default function Admin() {
  const [d, reload] = useLoad(async () => ({
    queue: await run(db.from('private').select().eq('status', 'pending')),
    people: await run(db.from('profiles').select('id,name,is_creator,is_concierge,subaccount')),
    reports: await run(db.from('reports').select().eq('status', 'open')),
    held: await run(db.from('tasks').select().eq('status', 'held')),
    panics: await run(db.from('panics').select().order('id', { ascending: false }).limit(20)),
    paid: await run(db.from('payments').select().eq('status', 'paid').order('created_at', { ascending: false }).limit(50)),
  }))
  if (!d) return <p>Loading…</p>
  const name = id => d.people.find(p => p.id === id)?.name || 'Unknown'
  const view = async path => window.open((await run(db.storage.from('ids').createSignedUrl(path, 120))).signedUrl)
  const decide = async (id, ok) => { await run(db.rpc('admin_verify', { p_user: id, p_ok: ok, p_reason: ok ? null : await ask('Reason') })); reload() }
  const act = async (w, id) => { await run(db.rpc('admin_act', { p_what: w, p_id: String(id) })); reload() }
  return <><h1>Admin</h1>
    <div className="stats">{[['People', d.people.length], ['To verify', d.queue.length], ['Open reports', d.reports.length], ['Paid in', naira(d.paid.reduce((s, p) => s + p.amount, 0))]].map(([label, n]) => <div key={label} className="box"><b>{n}</b><span className="soft">{label}</span></div>)}</div>
    <h2>Panic alerts</h2>{d.panics.map(a => <div key={a.id} className="box note">{name(a.user_id)}, task {a.task_id}, {new Date(a.created_at).toLocaleString()} {a.lat && <a href={`https://maps.google.com/?q=${a.lat},${a.lng}`} target="_blank">Map</a>}</div>)}
    <h2>Verification ({d.queue.length})</h2>{d.queue.map(q => <div key={q.id} className="box">{name(q.id)}, born {q.dob}{q.wants_creator && ', creator'}{q.wants_concierge && ', concierge'}
      <div className="row"><button onClick={() => view(q.id_path)}>ID</button><button onClick={() => view(q.selfie_path)}>Selfie</button><button className="go" onClick={() => decide(q.id, true)}>Approve</button><button className="danger" onClick={() => decide(q.id, false)}>Reject</button></div></div>)}
    <h2>Reports and disputes ({d.reports.length})</h2>{d.reports.map(r => <div key={r.id} className="box">{name(r.reporter)} about {r.target ? name(r.target) : 'a deleted account'}: {r.reason}{r.task_id && ` (task ${r.task_id})`}
      <div className="row">{r.target && <button className="danger" onClick={() => act('suspend', r.target)}>Suspend</button>}<button onClick={() => act('close', r.id)}>Close</button></div></div>)}
    <h2>Held tasks ({d.held.length})</h2>{d.held.map(t => <div key={t.id} className="box">{t.title}, {t.place}<button onClick={() => act('release', t.id)}>Release</button></div>)}
    <h2>Missing payout account</h2>{d.people.filter(p => (p.is_creator || p.is_concierge) && !p.subaccount).map(p => <div key={p.id} className="box">{p.name}
      <button onClick={async () => { const c = await ask('Paystack subaccount code (starts ACCT_)'); if (c?.startsWith('ACCT_')) act(c, p.id) }}>Add</button></div>)}
    <h2>Payments</h2>{d.paid.map(p => <div key={p.reference} className="box">{name(p.payer)}, {p.kind}, {naira(p.amount)}</div>)}</>
}

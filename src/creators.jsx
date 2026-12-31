import { useEffect, useState } from 'react'
import { db, run, useLoad, upload, pay, naira, soft } from './lib'
import { tell, ask, sure, choose } from './ui'
import { Loading, Empty, Avatar } from './bits'

// Creators: an OnlyFans-style subscription section with one hard rule: no explicit content.
export const RULES = [
  'No porn: no full nudity or sexual acts in posts or paid messages.',
  'Everyone in your posts must be 18 or older and have agreed to be shown.',
  'Only post photos you took or have the right to use.',
  'No scams, and never ask subscribers to pay you outside 2lovee.',
  'No hate, threats or harassment.',
]
const REPORT_REASONS = ['Porn or full nudity', 'Someone in it looks under 18', 'Stolen photos or someone else\'s pictures', 'Scam, or asking for money outside 2lovee', 'Hate, threats or harassment', 'Something else']

const Seg = ({ items, value, set }) => <div className="seg">{items.map(t => <button key={t} aria-pressed={t === value} onClick={() => set(t)}>{t}</button>)}</div>
const ago = iso => { const s = (Date.now() - new Date(iso)) / 1000; return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' }) }
const fee = me => me.is_admin || new Date(me.creator_paid_until) > new Date()

// set when another tab asks to open a creator's page (the Creator badge in Discover)
export const goCreator = { id: null }

export function Creators({ me, reload }) {
  const [view, setView] = useState('Explore'), [open, setOpen] = useState(() => { const id = goCreator.id; goCreator.id = null; return id }), [chat, setChat] = useState(null)
  const mineTab = me.is_creator ? 'My page' : 'Become a creator'
  if (chat) return <CreatorChat me={me} {...chat} back={() => setChat(null)} />
  if (open) return <CreatorPage me={me} id={open} back={() => setOpen(null)} message={() => setChat({ creator: open, member: me.id })} />
  return <><h1>Creators</h1>
    {soft && me.is_admin && <p className="note">Only admins can see Creators for now. Members still see "Coming soon".</p>}
    <Seg items={['Explore', 'Subscriptions', 'Chats', mineTab]} value={view} set={setView} />
    {view === 'Explore' && <Explore openPage={setOpen} />}
    {view === 'Subscriptions' && <Subscriptions openPage={setOpen} />}
    {view === 'Chats' && <Chats open={setChat} />}
    {view === 'My page' && <MyPage me={me} reload={reload} />}
    {view === 'Become a creator' && <Become reload={reload} done={() => setView('My page')} />}</>
}

function Card({ c, onClick }) {
  return <button className="ccard" onClick={onClick}>
    <span className="cbanner adire" style={c.cover_url ? { backgroundImage: `url("${c.cover_url}")` } : {}} />
    <span className="cbody"><Avatar p={c} /><span className="grow"><b>{c.name}</b><small>{c.category || 'Creator'} · {c.posts} posts · {c.subscribers} subscribers</small></span><em>{naira(c.price)}/mo</em></span>
  </button>
}

function Explore({ openPage }) {
  const [list] = useLoad(() => run(db.rpc('creators_list')))
  if (!list) return <Loading />
  if (!list.length) return <Empty><p>No creators yet. Be the first: tap "Become a creator".</p></Empty>
  return <div className="clist">{list.map(c => <Card key={c.id} c={c} onClick={() => openPage(c.id)} />)}</div>
}

function Subscriptions({ openPage }) {
  const [list] = useLoad(() => run(db.rpc('my_subscriptions')))
  if (!list) return <Loading />
  if (!list.length) return <Empty><p>You have no subscriptions yet. Find creators in Explore.</p></Empty>
  return <>{list.map(s => <button key={s.id} className="box person" onClick={() => openPage(s.id)}><Avatar p={s} /><span className="grow"><b>{s.name}</b><small>{s.active ? `Active until ${new Date(s.until).toDateString()}` : `Ended ${new Date(s.until).toDateString()}`}</small></span><em>{naira(s.price)}/mo</em></button>)}</>
}

function Chats({ open }) {
  const [list] = useLoad(() => run(db.rpc('dm_inbox')))
  if (!list) return <Loading />
  if (!list.length) return <Empty><p>Chats with creators you subscribe to, and with your own subscribers, show here.</p></Empty>
  return <>{list.map(t => <button key={t.creator + t.member} className="box person" onClick={() => open({ creator: t.creator, member: t.member })}><Avatar p={t.other} />
    <span className="grow"><b>{t.other?.name || 'Deleted account'}</b><small>{t.role === 'creator' ? 'Your subscriber · ' : ''}{t.last}</small></span>{t.unread > 0 && <i className="dot" aria-label="new" />}</button>)}</>
}

// a subscriber's private chat with a creator; the creator can put a price on a message
export function CreatorChat({ me, creator, member, back }) {
  const [d, reload] = useLoad(async () => { const r = await run(db.rpc('dm_thread', { p_creator: creator, p_member: member })); return { ...r, messages: await withMedia(r.messages) } }, [creator, member])
  const [busy, setBusy] = useState(false)
  if (!d) return <><button onClick={back}>Back</button><Loading /></>
  const send = async e => {
    e.preventDefault(); const f = e.target, file = f.elements.media?.files[0], body = f.elements.body.value.trim()
    const price = f.elements.price?.value ? Math.round(+f.elements.price.value) : null
    if (!body && !file) return
    if (price != null && !(price >= 100 && price <= 500000)) return tell('Prices are between ₦100 and ₦500,000.')
    setBusy(true)
    try {
      const path = file ? await upload('media', me.id, file) : null
      const { error } = await db.rpc('dm_send', { p_creator: creator, p_member: member, p_body: body, p_path: path, p_price: price })
      if (error) return tell(error.message)
      f.reset(); reload()
    } finally { setBusy(false) }
  }
  const isCreator = d.role === 'creator'
  return <><div className="chathead"><button onClick={back}>Back</button><Avatar p={d.other} /><b>{d.other?.name}</b></div>
    <div className="thread">{d.messages.length === 0 && <p className="soft">{isCreator ? 'Say hello to your subscriber. You can put a price on a message or photo.' : 'Say hello. Be kind, and never pay anyone outside 2lovee.'}</p>}
      {d.messages.map(m => <div key={m.id} className={m.mine ? 'msg mine' : 'msg'}>
        {m.locked ? <div className="locked small"><span>🔒</span><b>{m.has_media ? 'Paid photo' : 'Paid message'}</b><button className="go" onClick={() => pay('dm', m.id, reload)}>Unlock for {naira(m.price)}</button></div>
          : <>{m.body && <p>{m.body}</p>}{m.url && <img src={m.url} alt="" loading="lazy" />}</>}
        {m.price != null && !m.locked && <small className="soft">{m.mine ? (m.paid ? `Bought for ${naira(m.price)}` : `${naira(m.price)}, not bought yet`) : `Unlocked for ${naira(m.price)}`}</small>}
      </div>)}</div>
    {isCreator || d.subscribed ? <form className="composer stack" onSubmit={send}>
      <textarea name="body" placeholder="Message" maxLength="2000" rows="2" />
      {isCreator && <div className="row tight"><input name="media" type="file" accept="image/*" /><input name="price" type="number" min="100" max="500000" placeholder="Price ₦ (optional)" /></div>}
      <button className="go" disabled={busy}>{busy ? 'Sending' : 'Send'}</button></form>
      : <p className="note">Your subscription has ended. Subscribe again to keep chatting.</p>}</>
}

function Become({ reload, done }) {
  const [ok, setOk] = useState(false)
  const go = async () => { await run(db.rpc('become_creator')); await tell('You are a creator. Set your price and post from My page.'); await reload?.(); done?.() }
  return <div className="box"><b>Earn from subscribers</b>
    <p className="soft">Post photos and updates. Subscribers pay you monthly to see them, and can send tips. You can also sell single posts and paid messages. 2lovee keeps a share of each payment, and listing your page has a monthly fee.</p>
    <b>Creator rules</b><ul className="rules">{RULES.map(r => <li key={r}>{r}</li>)}</ul>
    <p className="soft">Posts that break these rules are taken down, and the account can be suspended.</p>
    <label><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />I agree to the creator rules</label>
    <button className="go" disabled={!ok} onClick={go}>Become a creator</button></div>
}

// signed links for the pictures this person may see
async function withMedia(posts) {
  const paths = posts.filter(p => p.media_path).map(p => p.media_path)
  if (!paths.length) return posts
  const { data } = await db.storage.from('media').createSignedUrls(paths, 3600)
  const url = Object.fromEntries((data || []).map(x => [x.path, x.signedUrl]))
  return posts.map(p => ({ ...p, url: p.media_path ? url[p.media_path] : null }))
}

export function CreatorPage({ me, id, back, composer, message }) {
  const [tab, setTab] = useState('Posts')
  const [d, reload] = useLoad(async () => { const r = await run(db.rpc('creator_page', { p_creator: id })); return { ...r, posts: await withMedia(r.posts) } }, [id])
  useEffect(() => { composer?.(reload) }, [reload])
  if (!d) return <>{back && <button onClick={back}>Back</button>}<Loading /></>
  const c = d.creator
  const subscribe = () => pay('subscription', c.id, reload)
  const tip = async () => {
    const n = await ask(`Tip ${c.name} (₦100 to ₦500,000)`)
    if (n == null) return
    const amount = Math.round(+String(n).replace(/[^0-9.]/g, ''))
    if (!(amount >= 100 && amount <= 500000)) return tell('Tips are between ₦100 and ₦500,000.')
    pay('tip', c.id, reload, { amount })
  }
  const report = async p => {
    const kind = await choose('What is wrong with this post?', REPORT_REASONS)
    if (!kind) return
    const more = await ask('Anything to add? (optional)')
    await run(db.from('reports').insert({ reporter: me.id, target: c.id, post_id: p.id, reason: more ? `Post: ${kind}: ${more}`.slice(0, 1000) : `Post: ${kind}` }))
    tell('Report sent. We will look at it.')
  }
  const remove = async p => { if (await sure('Delete this post for good?')) { await run(db.from('posts').delete().eq('id', p.id)); if (p.media_path) await db.storage.from('media').remove([p.media_path]); reload() } }
  const unlock = p => pay('unlock', p.id, reload)
  const shown = tab === 'Media' ? d.posts.filter(p => p.has_media) : d.posts
  return <>{back && <div className="chathead"><button onClick={back}>Back</button></div>}
    <div className="ccover adire" style={c.cover_url ? { backgroundImage: `url("${c.cover_url}")` } : {}} />
    <div className="chead"><Avatar big p={c} /><div><h2>{c.name}{c.verified && <span className="tick" title="Verified">✓</span>}</h2><p className="soft">{c.category || 'Creator'}{c.area ? ` · ${c.area}` : ''}</p></div></div>
    {c.bio && <p className="bio">{c.bio}</p>}
    <div className="cstats"><span><b>{d.counts.posts}</b> posts</span><span><b>{d.counts.media}</b> photos</span><span><b>{d.subscribers}</b> subscribers</span></div>
    {!d.mine && !d.listed && !d.subscribed && <p className="note">{c.name} is not taking new subscribers right now.</p>}
    {!d.mine && (d.listed || d.subscribed) && (d.subscribed
      ? <div className="row"><span className="chip">Subscribed until {new Date(d.until).toDateString()}</span>{message && <button onClick={message}>Message</button>}<button onClick={tip}>Send a tip</button></div>
      : <div className="row"><button className="go" onClick={subscribe}>Subscribe · {naira(c.price)} a month</button><button onClick={tip}>Tip</button></div>)}
    {d.mine && !d.listed && <p className="note">Your page is hidden from Explore until your monthly creator fee is paid.</p>}
    <Seg items={['Posts', 'Media']} value={tab} set={setTab} />
    {shown.length === 0 && <Empty><p>{d.mine ? 'Your posts will show here.' : 'No posts yet.'}</p></Empty>}
    {tab === 'Media' ? <div className="cgrid">{shown.map(p => p.locked ? <div key={p.id} className="locked tile" onClick={subscribe}>🔒</div> : <img key={p.id} src={p.url} alt="" loading="lazy" />)}</div>
      : shown.map(p => <article key={p.id} className="box cpost">
        <header><Avatar p={c} /><b>{c.name}</b><small>{ago(p.created_at)}{p.free ? ' · Free' : ''}{p.price && (d.mine || p.bought) ? ` · ${d.mine ? '' : 'Bought, '}${naira(p.price)} to unlock` : ''}{p.removed ? ' · Taken down by 2lovee' : ''}</small>
          {d.mine ? <button className="link danger" onClick={() => remove(p)}>Delete</button> : <button className="link" onClick={() => report(p)}>Report</button>}</header>
        {p.locked ? <div className="locked" onClick={() => (p.price ? unlock(p) : subscribe())}><span>🔒</span><b>{p.has_media ? 'Photo for subscribers' : 'Post for subscribers'}</b>
          {p.price ? <><button className="go" onClick={e => { e.stopPropagation(); unlock(p) }}>Unlock this post for {naira(p.price)}</button><small>or subscribe for {naira(c.price)} a month to see everything</small></> : <small>Subscribe for {naira(c.price)} a month to see it</small>}</div>
          : <>{p.body && <p>{p.body}</p>}{p.url && <img src={p.url} alt="" loading="lazy" />}</>}
      </article>)}</>
}

function MyPage({ me, reload }) {
  const [view, setView] = useState('Page'), [refreshPage, setRefresh] = useState(null)
  const [stats, reloadStats] = useLoad(() => run(db.rpc('creator_stats')))
  const save = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target))
    await run(db.from('profiles').update({ category: f.category, price: +f.price, bio: f.bio }).eq('id', me.id)); tell('Saved'); reload?.()
  }
  const cover = async e => {
    const file = e.target.files[0]; e.target.value = ''
    if (!file) return
    const path = await upload('photos', me.id, file)
    await run(db.rpc('set_cover', { p_path: path })); reload?.(); refreshPage?.()
  }
  const publish = async e => {
    e.preventDefault(); const f = e.target, file = f.elements.media.files[0]
    if (!f.elements.body.value.trim() && !file) return tell('Write something or add a photo.')
    const price = f.elements.price.value ? Math.round(+f.elements.price.value) : null
    if (price != null && f.elements.free.checked) return tell('A free post has no price. Untick Free or clear the price.')
    if (price != null && !(price >= 100 && price <= 500000)) return tell('Prices are between ₦100 and ₦500,000.')
    const media_path = file ? await upload('media', me.id, file) : null
    await run(db.from('posts').insert({ creator: me.id, body: f.elements.body.value.trim() || ' ', media_path, free: f.elements.free.checked, price }))
    f.reset(); refreshPage?.(); reloadStats()
  }
  return <><Seg items={['Page', 'Dashboard', 'Settings']} value={view} set={setView} />
    {view === 'Dashboard' && (!stats ? <Loading /> : <>
      <div className="stats">{[['Subscribers', stats.active], ['This month', naira(stats.month.net)], ['All time', naira(stats.all.net)], ['Tips', naira(stats.all.tips)], ['Unlocks', naira(stats.all.sold)]].map(([l, n]) => <div key={l} className="box"><b>{n}</b><span className="soft">{l}</span></div>)}</div>
      <p className="soft">Amounts are after 2lovee's {stats.cut}% share. Payouts go to your bank through Paystack.</p>
      <div className="box"><b>Listing fee</b><p className="soft">{stats.fee_exempt ? 'Admins do not pay the listing fee.' : new Date(stats.fee_until) > new Date() ? `Paid until ${new Date(stats.fee_until).toDateString()}.` : `Your page is hidden until you pay ${naira(stats.fee)} for 30 days.`}</p>
        {!stats.fee_exempt && <button className="go" onClick={() => pay('creator_fee', null, () => { reload?.(); reloadStats() })}>Pay {naira(stats.fee)} for 30 days</button>}</div>
      {stats.recent.length > 0 && <div className="box"><b>Recent subscribers</b>{stats.recent.map((r, i) => <p key={i} className="soft">{r.name}, until {new Date(r.until).toDateString()}</p>)}</div>}</>)}
    {view === 'Settings' && <form className="box" onSubmit={save}><b>Your creator page</b>
      <label className="add">Change cover photo<input type="file" accept="image/*" onChange={cover} /></label>
      <input name="category" defaultValue={me.category} placeholder="What you post about, e.g. fashion, fitness, music" maxLength="40" />
      <label>Monthly price (₦)<input name="price" type="number" min="100" max="500000" defaultValue={me.price} required /></label>
      <textarea name="bio" defaultValue={me.bio} placeholder="About your page" maxLength="300" />
      <button className="go">Save</button></form>}
    {view === 'Page' && <>
      {fee(me) ? <form className="box" onSubmit={publish}><b>New post</b>
        <textarea name="body" placeholder="Write something for your subscribers" maxLength="2000" />
        <input name="media" type="file" accept="image/*" />
        <label><input type="checkbox" name="free" />Free for everyone (shows on your page without a subscription)</label>
        <input name="price" type="number" min="100" max="500000" placeholder="Unlock price ₦ for non-subscribers (optional)" />
        <p className="soft">No porn. Posts that break the creator rules are taken down.</p>
        <button className="go">Post</button></form>
        : <p className="note">Pay your listing fee in Dashboard to post and show up in Explore.</p>}
      <CreatorPage me={me} id={me.id} composer={r => setRefresh(() => r)} /></>}</>
}

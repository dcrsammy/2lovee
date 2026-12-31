// A stand-in backend that lives in the browser, so the whole app can be tried without a server.
const day = 864e5, iso = n => new Date(Date.now() + n * day).toISOString()
const person = (id, name, age, extra = {}) => ({ id, name, age, tags: [], bio: 'Sample profile.', area: 'Ado Ekiti', verified: true, gender: ['me', 'femi', 'admin'].includes(id) ? 'man' : 'woman', price: 1500, category: '', ...extra })
const seed = () => ({
  profiles: [person('me', 'You', 25), person('teni', 'Teni', 24, { area: 'Adebayo', bio: 'Jollof and Afrobeats.', tags: ['Afrobeats', 'Food', 'Dancing'] }), person('femi', 'Femi', 27, { area: 'Basiri', bio: 'Photographer.', tags: ['Photography', 'Football'] }), person('ife', 'Ife', 23, { area: 'Iworoko Road', bio: 'Final year student.', tags: ['Books', 'Fashion'] }),
    person('zainab', 'Zainab', 26, { is_creator: true, category: 'Fashion', bio: 'Ankara styling and thrift finds.', price: 2000, creator_paid_until: iso(20), subaccount: 'ACCT_demo' }),
    person('ada', 'Ada', 28, { is_concierge: true, bio: 'Errands and shopping.', subaccount: 'ACCT_demo' }), person('funke', 'Funke', 25, { is_concierge: true, bio: 'Weekends and events.', subaccount: 'ACCT_demo' }),
    person('admin', 'Admin', 30, { is_admin: true })],
  private: [{ id: 'me', status: 'approved' }, { id: 'ada', status: 'approved' }, { id: 'zainab', status: 'approved' }, { id: 'admin', status: 'approved' }],
  swipes: [{ from_id: 'teni', to_id: 'me', kind: 'date', liked: true }], matches: [], blocks: [], messages: [], subscriptions: [], reviews: [], reports: [], panics: [], payments: [],
  photos: [],
  posts: [{ id: 1, creator: 'zainab', body: 'New ankara looks this week.', created_at: iso(-1) }, { id: 0, creator: 'zainab', body: 'How I tie a gele in five minutes.', free: true, created_at: iso(-3) }], tips: [], unlocks: [], dms: [],
  tasks: [{ id: 2, member: 'femi', title: 'Buy foodstuff at Bisi market', place: 'Bisi market', at: iso(1), budget: 3000, category: 'Errands and shopping', status: 'open' }],
})
const KEY = '2lovee-demo-v6'
let T; try { T = JSON.parse(localStorage.getItem(KEY)) } catch {}
T ||= seed()
let uid = 'me', listeners = [], channels = [], files = {}, n = Date.now()
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(T)) } catch {} }
const find = (t, f) => T[t].find(f)
const me = () => find('profiles', p => p.id === uid)
const blocked = o => T.blocks.some(b => (b.blocker === uid && b.blocked === o) || (b.blocked === uid && b.blocker === o))
const visible = {
  profiles: p => p.id === uid || me()?.is_admin || (p.verified && !p.suspended && !blocked(p.id)),
  private: r => r.id === uid || me()?.is_admin,
  swipes: r => r.from_id === uid,
  matches: r => (r.a === uid || r.b === uid) && !r.ended_at,
  tasks: t => [t.member, t.concierge, t.requested].includes(uid) || me()?.is_admin || (t.status === 'open' && !t.requested && me()?.is_concierge && !blocked(t.member)),
  posts: p => p.creator === uid || me()?.is_admin || (!p.removed && p.free) || T.subscriptions.some(s => s.member === uid && s.creator === p.creator && new Date(s.until) > new Date()),
}
function from(table) {
  let filters = [], patch, one, sort, del
  const q = {
    select: () => q, limit: () => q,
    eq: (k, v) => (filters.push(r => r[k] === v), q),
    in: (k, v) => (filters.push(r => v.includes(r[k])), q),
    gt: (k, v) => (filters.push(r => r[k] > v), q),
    order: (k, o) => (sort = [k, o?.ascending === false ? -1 : 1], q),
    maybeSingle: () => (one = true, q),
    update: v => (patch = v, q),
    delete: () => (del = true, q),
    insert: v => {
      T[table].push({ id: ++n, created_at: iso(0), ...(table === 'reports' && { status: 'open' }), ...v }); save()
      if (table === 'messages') channels.forEach(c => c.fn())
      return Promise.resolve({ data: null, error: null })
    },
    then: (ok, bad) => {
      let rows = T[table].filter(r => (!visible[table] || visible[table](r)) && filters.every(f => f(r)))
      if (patch) { rows.forEach(r => Object.assign(r, patch)); save() }
      if (del) { T[table] = T[table].filter(r => !rows.includes(r) || (table === 'posts' && r.creator !== uid)); save() }
      if (sort) rows = [...rows].sort((a, b) => (a[sort[0]] > b[sort[0]] ? 1 : -1) * sort[1])
      const copy = JSON.parse(JSON.stringify(rows))
      return Promise.resolve({ data: one ? copy[0] ?? null : copy, error: null }).then(ok, bad)
    },
  }
  return q
}
const fail = m => { throw new Error(m) }
const rpc = {
  set_gender: a => { me().gender = a.p_gender },
  set_prefs: a => { Object.assign(find('private', r => r.id === uid), { seek: a.p_seek, age_min: a.p_min, age_max: a.p_max }) },
  feed: () => { const s = find('private', r => r.id === uid) || {}; return T.profiles.filter(p => p.id !== uid && p.verified && !p.suspended && !p.paused && (s.seek === 'both' || p.gender === (s.seek ? { men: 'man', women: 'woman' }[s.seek] : me().gender === 'man' ? 'woman' : 'man')) && p.age >= (s.age_min ?? 18) && p.age <= (s.age_max ?? 99) && !blocked(p.id) && !T.swipes.some(w => w.from_id === uid && w.to_id === p.id && w.kind === 'date')) },
  add_photo: a => { T.photos.push({ id: ++n, user_id: uid, path: a.p_path, url: a.p_url }); me().photo_url ||= a.p_url },
  main_photo: a => { me().photo_url = find('photos', x => x.id === a.p_id).url },
  remove_photo: a => { const ph = find('photos', x => x.id === a.p_id), who = find('profiles', p => p.id === ph.user_id); T.photos = T.photos.filter(x => x !== ph); if (who.photo_url === ph.url) who.photo_url = T.photos.find(x => x.user_id === who.id)?.url ?? null; return ph.path },
  unmatch: a => { find('matches', m => m.id === a.p_match).ended_at = iso(0) },
  set_about: a => { Object.assign(me(), { looking_for: a.p_looking_for || null, interests: (a.p_interests || []).slice(0, 5) }) },
  set_paused: a => { me().paused = !!a.p_paused },
  my_blocks: () => T.blocks.filter(b => b.blocker === uid).map(b => find('profiles', p => p.id === b.blocked)).filter(Boolean).map(p => ({ id: p.id, name: p.name, photo_url: p.photo_url })),
  unblock: a => { T.blocks = T.blocks.filter(b => !(b.blocker === uid && b.blocked === a.p_id)) },
  start_selfie: () => 'Touch your chin with one finger',
  submit_selfie: a => { Object.assign(find('private', r => r.id === uid), { selfie_path: a.p_path, pose: 'Touch your chin with one finger', status: 'pending' }) },
  admin_clear_ids: () => T.private.forEach(r => { r.id_path = null }),
  admin_chat: a => { const r = find('reports', x => x.id === a.p_report), m = find('matches', x => [x.a, x.b].includes(r.reporter) && [x.a, x.b].includes(r.target)); return T.messages.filter(x => m && x.match_id === m.id) },
  delete_account: () => { T.profiles = T.profiles.filter(p => p.id !== uid); T.private = T.private.filter(p => p.id !== uid); T.matches = T.matches.filter(m => m.a !== uid && m.b !== uid); T.messages = T.messages.filter(m => m.sender !== uid) },
  set_location: a => { T.located = a.p_lat !== null },
  distances: () => T.located ? Object.entries({ [uid]: 0, teni: 3, femi: 6, ife: 1, zainab: 38, ada: 4, funke: 112 }).map(([id, km]) => ({ id, km })) : [],
  signup: a => {
    const age = Math.floor((Date.now() - new Date(a.p_dob)) / (365.25 * day))
    if (!(age >= 18)) fail('You must be 18 or older')
    T.profiles.push(person(uid, a.p_name, age, { verified: false, bio: '', gender: null }))
    T.private.push({ id: uid, dob: a.p_dob, status: 'none', wants_creator: a.p_creator, wants_concierge: a.p_concierge })
  },
  submit_verification: a => Object.assign(find('private', r => r.id === uid), { id_path: a.p_id, selfie_path: a.p_selfie, contact_phone: a.p_contact, status: 'pending' }),
  swipe: a => {
    T.swipes = T.swipes.filter(s => !(s.from_id === uid && s.to_id === a.p_to && s.kind === a.p_kind))
    T.swipes.push({ from_id: uid, to_id: a.p_to, kind: a.p_kind, liked: a.p_liked })
    if (a.p_kind === 'date' && a.p_liked && T.swipes.some(s => s.from_id === a.p_to && s.to_id === uid && s.kind === 'date' && s.liked)) { T.matches.push({ id: ++n, a: uid, b: a.p_to }); return true }
    return false
  },
  post_task: a => {
    if (new Date(a.p_at) < new Date()) fail('Pick a time in the future')
    if (!a.p_category) fail('Pick a category')
    T.tasks.push({ id: ++n, member: uid, requested: a.p_requested, title: a.p_title, place: a.p_place, at: a.p_at, budget: a.p_budget, category: a.p_category, status: 'open' })
    return 'open'
  },
  task_action: ({ p_id, p_action: act }) => {
    const t = find('tasks', x => x.id === p_id), boss = t.member === uid, helper = t.concierge === uid
    if (act === 'accept' && t.status === 'open' && !boss && me().is_concierge) Object.assign(t, { concierge: uid, status: 'accepted' })
    else if (act === 'decline' && t.requested === uid) t.requested = null
    else if (act === 'start' && helper && t.status === 'paid') t.status = 'started'
    else if (act === 'finish' && helper && t.status === 'started') t.status = 'done'
    else if (act === 'confirm' && boss && t.status === 'done') t.status = 'confirmed'
    else if (act === 'cancel' && boss && ['held', 'open', 'accepted'].includes(t.status)) t.status = 'cancelled'
    else if (act === 'dispute' && (boss || helper)) { t.status = 'disputed'; T.reports.push({ id: ++n, reporter: uid, target: boss ? t.concierge : t.member, task_id: t.id, reason: 'Task dispute', status: 'open' }) }
    else fail('You cannot do that now')
  },
  become_creator: () => { me().is_creator = true },
  set_cover: a => { me().cover_url = files[a.p_path] || null },
  creators_list: () => T.profiles.filter(p => p.is_creator && p.verified && !p.suspended && p.id !== uid && !blocked(p.id)).map(p => ({ ...p, subscribers: subsOf(p.id).length, posts: T.posts.filter(x => x.creator === p.id && !x.removed).length })),
  creator_page: ({ p_creator: id }) => {
    const c = find('profiles', p => p.id === id); if (!c?.is_creator) fail('Not available')
    const mine = id === uid, sub = T.subscriptions.find(s => s.member === uid && s.creator === id), subscribed = !!sub && new Date(sub.until) > new Date()
    const posts = T.posts.filter(p => p.creator === id && (mine || me().is_admin || !p.removed)).sort((a, b) => b.id - a.id).map(p => { const bought = T.unlocks.some(u => u.member === uid && u.post_id === p.id), locked = !mine && !subscribed && !p.free && !bought; return { id: p.id, created_at: p.created_at, free: !!p.free, removed: !!p.removed, price: p.price ?? null, bought, locked, has_media: !!p.media_path, body: locked ? null : p.body, media_path: locked ? null : p.media_path } })
    return { creator: c, mine, subscribed, until: sub?.until || null, subscribers: subsOf(id).length, listed: true, posts, counts: { posts: posts.length, media: posts.filter(p => p.has_media).length } }
  },
  my_subscriptions: () => T.subscriptions.filter(s => s.member === uid).map(s => ({ ...find('profiles', p => p.id === s.creator), until: s.until, active: new Date(s.until) > new Date() })),
  creator_stats: () => {
    const got = T.payments.filter(p => p.kind === 'subscription' && p.target === uid).reduce((a, p) => a + p.amount, 0), tips = T.tips.filter(t => t.creator === uid).reduce((a, t) => a + t.amount, 0), net = x => Math.round(x * 0.8)
    return { cut: 20, active: subsOf(uid).length, recent: T.subscriptions.filter(s => s.creator === uid).map(s => ({ name: find('profiles', p => p.id === s.member)?.name, until: s.until })), fee_until: me().creator_paid_until || null, fee_exempt: !!me().is_admin, fee: 2000, month: { gross: got + tips, net: net(got + tips), tips, sold: 0 }, all: { gross: got + tips, net: net(got + tips), tips, sold: 0 } }
  },
  dm_send: a => { if (!a.p_body && !a.p_path) fail('Write something or add a photo'); T.dms.push({ id: ++n, creator: a.p_creator, member: a.p_member, sender: uid, body: a.p_body || '', media_path: a.p_path, price: uid === a.p_creator ? a.p_price ?? null : null, paid: false, created_at: iso(0) }) },
  dm_thread: ({ p_creator: c, p_member: m }) => {
    const other = uid === c ? m : c, sub = T.subscriptions.find(s => s.member === m && s.creator === c)
    return { other: find('profiles', p => p.id === other), role: uid === c ? 'creator' : 'member', subscribed: !!sub && new Date(sub.until) > new Date(),
      messages: T.dms.filter(d => d.creator === c && d.member === m).map(d => { const locked = d.price != null && !d.paid && d.sender !== uid; return { id: d.id, mine: d.sender === uid, price: d.price, paid: d.paid, locked, has_media: !!d.media_path, body: locked ? null : d.body, media_path: locked ? null : d.media_path, created_at: d.created_at } }) }
  },
  dm_inbox: () => [...new Set(T.dms.filter(d => d.creator === uid || d.member === uid).map(d => d.creator + '|' + d.member))].map(k => { const [c, m] = k.split('|'), last = T.dms.filter(d => d.creator === c && d.member === m).at(-1); return { creator: c, member: m, role: c === uid ? 'creator' : 'member', other: find('profiles', p => p.id === (c === uid ? m : c)), unread: 0, last: last.price && !last.paid && last.sender !== uid ? 'Paid message' : last.body || 'Photo' } }),
  apply_concierge: () => { find('private', r => r.id === uid).wants_concierge = true },
  concierge_stats: () => ({ cut: 20, jobs: T.tasks.filter(t => t.concierge === uid && t.status === 'confirmed').length, gross: 0, net: 0, reviews: 0, rating: null, applied: !!find('private', r => r.id === uid)?.wants_concierge }),
  admin_post: a => find('posts', p => String(p.id) === String(a.p_id)) || null,
  admin_verify: ({ p_user, p_ok, p_reason }) => {
    const s = find('private', r => r.id === p_user)
    Object.assign(s, { status: p_ok ? 'approved' : 'rejected', reason: p_reason })
    Object.assign(find('profiles', p => p.id === p_user), { verified: p_ok, is_creator: p_ok && s.wants_creator, is_concierge: p_ok && s.wants_concierge })
  },
  admin_act: ({ p_what, p_id }) => {
    if (p_what === 'suspend') find('profiles', p => p.id === p_id).suspended = true
    else if (p_what === 'unsuspend') find('profiles', p => p.id === p_id).suspended = false
    else if (p_what === 'release') find('tasks', t => String(t.id) === p_id).status = 'open'
    else if (p_what === 'hold_task') find('tasks', t => String(t.id) === p_id).status = 'held'
    else if (p_what === 'concierge' || p_what === 'no_concierge') { find('profiles', p => p.id === p_id).is_concierge = p_what === 'concierge'; find('private', r => r.id === p_id).wants_concierge = false }
    else if (p_what === 'close') find('reports', r => String(r.id) === p_id).status = 'closed'
    else if (p_what === 'remove_post' || p_what === 'restore_post') find('posts', p => String(p.id) === p_id).removed = p_what === 'remove_post'
    else find('profiles', p => p.id === p_id).subaccount = p_what
  },
}
const subsOf = id => T.subscriptions.filter(s => s.creator === id && new Date(s.until) > new Date())
function payNow({ kind, target, amount: tip }) {
  let amount = 2000
  if (kind === 'unlock') { T.unlocks.push({ member: uid, post_id: +target }); return }
  if (kind === 'dm') { find('dms', d => d.id === +target).paid = true; return }
  if (kind === 'tip') { T.tips.push({ reference: String(++n), payer: uid, creator: target, amount: tip, status: 'paid', created_at: iso(0) }); return }
  if (kind === 'task') { const t = find('tasks', x => String(x.id) === target); t.status = 'paid'; amount = t.budget }
  if (kind === 'subscription') { amount = find('profiles', p => p.id === target).price; T.subscriptions = T.subscriptions.filter(s => !(s.member === uid && s.creator === target)); T.subscriptions.push({ member: uid, creator: target, until: iso(30) }) }
  if (kind === 'creator_fee') me().creator_paid_until = iso(30)
  T.payments.push({ reference: String(++n), payer: uid, kind, target, amount, status: 'paid', created_at: iso(0) })
}
const emit = () => listeners.forEach(f => f(null, uid ? { user: { id: uid } } : null))
export const switchUser = id => { uid = id; emit() }
export const reset = () => { try { localStorage.removeItem(KEY) } catch {} T = seed(); switchUser('me') }
export const demo = {
  from,
  rpc: async (name, args) => { try { const data = rpc[name](args); save(); return { data, error: null } } catch (error) { return { data: null, error } } },
  auth: {
    getSession: async () => ({ data: { session: uid ? { user: { id: uid } } : null } }),
    getUser: async () => ({ data: { user: { id: uid } } }),
    onAuthStateChange: f => { listeners.push(f); return { data: { subscription: { unsubscribe: () => { listeners = listeners.filter(x => x !== f) } } } } },
    signUp: async () => { switchUser('new' + ++n); return { data: { session: true } } },
    signInWithPassword: async () => { switchUser('me'); return { data: { session: true } } },
    resetPasswordForEmail: async () => ({ data: {} }),
    updateUser: async () => ({ data: {} }),
    signOut: async () => { switchUser(null); return {} },
  },
  storage: { from: () => ({
    upload: async (path, file) => { files[path] = URL.createObjectURL(file); return { data: {} } },
    getPublicUrl: path => ({ data: { publicUrl: files[path] } }),
    list: async () => ({ data: [] }),
    remove: async () => ({}),
    createSignedUrl: async path => ({ data: { signedUrl: files[path] || path } }),
  }) },
  functions: { invoke: async (_, { body }) => { payNow(body); save(); return { data: { demo: true } } } },
  channel: () => { const c = { on: (_a, _b, fn) => (c.fn = fn, c), subscribe: () => (channels.push(c), c) }; return c },
  removeChannel: c => { channels = channels.filter(x => x !== c) },
}

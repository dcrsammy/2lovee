// A stand-in backend that lives in the browser, so the whole app can be tried without a server.
import { portrait as face, art } from './portrait'
const look = (bg, ring, skin, top, style, hair = '#17100d') => face({ bg, ring, skin, top, style, hair })
const faces = {
  me: look('#3b4a7a', '#f2ac0c', '#8a5636', '#eef0fa', 'short'), teni: look('#c2503a', '#ffd9a0', '#8d5524', '#1f2a6b', 'braids'), femi: look('#1f5c52', '#f2ac0c', '#6f4228', '#e8e2d0', 'short'),
  ife: look('#27338f', '#f2ac0c', '#a0673f', '#e8553e', 'bun'), zainab: look('#7a2e5c', '#ffc857', '#7d4a2b', '#f2ac0c', 'wrap'), ada: look('#b97a12', '#fff1c9', '#5f3822', '#27338f', 'afro'),
  funke: look('#14665f', '#c8f0e4', '#94603b', '#f4f1ff', 'braids'), admin: look('#333a55', '#9aa4ff', '#7a4a2e', '#20243f', 'short'),
}
const day = 864e5, iso = n => new Date(Date.now() + n * day).toISOString()
const person = (id, name, age, extra = {}) => ({ id, name, age, photo_url: faces[id], tags: [], bio: 'Sample profile.', area: 'Ado Ekiti', verified: true, price: 1500, category: '', ...extra })
const seed = () => ({
  profiles: [person('me', 'You', 25), person('teni', 'Teni', 24, { area: 'Adebayo', bio: 'Jollof and Afrobeats.', tags: ['Afrobeats', 'Food', 'Dancing'] }), person('femi', 'Femi', 27, { area: 'Basiri', bio: 'Photographer.', tags: ['Photography', 'Football'] }), person('ife', 'Ife', 23, { area: 'Iworoko Road', bio: 'Final year student.', tags: ['Books', 'Fashion'] }),
    person('zainab', 'Zainab', 26, { is_creator: true, category: 'Fashion', bio: 'Ankara styling and thrift finds.', price: 2000, creator_paid_until: iso(20), subaccount: 'ACCT_demo' }),
    person('ada', 'Ada', 28, { is_concierge: true, bio: 'Errands and shopping.', subaccount: 'ACCT_demo' }), person('funke', 'Funke', 25, { is_concierge: true, bio: 'Weekends and events.', subaccount: 'ACCT_demo' }),
    person('admin', 'Admin', 30, { is_admin: true })],
  private: [{ id: 'me', status: 'approved' }, { id: 'ada', status: 'approved' }, { id: 'zainab', status: 'approved' }, { id: 'admin', status: 'approved' }],
  swipes: [{ from_id: 'teni', to_id: 'me', kind: 'date', liked: true }], matches: [], blocks: [], messages: [], subscriptions: [], reviews: [], reports: [], panics: [], payments: [],
  posts: [{ id: 1, creator: 'zainab', body: 'New ankara looks this week.', media_path: art('#27338f', '#f2ac0c', '#eef0fa') }, { id: 0, creator: 'zainab', body: 'How I tie a gele in five minutes.', media_path: art('#7a2e5c', '#ffc857', '#e8553e') }],
  tasks: [{ id: 2, member: 'femi', title: 'Buy foodstuff at Bisi market', place: 'Bisi market', at: iso(1), budget: 3000, status: 'open' }],
})
const KEY = 'ado-demo-v2'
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
  matches: r => r.a === uid || r.b === uid,
  tasks: t => [t.member, t.concierge, t.requested].includes(uid) || me()?.is_admin || (t.status === 'open' && !t.requested && me()?.is_concierge && !blocked(t.member)),
  posts: p => p.creator === uid || me()?.is_admin || T.subscriptions.some(s => s.member === uid && s.creator === p.creator && new Date(s.until) > new Date()),
}
function from(table) {
  let filters = [], patch, one, sort
  const q = {
    select: () => q, limit: () => q,
    eq: (k, v) => (filters.push(r => r[k] === v), q),
    in: (k, v) => (filters.push(r => v.includes(r[k])), q),
    gt: (k, v) => (filters.push(r => r[k] > v), q),
    order: (k, o) => (sort = [k, o?.ascending === false ? -1 : 1], q),
    maybeSingle: () => (one = true, q),
    update: v => (patch = v, q),
    insert: v => {
      T[table].push({ id: ++n, created_at: iso(0), ...(table === 'reports' && { status: 'open' }), ...v }); save()
      if (table === 'messages') channels.forEach(c => c.fn())
      return Promise.resolve({ data: null, error: null })
    },
    then: (ok, bad) => {
      let rows = T[table].filter(r => (!visible[table] || visible[table](r)) && filters.every(f => f(r)))
      if (patch) { rows.forEach(r => Object.assign(r, patch)); save() }
      if (sort) rows = [...rows].sort((a, b) => (a[sort[0]] > b[sort[0]] ? 1 : -1) * sort[1])
      const copy = JSON.parse(JSON.stringify(rows))
      return Promise.resolve({ data: one ? copy[0] ?? null : copy, error: null }).then(ok, bad)
    },
  }
  return q
}
const fail = m => { throw new Error(m) }
const rpc = {
  signup: a => {
    const age = Math.floor((Date.now() - new Date(a.p_dob)) / (365.25 * day))
    if (!(age >= 18)) fail('You must be 18 or older')
    T.profiles.push(person(uid, a.p_name, age, { verified: false, bio: '' }))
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
    const status = /\b(sex|escort|massage|drugs?|guns?|weapon|bedroom|hotel room)\b/i.test(a.p_title + ' ' + a.p_place) ? 'held' : 'open'
    T.tasks.push({ id: ++n, member: uid, requested: a.p_requested, title: a.p_title, place: a.p_place, at: a.p_at, budget: a.p_budget, status })
    return status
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
  admin_verify: ({ p_user, p_ok, p_reason }) => {
    const s = find('private', r => r.id === p_user)
    Object.assign(s, { status: p_ok ? 'approved' : 'rejected', reason: p_reason })
    Object.assign(find('profiles', p => p.id === p_user), { verified: p_ok, is_creator: p_ok && s.wants_creator, is_concierge: p_ok && s.wants_concierge })
  },
  admin_act: ({ p_what, p_id }) => {
    if (p_what === 'suspend') find('profiles', p => p.id === p_id).suspended = true
    else if (p_what === 'release') find('tasks', t => String(t.id) === p_id).status = 'open'
    else if (p_what === 'close') find('reports', r => String(r.id) === p_id).status = 'closed'
    else find('profiles', p => p.id === p_id).subaccount = p_what
  },
}
function payNow({ kind, target }) {
  let amount = 2000
  if (kind === 'task') { const t = find('tasks', x => String(x.id) === target); t.status = 'paid'; amount = t.budget }
  if (kind === 'subscription') { amount = find('profiles', p => p.id === target).price; T.subscriptions.push({ member: uid, creator: target, until: iso(30) }) }
  if (kind === 'creator_fee') me().creator_paid_until = iso(30)
  T.payments.push({ reference: String(++n), payer: uid, kind, amount, status: 'paid', created_at: iso(0) })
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
    signOut: async () => { switchUser(null); return {} },
  },
  storage: { from: () => ({
    upload: async (path, file) => { files[path] = URL.createObjectURL(file); return { data: {} } },
    getPublicUrl: path => ({ data: { publicUrl: files[path] } }),
    createSignedUrl: async path => ({ data: { signedUrl: files[path] || path } }),
  }) },
  functions: { invoke: async (_, { body }) => { payNow(body); save(); return { data: { demo: true } } } },
  channel: () => { const c = { on: (_a, _b, fn) => (c.fn = fn, c), subscribe: () => (channels.push(c), c) }; return c },
  removeChannel: c => { channels = channels.filter(x => x !== c) },
}

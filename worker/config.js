// Who may read and change what in 2lovee's database. These rules replace the Supabase row
// level security policies, and the rpc functions replace the SQL functions (same names and
// arguments, so the app's calls are unchanged).
import { createEngine, DbError } from './engine.js';
import { schema, migrations } from './schema.js';
import { alert, later, vapid, okEndpoint } from './push.js';

const fail = (m) => { throw new DbError(m, 'P0001'); };
const now = () => new Date().toISOString();
const daysFrom = (iso, days) => new Date(Math.max(Date.now(), iso ? Date.parse(iso) : 0) + days * 864e5).toISOString();

// SQL pieces used by the rules. Each `?` is the signed-in member's id.
const ME_OK = 'EXISTS (SELECT 1 FROM profiles me WHERE me.id = ? AND me.verified = 1 AND me.suspended = 0)';
const BLOCKED = (col) => `EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker = ? AND bk.blocked = ${col}) OR (bk.blocked = ? AND bk.blocker = ${col}))`;
const IN_MATCH = `SELECT m.id FROM matches m WHERE m.ended_at IS NULL AND ? IN (m.a, m.b) AND NOT EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker = ? AND bk.blocked = (CASE WHEN m.a = ? THEN m.b ELSE m.a END)) OR (bk.blocked = ? AND bk.blocker = (CASE WHEN m.a = ? THEN m.b ELSE m.a END)))`;
const IN_TASK = 'SELECT t.id FROM tasks t WHERE ? IN (t.member, t.concierge) AND t.concierge IS NOT NULL';
const u5 = (u) => [u, u, u, u, u];

async function meOk(ctx) {
  if (!ctx.user) return false;
  return !!(await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND verified = 1 AND suspended = 0').bind(ctx.user.id).first());
}
async function blockedWith(ctx, other) {
  const u = ctx.user.id;
  return !!(await ctx.db.prepare('SELECT 1 FROM blocks WHERE (blocker = ? AND blocked = ?) OR (blocked = ? AND blocker = ?)').bind(u, other, u, other).first());
}
async function inThread(ctx, mid, tid) {
  const u = ctx.user.id;
  if (mid != null) return !!(await ctx.db.prepare(`SELECT 1 WHERE ? IN (${IN_MATCH})`).bind(mid, ...u5(u)).first());
  if (tid != null) return !!(await ctx.db.prepare(`SELECT 1 WHERE ? IN (${IN_TASK})`).bind(tid, u).first());
  return false;
}
// a creator is listed (and may post) while their monthly fee is paid; admins are exempt so they can test
async function creatorListed(ctx, id) {
  return !!(await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND is_creator = 1 AND verified = 1 AND suspended = 0 AND (is_admin = 1 OR creator_paid_until > ?)').bind(id, now()).first());
}
// a post opens with a live subscription to its creator, or after buying that one post
const POST_OPEN = 'EXISTS (SELECT 1 FROM subscriptions s WHERE s.member = ? AND s.creator = posts.creator AND s.until > ?) OR EXISTS (SELECT 1 FROM unlocks ul WHERE ul.member = ? AND ul.post_id = posts.id)';
const okPrice = (price, free) => price == null || (!free && Number.isInteger(price) && price >= 100 && price <= 500000);
const need = (ctx) => { if (!ctx.user) fail('Log in first'); return ctx.user.id; };
const admin = (ctx) => { if (!ctx.isAdmin) fail('Admins only'); };
// does someone with this choice want to see that gender? no choice yet means the other gender
const wants = (seek, own, other) => {
  const s = seek || (own === 'man' ? 'women' : 'men');
  return s === 'both' ? other != null : s === 'men' ? other === 'man' : other === 'woman';
};
const yearsSince = (dob) => {
  const d = new Date(dob + 'T00:00:00Z'), n = new Date();
  let y = n.getUTCFullYear() - d.getUTCFullYear();
  if (n.getUTCMonth() < d.getUTCMonth() || (n.getUTCMonth() === d.getUTCMonth() && n.getUTCDate() < d.getUTCDate())) y--;
  return y;
};
const kmBetween = (lat1, lng1, lat2, lng2) => {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const PROFILE_BOOLS = ['verified', 'is_creator', 'is_concierge', 'is_admin', 'suspended', 'paused'];
const asList = (v) => { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } };
const asProfile = (p) => { for (const c of PROFILE_BOOLS) if (c in p) p[c] = !!p[c]; if ('interests' in p) p.interests = asList(p.interests); return p; };
// what members can pick on their profile (kept short so cards stay readable)
// Concierge is for assistance services; there is deliberately no companionship or meetup category
export const TASK_CATEGORIES = ['Bookings and reservations', 'Errands and shopping', 'Deliveries and pickups', 'Events and experiences', 'Travel and airport', 'Home help', 'Personal assistant', 'Special request'];
export const LOOKING_FOR = ['Something serious', 'Something casual', 'New friends', 'Not sure yet'];
export const INTERESTS = ['Music', 'Afrobeats', 'Football', 'Movies', 'Food', 'Cooking', 'Travel', 'Fashion', 'Fitness', 'Dancing', 'Reading', 'Tech', 'Business', 'Art', 'Gaming', 'Faith', 'Nightlife', 'Nature'];
const own = (ctx, path) => !!ctx.user && String(path).startsWith(ctx.user.id + '/');
const photoUrl = (path) => `/api/files/photos/${String(path).split('/').map(encodeURIComponent).join('/')}`;

export const config = {
  schema,
  migrations,
  cookie: 'lovee_session',
  appName: '2lovee',
  async isAdmin(ctx) {
    return !!(await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND is_admin = 1').bind(ctx.user.id).first());
  },

  rules: {
    profiles: {
      // a paused profile is seen only by its matches (and by the person they are in a concierge task with)
      read: (ctx) => (ctx.user ? [`id = ? OR (${ME_OK} AND verified = 1 AND suspended = 0 AND NOT ${BLOCKED('profiles.id')} AND (paused = 0 OR EXISTS (SELECT 1 FROM matches mt WHERE mt.ended_at IS NULL AND ((mt.a = ? AND mt.b = profiles.id) OR (mt.b = ? AND mt.a = profiles.id))) OR EXISTS (SELECT 1 FROM tasks tk WHERE (tk.member = ? AND tk.concierge = profiles.id) OR (tk.concierge = ? AND tk.member = profiles.id))))`, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id] : false),
      update: (ctx) => (ctx.user ? ['id = ?', ctx.user.id] : false),
      // payout codes, listing dates and who is an admin stay between the member and 2lovee
      ownOnly: { key: 'id', columns: ['subaccount', 'creator_paid_until', 'is_admin'] },
      // members can only change these: name, bio, area, price, category
      // looking_for, interests and paused change through set_about and set_paused, which check the values
      readonly: ['id', 'photo_url', 'age', 'verified', 'is_creator', 'is_concierge', 'is_admin', 'suspended', 'creator_paid_until', 'subaccount', 'gender', 'created_at', 'looking_for', 'interests', 'paused', 'cover_url'],
      bool: PROFILE_BOOLS,
      json: ['interests'],
    },
    private: { read: (ctx) => (ctx.user ? ['id = ?', ctx.user.id] : false), bool: ['wants_creator', 'wants_concierge'] },
    swipes: { read: (ctx) => (ctx.user ? ['from_id = ?', ctx.user.id] : false), bool: ['liked'] },
    matches: { read: (ctx) => (ctx.user ? ['? IN (a, b) AND ended_at IS NULL', ctx.user.id] : false) },
    blocks: {
      read: (ctx) => (ctx.user ? ['blocker = ?', ctx.user.id] : false),
      insert: (ctx, row) => !!ctx.user && row.blocker === ctx.user.id && row.blocked !== ctx.user.id,
    },
    tasks: {
      read: (ctx) => (ctx.user ? [`? IN (member, concierge, requested) OR (status = 'open' AND requested IS NULL AND ${ME_OK} AND NOT ${BLOCKED('tasks.member')} AND EXISTS (SELECT 1 FROM profiles c WHERE c.id = ? AND c.is_concierge = 1))`, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id] : false),
    },
    messages: {
      read: (ctx) => (ctx.user ? [`match_id IN (${IN_MATCH}) OR task_id IN (${IN_TASK})`, ...u5(ctx.user.id), ctx.user.id] : false),
      insert: async (ctx, row) => !!ctx.user && row.sender === ctx.user.id && (await meOk(ctx)) && (await inThread(ctx, row.match_id ?? null, row.task_id ?? null)),
      // a push alert to the other person in the chat
      afterInsert: (ctx, rows) => later(ctx, async () => {
        for (const m of rows) {
          if (m.match_id == null) continue;
          const x = await ctx.db.prepare('SELECT CASE WHEN a = ? THEN b ELSE a END AS other FROM matches WHERE id = ? AND ended_at IS NULL').bind(m.sender, m.match_id).first();
          const who = await ctx.db.prepare('SELECT name FROM profiles WHERE id = ?').bind(m.sender).first();
          if (x?.other && who) await alert(ctx.env, x.other, { title: who.name, body: `${who.name} sent you a message`, tag: `chat-${m.match_id}`, url: '/?tab=Messages' });
        }
      }),
    },
    posts: {
      // the creator sees all of their posts; others see free posts and, with a live subscription, all; never removed ones
      read: (ctx) => (ctx.user ? [`creator = ? OR (removed = 0 AND (free = 1 OR ${POST_OPEN}))`, ctx.user.id, ctx.user.id, now(), ctx.user.id] : false),
      // a price makes a subscriber-only post also unlockable on its own; free posts carry no price
      insert: async (ctx, row) => !!ctx.user && row.creator === ctx.user.id && okPrice(row.price, row.free) && (await meOk(ctx)) && (await creatorListed(ctx, ctx.user.id)),
      // creators delete their own posts (a taken-down one too, which also clears it from their page)
      delete: (ctx) => (ctx.user ? ['creator = ?', ctx.user.id] : false),
      readonly: ['removed'],
      bool: ['free', 'removed'],
    },
    subscriptions: { read: (ctx) => (ctx.user ? ['? IN (member, creator)', ctx.user.id] : false) },
    reviews: {
      read: true,
      insert: async (ctx, row) => !!ctx.user && row.from_id === ctx.user.id &&
        !!(await ctx.db.prepare("SELECT 1 FROM tasks t WHERE t.id = ? AND t.status = 'confirmed' AND ((? = t.member AND ? = t.concierge) OR (? = t.concierge AND ? = t.member))").bind(row.task_id, row.from_id, row.to_id, row.from_id, row.to_id).first()),
    },
    reports: {
      read: (ctx) => (ctx.user ? ['reporter = ?', ctx.user.id] : false),
      insert: (ctx, row) => !!ctx.user && row.reporter === ctx.user.id && (row.status == null || row.status === 'open') && row.resolution == null,
    },
    panics: {
      read: (ctx) => (ctx.user ? ['user_id = ?', ctx.user.id] : false),
      insert: (ctx, row) => !!ctx.user && row.user_id === ctx.user.id,
    },
    payments: { read: (ctx) => (ctx.user ? ['payer = ?', ctx.user.id] : false) },
    photos: {
      read: (ctx) => (ctx.user ? [`user_id = ? OR (${ME_OK} AND EXISTS (SELECT 1 FROM profiles p WHERE p.id = photos.user_id AND p.verified = 1 AND p.suspended = 0) AND NOT ${BLOCKED('photos.user_id')})`, ctx.user.id, ctx.user.id, ctx.user.id, ctx.user.id] : false),
    },
  },

  // Files: profile photos are public; ID pictures, selfies and creator media are private.
  // Members upload only into their own folder (<their id>/...).
  storage: {
    photos: { public: true, maxBytes: 6e6, types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'], upload: own, remove: own, list: own },
    ids: { public: false, maxBytes: 6e6, upload: own, remove: own, read: own },
    media: {
      public: false, maxBytes: 6e6, upload: own, remove: own,
      async read(ctx, path) {
        if (own(ctx, path)) return true;
        const u = ctx.user?.id ?? '';
        return !!(await ctx.db.prepare(`SELECT 1 FROM posts WHERE posts.media_path = ? AND posts.removed = 0 AND (posts.free = 1 OR ${POST_OPEN})
          UNION ALL SELECT 1 FROM dms d WHERE d.media_path = ? AND ? IN (d.creator, d.member) AND (d.price IS NULL OR d.paid = 1 OR d.sender = ?) LIMIT 1`).bind(path, u, now(), u, path, u, u).first());
      },
    },
  },

  rpc: {
    async signup(ctx, { p_name, p_dob, p_creator, p_concierge }) {
      const u = need(ctx);
      const name = String(p_name || '').trim().slice(0, 60);
      if (!name) fail('Enter your name');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p_dob || ''))) fail('Enter your date of birth');
      const age = yearsSince(p_dob);
      if (!(age >= 18)) fail('You must be 18 or older');
      const first = ctx.env.ADMIN_EMAIL && ctx.user.email.toLowerCase() === String(ctx.env.ADMIN_EMAIL).toLowerCase() ? 1 : 0;
      await ctx.db.batch([
        ctx.db.prepare('INSERT INTO profiles (id, name, age, is_admin, verified) VALUES (?, ?, ?, ?, ?)').bind(u, name, age, first, first),
        ctx.db.prepare('INSERT INTO private (id, dob, wants_creator, wants_concierge) VALUES (?, ?, ?, ?)').bind(u, p_dob, p_creator ? 1 : 0, p_concierge ? 1 : 0),
      ]);
    },

    async submit_verification(ctx, { p_id, p_selfie, p_contact }) {
      const u = need(ctx);
      if (!own(ctx, p_id) || !own(ctx, p_selfie)) fail('Bad file');
      await ctx.db.prepare("UPDATE private SET id_path = ?, selfie_path = ?, contact_phone = ?, status = 'pending' WHERE id = ? AND status <> 'approved'").bind(p_id, p_selfie, p_contact ?? null, u).run();
    },

    async swipe(ctx, { p_to, p_kind, p_liked }) {
      const u = need(ctx);
      if (!(await meOk(ctx))) fail('Get verified first');
      if (p_to === u || (await blockedWith(ctx, p_to))) fail('Not allowed');
      if (p_kind !== 'date' && p_kind !== 'creator') fail('Not allowed');
      if (p_kind === 'date') {
        const pair = await ctx.db.prepare('SELECT a.gender AS ag, x.seek AS xs, b.gender AS bg, y.seek AS ys FROM profiles a JOIN private x ON x.id = a.id, profiles b JOIN private y ON y.id = b.id WHERE a.id = ? AND b.id = ?').bind(u, p_to).first();
        if (pair && pair.ag && pair.bg && !(wants(pair.xs, pair.ag, pair.bg) && wants(pair.ys, pair.bg, pair.ag))) fail('Not allowed');
        const n = (await ctx.db.prepare("SELECT COUNT(*) AS n FROM swipes WHERE from_id = ? AND kind = 'date' AND created_at > ?").bind(u, new Date(Date.now() - 864e5).toISOString()).first()).n;
        if (n >= 50) fail('Daily swipe limit reached');
      }
      await ctx.db.prepare('INSERT INTO swipes (from_id, to_id, kind, liked) VALUES (?, ?, ?, ?) ON CONFLICT (from_id, to_id, kind) DO UPDATE SET liked = excluded.liked').bind(u, p_to, p_kind, p_liked ? 1 : 0).run();
      if (p_kind === 'date' && p_liked && (await ctx.db.prepare("SELECT 1 FROM swipes WHERE from_id = ? AND to_id = ? AND kind = 'date' AND liked = 1").bind(p_to, u).first())) {
        const [a, b] = u < p_to ? [u, p_to] : [p_to, u];
        const made = await ctx.db.prepare('INSERT INTO matches (a, b) VALUES (?, ?) ON CONFLICT (a, b) DO NOTHING RETURNING id').bind(a, b).first();
        // the person who liked first hears about it; the one swiping now sees the match on screen
        if (made) {
          const who = await ctx.db.prepare('SELECT name FROM profiles WHERE id = ?').bind(u).first();
          await later(ctx, () => alert(ctx.env, p_to, { title: "It's a match", body: `You and ${who?.name || 'someone'} liked each other. Say hello.`, tag: 'match', url: '/?tab=Messages' }));
        }
        return !!(await ctx.db.prepare('SELECT 1 FROM matches WHERE a = ? AND b = ? AND ended_at IS NULL').bind(a, b).first());
      }
      return false;
    },

    async post_task(ctx, { p_title, p_place, p_at, p_budget, p_requested = null, p_category = null }) {
      const u = need(ctx);
      if (!(await meOk(ctx))) fail('Get verified first');
      const at = new Date(p_at);
      if (isNaN(at) || at < new Date()) fail('Pick a time in the future');
      if (!(Number.isInteger(+p_budget) && +p_budget >= 500)) fail('The budget must be at least 500');
      if (p_requested && ((await blockedWith(ctx, p_requested)) || !(await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND is_concierge = 1 AND verified = 1 AND suspended = 0').bind(p_requested).first()))) fail('Concierge unavailable');
      if (!TASK_CATEGORIES.includes(p_category)) fail('Pick a category');
      // no word filters: tasks go up at once; members report anything that breaks the rules and admins take it down
      await ctx.db.prepare("INSERT INTO tasks (member, requested, title, place, at, budget, category, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')").bind(u, p_requested || null, String(p_title).slice(0, 500), String(p_place).slice(0, 200), at.toISOString(), +p_budget, p_category).run();
      return 'open';
    },

    async task_action(ctx, { p_id, p_action }) {
      const u = ctx.user?.id;
      const t = await ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').bind(p_id).first();
      if (!t || !u) fail('No such task');
      const set = (sql, ...a) => ctx.db.prepare(`UPDATE tasks SET ${sql} WHERE id = ? AND status = ?`).bind(...a, p_id, t.status).run();
      const isConcierge = async () => !!(await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND is_concierge = 1').bind(u).first());
      if (p_action === 'accept' && t.status === 'open' && t.member !== u && (t.requested == null || t.requested === u) && (await meOk(ctx)) && !(await blockedWith(ctx, t.member)) && (await isConcierge())) await set("concierge = ?, status = 'accepted'", u);
      else if (p_action === 'decline' && t.status === 'open' && t.requested === u) await set('requested = NULL');
      else if (p_action === 'start' && t.status === 'paid' && t.concierge === u) await set("status = 'started'");
      else if (p_action === 'finish' && t.status === 'started' && t.concierge === u) await set("status = 'done'");
      else if (p_action === 'confirm' && t.status === 'done' && t.member === u) await set("status = 'confirmed'");
      else if (p_action === 'cancel' && ['held', 'open', 'accepted'].includes(t.status) && t.member === u) await set("status = 'cancelled'");
      else if (p_action === 'dispute' && ['paid', 'started', 'done'].includes(t.status) && (u === t.member || u === t.concierge)) {
        await ctx.db.batch([
          ctx.db.prepare("UPDATE tasks SET status = 'disputed' WHERE id = ?").bind(p_id),
          ctx.db.prepare("INSERT INTO reports (reporter, target, task_id, reason) VALUES (?, ?, ?, 'Task dispute')").bind(u, u === t.member ? t.concierge : t.member, p_id),
        ]);
      } else fail('You cannot do that now');
    },

    async add_photo(ctx, { p_path }) {
      const u = need(ctx);
      if (!own(ctx, p_path) || !(await ctx.db.prepare("SELECT 1 FROM _files WHERE bucket = 'photos' AND path = ?").bind(p_path).first())) fail('Bad file');
      if ((await ctx.db.prepare('SELECT COUNT(*) AS n FROM photos WHERE user_id = ?').bind(u).first()).n >= 6) fail('You can have up to 6 photos');
      const url = photoUrl(p_path);
      await ctx.db.batch([
        ctx.db.prepare('INSERT INTO photos (user_id, path, url) VALUES (?, ?, ?)').bind(u, p_path, url),
        ctx.db.prepare('UPDATE profiles SET photo_url = ? WHERE id = ? AND photo_url IS NULL').bind(url, u),
      ]);
    },
    async main_photo(ctx, { p_id }) {
      const u = need(ctx);
      await ctx.db.prepare('UPDATE profiles SET photo_url = (SELECT url FROM photos WHERE id = ? AND user_id = ?) WHERE id = ? AND EXISTS (SELECT 1 FROM photos WHERE id = ? AND user_id = ?)').bind(p_id, u, u, p_id, u).run();
    },
    // returns the file path so the app can delete the file too
    async remove_photo(ctx, { p_id }) {
      need(ctx);
      const ph = await ctx.db.prepare('SELECT * FROM photos WHERE id = ? AND (user_id = ? OR ?)').bind(p_id, ctx.user.id, ctx.isAdmin ? 1 : 0).first();
      if (!ph) fail('No such photo');
      if (!ctx.isAdmin && (await ctx.db.prepare('SELECT COUNT(*) AS n FROM photos WHERE user_id = ?').bind(ph.user_id).first()).n <= 1) fail('Keep at least one photo. Add another first.');
      await ctx.db.batch([
        ctx.db.prepare('DELETE FROM photos WHERE id = ?').bind(p_id),
        ctx.db.prepare('UPDATE profiles SET photo_url = (SELECT url FROM photos WHERE user_id = ? ORDER BY id LIMIT 1) WHERE id = ? AND photo_url = ?').bind(ph.user_id, ph.user_id, ph.url),
      ]);
      return ph.path;
    },

    async set_gender(ctx, { p_gender }) {
      const u = need(ctx);
      if (p_gender !== 'woman' && p_gender !== 'man') fail('Choose your gender');
      const r = await ctx.db.prepare('UPDATE profiles SET gender = ? WHERE id = ? AND gender IS NULL RETURNING id').bind(p_gender, u).first();
      if (!r) fail('Gender is already set. Email us if it is wrong.');
    },
    // p_max_km is optional: left out keeps the current distance; null means any distance
    async set_prefs(ctx, args) {
      const { p_seek, p_min, p_max } = args;
      const u = need(ctx);
      if ('p_max_km' in args) {
        const km = args.p_max_km == null ? null : Math.round(+args.p_max_km);
        if (km != null && !(km >= 1 && km <= 500)) fail('Pick a distance between 1 and 500 km');
        await ctx.db.prepare('UPDATE private SET max_km = ? WHERE id = ?').bind(km, u).run();
      }
      if (p_min == null || p_max == null || p_min < 18 || p_max > 99 || p_min > p_max) fail('Pick ages between 18 and 99');
      if (!['men', 'women', 'both'].includes(p_seek)) fail('Choose who you want to see');
      await ctx.db.prepare('UPDATE private SET seek = ?, age_min = ?, age_max = ? WHERE id = ?').bind(p_seek, +p_min, +p_max, u).run();
    },

    // who you can swipe: each wants the other's gender, inside both people's age ranges, not yet swiped
    async feed(ctx) {
      const u = need(ctx);
      const me = await ctx.db.prepare('SELECT p.*, x.seek, x.age_min, x.age_max, x.max_km, l.lat AS my_lat, l.lng AS my_lng FROM profiles p JOIN private x ON x.id = p.id LEFT JOIN locations l ON l.id = p.id AND l.shared = 1 WHERE p.id = ?').bind(u).first();
      if (!me || !me.verified || me.suspended) return [];
      const { results } = await ctx.db.prepare(`SELECT p.*, x.seek AS t_seek, l.lat AS t_lat, l.lng AS t_lng FROM profiles p JOIN private x ON x.id = p.id LEFT JOIN locations l ON l.id = p.id AND l.shared = 1
        WHERE p.id <> ? AND p.verified = 1 AND p.suspended = 0 AND p.paused = 0 AND p.photo_url IS NOT NULL
          AND p.age BETWEEN ? AND ? AND ? BETWEEN x.age_min AND x.age_max
          AND NOT ${BLOCKED('p.id')}
          AND NOT EXISTS (SELECT 1 FROM swipes s WHERE s.from_id = ? AND s.to_id = p.id AND s.kind = 'date')
        ORDER BY p.created_at DESC LIMIT 1500`).bind(u, me.age_min, me.age_max, me.age, u, u, u).all();
      // a distance limit applies when your location is on; people who have not shared theirs still show, last
      const far = (p) => me.max_km != null && me.my_lat != null && p.t_lat != null && kmBetween(me.my_lat, me.my_lng, p.t_lat, p.t_lng) > me.max_km;
      return results.filter((p) => wants(me.seek, me.gender, p.gender) && wants(p.t_seek, p.gender, me.gender) && !far(p)).slice(0, 500).map((p) => {
        // listed creators carry a Creator badge in Discover, so people can tell a creator page from someone dating
        p.creator_badge = !!(p.is_creator && (p.is_admin || p.creator_paid_until > now()));
        for (const c of ['t_seek', 't_lat', 't_lng', 'subaccount', 'creator_paid_until', 'is_admin']) delete p[c];
        return asProfile(p);
      });
    },

    // what you are looking for and up to 5 interests, from the lists above
    async set_about(ctx, { p_looking_for = null, p_interests = [] }) {
      const u = need(ctx);
      if (p_looking_for != null && p_looking_for !== '' && !LOOKING_FOR.includes(p_looking_for)) fail('Pick what you are looking for from the list');
      const list = [...new Set(Array.isArray(p_interests) ? p_interests : [])];
      if (list.length > 5) fail('Pick up to 5 interests');
      if (list.some((x) => !INTERESTS.includes(x))) fail('Pick interests from the list');
      await ctx.db.prepare('UPDATE profiles SET looking_for = ?, interests = ? WHERE id = ?').bind(p_looking_for || null, JSON.stringify(list), u).run();
    },
    // a paused profile leaves Discover; matches can still chat
    async set_paused(ctx, { p_paused }) {
      const u = need(ctx);
      await ctx.db.prepare('UPDATE profiles SET paused = ? WHERE id = ?').bind(p_paused ? 1 : 0, u).run();
    },
    // the people you blocked, with just enough to recognise them
    async my_blocks(ctx) {
      const u = need(ctx);
      const { results } = await ctx.db.prepare('SELECT p.id, p.name, p.photo_url FROM blocks b JOIN profiles p ON p.id = b.blocked WHERE b.blocker = ? ORDER BY p.name').bind(u).all();
      return results;
    },
    async unblock(ctx, { p_id }) {
      const u = need(ctx);
      await ctx.db.prepare('DELETE FROM blocks WHERE blocker = ? AND blocked = ?').bind(u, String(p_id || '')).run();
    },

    // push alerts on this device: keep or drop its push address
    async push_subscribe(ctx, { p_endpoint }) {
      const u = need(ctx);
      if (!okEndpoint(String(p_endpoint || ''))) fail('This browser does not support alerts');
      await ctx.db.prepare('INSERT INTO push_subs (endpoint, user_id) VALUES (?, ?) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id').bind(String(p_endpoint), u).run();
    },
    async push_unsubscribe(ctx, { p_endpoint }) {
      const u = need(ctx);
      await ctx.db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(String(p_endpoint || ''), u).run();
    },
    async push_key(ctx) { return (await vapid(ctx.env)).pub; },
    // what the service worker shows when a push arrives: the newest alert of the last 15 minutes
    async push_latest(ctx) {
      const u = need(ctx);
      return await ctx.db.prepare('SELECT title, body, tag, url FROM push_notes WHERE user_id = ? AND created_at > ? ORDER BY id DESC LIMIT 1').bind(u, new Date(Date.now() - 15 * 60e3).toISOString()).first();
    },

    // ---------- creators (OnlyFans-style, no porn; no word filters, reports and admin takedown only) ----------
    async become_creator(ctx) {
      const u = need(ctx);
      if (!(await meOk(ctx))) fail('Get verified first');
      await ctx.db.prepare('UPDATE profiles SET is_creator = 1 WHERE id = ?').bind(u).run();
    },
    async set_cover(ctx, { p_path }) {
      const u = need(ctx);
      if (!own(ctx, p_path) || !(await ctx.db.prepare("SELECT 1 FROM _files WHERE bucket = 'photos' AND path = ?").bind(p_path).first())) fail('Bad file');
      await ctx.db.prepare('UPDATE profiles SET cover_url = ? WHERE id = ?').bind(photoUrl(p_path), u).run();
    },
    // Explore: listed creators with their subscriber and post counts
    async creators_list(ctx) {
      const u = need(ctx);
      if (!(await meOk(ctx))) return [];
      const { results } = await ctx.db.prepare(`SELECT p.id, p.name, p.photo_url, p.cover_url, p.bio, p.category, p.price,
          (SELECT COUNT(*) FROM subscriptions s WHERE s.creator = p.id AND s.until > ?) AS subscribers,
          (SELECT COUNT(*) FROM posts x WHERE x.creator = p.id AND x.removed = 0) AS posts
        FROM profiles p WHERE p.is_creator = 1 AND p.verified = 1 AND p.suspended = 0 AND (p.is_admin = 1 OR p.creator_paid_until > ?)
          AND p.id <> ? AND NOT ${BLOCKED('p.id')} ORDER BY subscribers DESC, p.created_at DESC LIMIT 200`).bind(now(), now(), u, u, u).all();
      return results;
    },
    // one creator's page: locked posts come back without their text or picture
    async creator_page(ctx, { p_creator }) {
      const u = need(ctx);
      const id = String(p_creator || '');
      const mine = id === u;
      if (!mine && ((await blockedWith(ctx, id)) || !(await meOk(ctx)))) fail('Not available');
      const c = await ctx.db.prepare('SELECT id, name, photo_url, cover_url, bio, category, price, area, is_creator, verified, suspended FROM profiles WHERE id = ?').bind(id).first();
      if (!c || !c.is_creator || (!mine && (c.suspended || !c.verified))) fail('Not available');
      const sub = mine ? null : await ctx.db.prepare('SELECT until FROM subscriptions WHERE member = ? AND creator = ?').bind(u, id).first();
      const subscribed = !!sub && sub.until > now();
      const { results } = await ctx.db.prepare(`SELECT id, body, media_path, free, removed, price, created_at,
          EXISTS (SELECT 1 FROM unlocks ul WHERE ul.member = ? AND ul.post_id = posts.id) AS bought
        FROM posts WHERE creator = ? ${mine || ctx.isAdmin ? '' : 'AND removed = 0'} ORDER BY id DESC LIMIT 200`).bind(u, id).all();
      const posts = results.map((p) => {
        const locked = !mine && !subscribed && !p.free && !p.bought;
        return { id: p.id, created_at: p.created_at, free: !!p.free, removed: !!p.removed, price: p.price, bought: !!p.bought, locked, has_media: !!p.media_path, body: locked ? null : p.body, media_path: locked ? null : p.media_path };
      });
      const subscribers = (await ctx.db.prepare('SELECT COUNT(*) AS n FROM subscriptions WHERE creator = ? AND until > ?').bind(id, now()).first()).n;
      delete c.is_creator; delete c.suspended; c.verified = !!c.verified;
      return { creator: c, mine, subscribed, until: sub?.until || null, subscribers, listed: await creatorListed(ctx, id), posts,
        counts: { posts: posts.length, media: posts.filter((p) => p.has_media).length } };
    },
    async my_subscriptions(ctx) {
      const u = need(ctx);
      const { results } = await ctx.db.prepare(`SELECT p.id, p.name, p.photo_url, p.price, p.category, s.until FROM subscriptions s JOIN profiles p ON p.id = s.creator
        WHERE s.member = ? AND NOT ${BLOCKED('p.id')} ORDER BY s.until DESC`).bind(u, u, u).all();
      return results.map((r) => ({ ...r, active: r.until > now() }));
    },
    // the creator's own numbers; the platform share is set on their Paystack subaccount (PLATFORM_CUT, % shown here)
    async creator_stats(ctx) {
      const u = need(ctx);
      const cut = Math.min(90, Math.max(0, Number(ctx.env.PLATFORM_CUT ?? 20)));
      const month = new Date(); month.setUTCDate(1); month.setUTCHours(0, 0, 0, 0);
      const m = month.toISOString();
      const q = (sql, ...a) => ctx.db.prepare(sql).bind(...a).first();
      const subsAll = (await q("SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE kind = 'subscription' AND target = ? AND status = 'paid'", u)).n;
      const subsMonth = (await q("SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE kind = 'subscription' AND target = ? AND status = 'paid' AND created_at >= ?", u, m)).n;
      const sale = (kind, since) => q(`SELECT COALESCE(SUM(amount),0) AS n FROM sales WHERE creator = ? AND status = 'paid' AND kind ${kind === 'tip' ? "= 'tip'" : "IN ('unlock','dm')"} AND created_at >= ?`, u, since).then((r) => r.n);
      const tipsAll = await sale('tip', ''), tipsMonth = await sale('tip', m), soldAll = await sale('sold', ''), soldMonth = await sale('sold', m);
      const active = (await q('SELECT COUNT(*) AS n FROM subscriptions WHERE creator = ? AND until > ?', u, now())).n;
      const { results: recent } = await ctx.db.prepare('SELECT p.name, s.until FROM subscriptions s JOIN profiles p ON p.id = s.member WHERE s.creator = ? ORDER BY s.until DESC LIMIT 10').bind(u).all();
      const me = await q('SELECT creator_paid_until, is_admin FROM profiles WHERE id = ?', u);
      const net = (n) => Math.round(n * (100 - cut) / 100);
      return { cut, active, recent, fee_until: me?.creator_paid_until || null, fee_exempt: !!me?.is_admin, fee: Number(ctx.env.CREATOR_FEE || 2000),
        month: { gross: subsMonth + tipsMonth + soldMonth, net: net(subsMonth + tipsMonth + soldMonth), tips: tipsMonth, sold: soldMonth },
        all: { gross: subsAll + tipsAll + soldAll, net: net(subsAll + tipsAll + soldAll), tips: tipsAll, sold: soldAll } };
    },
    // creator chats: a subscriber can write to a creator; the creator can answer and put a price on a message
    async dm_send(ctx, { p_creator, p_member, p_body, p_path, p_price }) {
      const u = need(ctx);
      const creator = String(p_creator || ''), member = String(p_member || '');
      if (u !== creator && u !== member) fail('Not your chat');
      if (creator === member || !(await meOk(ctx))) fail('Not available');
      const other = u === creator ? member : creator;
      if (await blockedWith(ctx, other)) fail('Not available');
      const body = String(p_body || '').trim().slice(0, 2000), path = p_path ? String(p_path) : null;
      const price = p_price == null || p_price === '' ? null : Number(p_price);
      if (!body && !path) fail('Write something or add a photo');
      if (path && (!own(ctx, path) || !(await ctx.db.prepare("SELECT 1 FROM _files WHERE bucket = 'media' AND path = ?").bind(path).first()))) fail('Bad file');
      if (price != null && (u !== creator || !okPrice(price))) fail('Prices are between ₦100 and ₦500,000');
      if (!(await creatorListed(ctx, creator))) fail('This creator is not taking messages right now');
      const sub = await ctx.db.prepare('SELECT until FROM subscriptions WHERE member = ? AND creator = ?').bind(member, creator).first();
      if (u === member && !(sub?.until > now())) fail('Subscribe to message this creator');
      if (u === creator && !sub) fail('You can only message your subscribers');
      const r = await ctx.db.prepare('INSERT INTO dms (creator, member, sender, body, media_path, price) VALUES (?, ?, ?, ?, ?, ?) RETURNING id').bind(creator, member, u, body, path, price).first();
      const who = await ctx.db.prepare('SELECT name FROM profiles WHERE id = ?').bind(u).first();
      await later(ctx, () => alert(ctx.env, other, { title: who?.name || '2lovee', body: price ? `${who?.name} sent you a paid message` : `${who?.name} sent you a message`, tag: `dm-${creator}-${member}`, url: '/?tab=Creators' }));
      return r.id;
    },
    // one chat; a paid message the member has not bought comes back without its text or picture
    async dm_thread(ctx, { p_creator, p_member }) {
      const u = need(ctx);
      const creator = String(p_creator || ''), member = String(p_member || '');
      if (u !== creator && u !== member) fail('Not your chat');
      const other = u === creator ? member : creator;
      if (await blockedWith(ctx, other)) fail('Not available');
      await ctx.db.prepare('UPDATE dms SET seen = 1 WHERE creator = ? AND member = ? AND sender <> ? AND seen = 0').bind(creator, member, u).run();
      const { results } = await ctx.db.prepare('SELECT id, sender, body, media_path, price, paid, created_at FROM dms WHERE creator = ? AND member = ? ORDER BY id DESC LIMIT 200').bind(creator, member).all();
      const p = await ctx.db.prepare('SELECT id, name, photo_url FROM profiles WHERE id = ?').bind(other).first();
      const sub = await ctx.db.prepare('SELECT until FROM subscriptions WHERE member = ? AND creator = ?').bind(member, creator).first();
      return { other: p, role: u === creator ? 'creator' : 'member', subscribed: sub?.until > now(),
        messages: results.reverse().map((m) => {
          const locked = m.price != null && !m.paid && m.sender !== u;
          return { id: m.id, mine: m.sender === u, price: m.price, paid: !!m.paid, locked, has_media: !!m.media_path, body: locked ? null : m.body, media_path: locked ? null : m.media_path, created_at: m.created_at };
        }) };
    },
    async dm_inbox(ctx) {
      const u = need(ctx);
      const { results } = await ctx.db.prepare(`SELECT d.creator, d.member, MAX(d.id) AS last,
          SUM(CASE WHEN d.sender <> ? AND d.seen = 0 THEN 1 ELSE 0 END) AS unread
        FROM dms d WHERE ? IN (d.creator, d.member) GROUP BY d.creator, d.member ORDER BY last DESC LIMIT 100`).bind(u, u).all();
      const out = [];
      for (const t of results) {
        const other = t.creator === u ? t.member : t.creator;
        if (await blockedWith(ctx, other)) continue;
        const p = await ctx.db.prepare('SELECT id, name, photo_url FROM profiles WHERE id = ?').bind(other).first();
        const m = await ctx.db.prepare('SELECT sender, body, price, paid, media_path, created_at FROM dms WHERE id = ?').bind(t.last).first();
        const locked = m.price != null && !m.paid && m.sender !== u;
        out.push({ creator: t.creator, member: t.member, role: t.creator === u ? 'creator' : 'member', other: p, unread: t.unread,
          last: locked ? 'Paid message' : m.body || (m.media_path ? 'Photo' : ''), at: m.created_at });
      }
      return out;
    },
    // concierge: a verified member asks to become one; an admin approves in Admin
    async apply_concierge(ctx) {
      const u = need(ctx);
      if (!(await meOk(ctx))) fail('Get verified first');
      await ctx.db.prepare('UPDATE private SET wants_concierge = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = ? AND is_concierge = 1)').bind(u, u).run();
    },
    // the concierge's own numbers, after the platform share (set on their Paystack subaccount)
    async concierge_stats(ctx) {
      const u = need(ctx);
      const cut = Math.min(90, Math.max(0, Number(ctx.env.PLATFORM_CUT ?? 20)));
      const r = await ctx.db.prepare(`SELECT COUNT(*) AS jobs, COALESCE(SUM(p.amount),0) AS gross FROM tasks t JOIN payments p ON p.kind = 'task' AND p.target = CAST(t.id AS TEXT) AND p.status = 'paid'
        WHERE t.concierge = ? AND t.status = 'confirmed'`).bind(u).first();
      const rv = await ctx.db.prepare('SELECT COUNT(*) AS n, AVG(stars) AS avg FROM reviews WHERE to_id = ?').bind(u).first();
      const x = await ctx.db.prepare('SELECT wants_concierge FROM private WHERE id = ?').bind(u).first();
      return { cut, jobs: r.jobs, gross: r.gross, net: Math.round(r.gross * (100 - cut) / 100), reviews: rv.n, rating: rv.avg ? Math.round(rv.avg * 10) / 10 : null, applied: !!x?.wants_concierge };
    },
    // a reported post, for the admin to look at
    async admin_post(ctx, { p_id }) {
      admin(ctx);
      return await ctx.db.prepare('SELECT id, creator, body, media_path, free, removed, price, created_at FROM posts WHERE id = ?').bind(+p_id).first();
    },

    // unmatch hides the chat from both people but keeps it, so it can still be reviewed if someone reports
    async unmatch(ctx, { p_match }) {
      const u = need(ctx);
      const r = await ctx.db.prepare('UPDATE matches SET ended_at = ? WHERE id = ? AND ? IN (a, b) AND ended_at IS NULL RETURNING id').bind(now(), p_match, u).first();
      if (!r) fail('No such match');
    },

    // selfie check: the pose is chosen here, so an old picture cannot be prepared in advance
    async start_selfie(ctx) {
      const u = need(ctx);
      const row = await ctx.db.prepare('SELECT pose FROM private WHERE id = ?').bind(u).first();
      if (!row) fail('Log in first');
      if (row.pose) return row.pose;
      const poses = ['Hold two fingers beside your cheek', 'Touch your chin with one finger', 'Put your open hand beside your face', 'Give a thumbs up next to your face', 'Touch your ear', 'Put your hand on top of your head'];
      const pose = poses[crypto.getRandomValues(new Uint32Array(1))[0] % poses.length];
      await ctx.db.prepare('UPDATE private SET pose = ? WHERE id = ?').bind(pose, u).run();
      return pose;
    },
    async submit_selfie(ctx, { p_path }) {
      const u = need(ctx);
      if (!own(ctx, p_path)) fail('Bad file');
      if (!(await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND photo_url IS NOT NULL AND gender IS NOT NULL').bind(u).first())) fail('Add your gender and at least one photo first');
      const r = await ctx.db.prepare("UPDATE private SET selfie_path = ?, id_path = NULL, status = 'pending', reason = NULL WHERE id = ? AND status <> 'approved' AND pose IS NOT NULL RETURNING id").bind(p_path, u).first();
      if (!r) fail('Take a new selfie');
    },

    async admin_verify(ctx, { p_user, p_ok, p_reason = null }) {
      admin(ctx);
      const x = await ctx.db.prepare('SELECT wants_creator, wants_concierge FROM private WHERE id = ?').bind(p_user).first();
      if (!x) fail('No such member');
      await ctx.db.batch([
        ctx.db.prepare('UPDATE private SET status = ?, reason = ?, pose = NULL, selfie_path = NULL, id_path = NULL WHERE id = ?').bind(p_ok ? 'approved' : 'rejected', p_reason, p_user),
        ctx.db.prepare('UPDATE profiles SET verified = ?, is_creator = ?, is_concierge = ? WHERE id = ?').bind(p_ok ? 1 : 0, p_ok && x.wants_creator ? 1 : 0, p_ok && x.wants_concierge ? 1 : 0, p_user),
      ]);
    },
    async admin_clear_ids(ctx) {
      admin(ctx);
      await ctx.db.prepare('UPDATE private SET id_path = NULL WHERE id_path IS NOT NULL').run();
    },
    async admin_act(ctx, { p_what, p_id }) {
      admin(ctx);
      const w = String(p_what || ''), id = String(p_id || '');
      if (w === 'suspend') await ctx.db.prepare('UPDATE profiles SET suspended = 1 WHERE id = ? AND is_admin = 0').bind(id).run();
      else if (w === 'unsuspend') await ctx.db.prepare('UPDATE profiles SET suspended = 0 WHERE id = ?').bind(id).run();
      else if (w === 'release') await ctx.db.prepare("UPDATE tasks SET status = 'open' WHERE id = ? AND status = 'held'").bind(+id).run();
      // take a reported task down before anyone has paid; it waits in Held tasks until released
      else if (w === 'hold_task') await ctx.db.prepare("UPDATE tasks SET status = 'held' WHERE id = ? AND status IN ('open', 'accepted')").bind(+id).run();
      else if (w === 'concierge') await ctx.db.batch([ctx.db.prepare('UPDATE profiles SET is_concierge = 1 WHERE id = ? AND verified = 1').bind(id), ctx.db.prepare('UPDATE private SET wants_concierge = 0 WHERE id = ?').bind(id)]);
      else if (w === 'no_concierge') await ctx.db.batch([ctx.db.prepare('UPDATE profiles SET is_concierge = 0 WHERE id = ?').bind(id), ctx.db.prepare('UPDATE private SET wants_concierge = 0 WHERE id = ?').bind(id)]);
      else if (w.startsWith('ACCT_')) await ctx.db.prepare('UPDATE profiles SET subaccount = ? WHERE id = ?').bind(w, id).run();
      else if (w === 'close') await ctx.db.prepare("UPDATE reports SET status = 'closed' WHERE id = ?").bind(+id).run();
      else if (w === 'remove_post') await ctx.db.prepare('UPDATE posts SET removed = 1 WHERE id = ?').bind(+id).run();
      else if (w === 'restore_post') await ctx.db.prepare('UPDATE posts SET removed = 0 WHERE id = ?').bind(+id).run();
    },
    // the chat between the two people in a report, and only while there is a report
    async admin_chat(ctx, { p_report }) {
      admin(ctx);
      const { results } = await ctx.db.prepare(`SELECT msg.sender, msg.body, msg.created_at FROM reports r
        JOIN matches m ON m.a = MIN(r.reporter, r.target) AND m.b = MAX(r.reporter, r.target)
        JOIN messages msg ON msg.match_id = m.id WHERE r.id = ? ORDER BY msg.id`).bind(p_report).all();
      return results;
    },

    // positions are blurred to about 1 km and can move once in 10 minutes
    async set_location(ctx, { p_lat, p_lng }) {
      const u = need(ctx);
      if (p_lat == null || p_lng == null) { await ctx.db.prepare('UPDATE locations SET shared = 0 WHERE id = ?').bind(u).run(); return; }
      const lat = Math.round(+p_lat * 100) / 100, lng = Math.round(+p_lng * 100) / 100;
      if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) fail('Bad location');
      const tenAgo = new Date(Date.now() - 600e3).toISOString();
      await ctx.db.prepare(`INSERT INTO locations (id, lat, lng) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET shared = 1,
        lat = CASE WHEN locations.updated_at < ? THEN excluded.lat ELSE locations.lat END,
        lng = CASE WHEN locations.updated_at < ? THEN excluded.lng ELSE locations.lng END,
        updated_at = CASE WHEN locations.updated_at < ? THEN ? ELSE locations.updated_at END`).bind(u, lat, lng, tenAgo, tenAgo, tenAgo, now()).run();
    },
    // whole kilometres only; your own row (0 km) tells the app your location is on
    async distances(ctx) {
      const u = need(ctx);
      const m = await ctx.db.prepare('SELECT lat, lng FROM locations WHERE id = ? AND shared = 1').bind(u).first();
      if (!m) return [];
      const ok = await meOk(ctx);
      const { results } = await ctx.db.prepare(`SELECT o.id, o.lat, o.lng FROM locations o JOIN profiles p ON p.id = o.id
        WHERE o.shared = 1 AND (o.id = ? OR (? AND p.verified = 1 AND p.suspended = 0 AND NOT ${BLOCKED('p.id')}))`).bind(u, ok ? 1 : 0, u, u).all();
      const r = (d) => (d * Math.PI) / 180;
      return results.map((o) => {
        if (o.id === u) return { id: o.id, km: 0 };
        const h = Math.sin(r(o.lat - m.lat) / 2) ** 2 + Math.cos(r(m.lat)) * Math.cos(r(o.lat)) * Math.sin(r(o.lng - m.lng) / 2) ** 2;
        return { id: o.id, km: Math.max(1, Math.round(12742 * Math.asin(Math.min(1, Math.sqrt(h))))) };
      });
    },

    // Deletes the member, their files and their data. Reports others made about them are kept, unlinked.
    async delete_account(ctx) {
      const u = need(ctx);
      if (await ctx.db.prepare('SELECT 1 FROM profiles WHERE id = ? AND suspended = 1').bind(u).first()) fail('This account is suspended. Email us to delete it.');
      const mine = "(SELECT id FROM tasks WHERE member = ?)";
      await ctx.db.batch([
        ctx.db.prepare('UPDATE reports SET target = NULL WHERE target = ?').bind(u),
        ctx.db.prepare('DELETE FROM reports WHERE reporter = ?').bind(u),
        ctx.db.prepare(`UPDATE reports SET task_id = NULL WHERE task_id IN ${mine}`).bind(u),
        ctx.db.prepare(`DELETE FROM reviews WHERE from_id = ? OR to_id = ? OR task_id IN ${mine}`).bind(u, u, u),
        ctx.db.prepare(`DELETE FROM panics WHERE user_id = ? OR task_id IN ${mine}`).bind(u, u),
        ctx.db.prepare('DELETE FROM payments WHERE payer = ?').bind(u),
        ctx.db.prepare('DELETE FROM messages WHERE sender = ?').bind(u),
        ctx.db.prepare('UPDATE tasks SET requested = NULL WHERE requested = ?').bind(u),
        ctx.db.prepare("UPDATE tasks SET concierge = NULL, status = CASE WHEN status = 'accepted' THEN 'open' WHEN status IN ('paid','started','done') THEN 'disputed' ELSE status END WHERE concierge = ?").bind(u),
        ctx.db.prepare('DELETE FROM tasks WHERE member = ?').bind(u),
        ctx.db.prepare("DELETE FROM _file_chunks WHERE bucket IN ('photos','ids','media') AND path LIKE ?").bind(`${u}/%`),
        ctx.db.prepare("DELETE FROM _files WHERE bucket IN ('photos','ids','media') AND path LIKE ?").bind(`${u}/%`),
        ctx.db.prepare('DELETE FROM auth_users WHERE id = ?').bind(u), // profile and the rest go with it
      ]);
      ctx.jar?.delete(config.cookie);
    },
  },
};

// Paystack: called by the payment webhook only. Safe to run twice.
export async function applyPayment(db, ref, kobo) {
  const p = await db.prepare("UPDATE payments SET status = 'paid' WHERE reference = ? AND status = 'pending' AND amount * 100 = ? RETURNING *").bind(ref, kobo).first();
  if (!p) {
    const s = await db.prepare("UPDATE sales SET status = 'paid' WHERE reference = ? AND status = 'pending' AND amount * 100 = ? RETURNING *").bind(ref, kobo).first();
    if (s?.kind === 'unlock' && s.payer) await db.prepare('INSERT OR IGNORE INTO unlocks (member, post_id) SELECT ?, id FROM posts WHERE id = ?').bind(s.payer, s.item).run();
    if (s?.kind === 'dm') await db.prepare('UPDATE dms SET paid = 1 WHERE id = ? AND member = ?').bind(s.item, s.payer).run();
    return;
  }
  if (p.kind === 'task') {
    const t = await db.prepare("UPDATE tasks SET status = 'paid' WHERE id = ? AND status = 'accepted' RETURNING id").bind(+p.target).first();
    if (!t) await db.prepare("UPDATE payments SET status = 'refund_due' WHERE reference = ?").bind(ref).run();
  } else if (p.kind === 'subscription') {
    const s = await db.prepare('SELECT until FROM subscriptions WHERE member = ? AND creator = ?').bind(p.payer, p.target).first();
    await db.prepare('INSERT INTO subscriptions (member, creator, until) VALUES (?, ?, ?) ON CONFLICT (member, creator) DO UPDATE SET until = excluded.until').bind(p.payer, p.target, daysFrom(s?.until, 30)).run();
  } else if (p.kind === 'creator_fee') {
    const c = await db.prepare('SELECT creator_paid_until FROM profiles WHERE id = ?').bind(p.payer).first();
    await db.prepare('UPDATE profiles SET creator_paid_until = ? WHERE id = ?').bind(daysFrom(c?.creator_paid_until, 30), p.payer).run();
  }
}

export const engine = createEngine(config);

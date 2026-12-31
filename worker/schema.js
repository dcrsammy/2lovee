// 2lovee tables in Cloudflare D1 (SQLite), made automatically on first use. Same shape as the
// old Supabase schema in supabase/ (kept for reference). auth_users is the login table.
export const schema = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY REFERENCES auth_users (id) ON DELETE CASCADE,
  name TEXT NOT NULL, bio TEXT DEFAULT '', area TEXT DEFAULT '', photo_url TEXT,
  age INTEGER NOT NULL CHECK (age >= 18),
  verified INTEGER NOT NULL DEFAULT 0, is_creator INTEGER NOT NULL DEFAULT 0,
  is_concierge INTEGER NOT NULL DEFAULT 0, is_admin INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0, creator_paid_until TEXT,
  price INTEGER NOT NULL DEFAULT 1000 CHECK (price BETWEEN 100 AND 500000), category TEXT DEFAULT '',
  subaccount TEXT, gender TEXT CHECK (gender IN ('woman', 'man')),
  looking_for TEXT, interests TEXT, paused INTEGER NOT NULL DEFAULT 0, cover_url TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS private (
  id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
  dob TEXT NOT NULL,
  wants_creator INTEGER DEFAULT 0, wants_concierge INTEGER DEFAULT 0,
  id_path TEXT, selfie_path TEXT, contact_phone TEXT,
  status TEXT NOT NULL DEFAULT 'none' CHECK (status IN ('none','pending','approved','rejected')), reason TEXT,
  age_min INTEGER NOT NULL DEFAULT 18 CHECK (age_min BETWEEN 18 AND 99),
  age_max INTEGER NOT NULL DEFAULT 99 CHECK (age_max BETWEEN 18 AND 99),
  pose TEXT, seek TEXT CHECK (seek IN ('men','women','both')),
  max_km INTEGER
);
CREATE TABLE IF NOT EXISTS swipes (
  from_id TEXT REFERENCES profiles (id) ON DELETE CASCADE, to_id TEXT REFERENCES profiles (id) ON DELETE CASCADE,
  kind TEXT CHECK (kind IN ('date','creator')), liked INTEGER NOT NULL,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), PRIMARY KEY (from_id, to_id, kind)
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  a TEXT REFERENCES profiles (id) ON DELETE CASCADE, b TEXT REFERENCES profiles (id) ON DELETE CASCADE,
  ended_at TEXT, UNIQUE (a, b)
);
CREATE TABLE IF NOT EXISTS blocks (
  blocker TEXT REFERENCES profiles (id) ON DELETE CASCADE, blocked TEXT REFERENCES profiles (id) ON DELETE CASCADE,
  PRIMARY KEY (blocker, blocked)
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member TEXT NOT NULL REFERENCES profiles (id), requested TEXT REFERENCES profiles (id), concierge TEXT REFERENCES profiles (id),
  title TEXT NOT NULL, place TEXT NOT NULL, at TEXT NOT NULL, budget INTEGER NOT NULL CHECK (budget >= 500), category TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('held','open','accepted','paid','started','done','confirmed','cancelled','disputed')),
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER REFERENCES matches (id) ON DELETE CASCADE,
  task_id INTEGER REFERENCES tasks (id) ON DELETE CASCADE,
  sender TEXT NOT NULL REFERENCES profiles (id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((match_id IS NULL) <> (task_id IS NULL))
);
CREATE INDEX IF NOT EXISTS messages_match_idx ON messages (match_id, id);
CREATE INDEX IF NOT EXISTS messages_task_idx ON messages (task_id, id);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  creator TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  body TEXT NOT NULL, media_path TEXT, free INTEGER NOT NULL DEFAULT 0, removed INTEGER NOT NULL DEFAULT 0, price INTEGER,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS subscriptions (
  member TEXT REFERENCES profiles (id) ON DELETE CASCADE, creator TEXT REFERENCES profiles (id) ON DELETE CASCADE,
  until TEXT NOT NULL, PRIMARY KEY (member, creator)
);
CREATE TABLE IF NOT EXISTS reviews (
  task_id INTEGER REFERENCES tasks (id), from_id TEXT REFERENCES profiles (id), to_id TEXT REFERENCES profiles (id),
  stars INTEGER CHECK (stars BETWEEN 1 AND 5), PRIMARY KEY (task_id, from_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter TEXT REFERENCES profiles (id), target TEXT REFERENCES profiles (id), task_id INTEGER REFERENCES tasks (id), post_id INTEGER,
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', resolution TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS panics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES profiles (id), task_id INTEGER REFERENCES tasks (id), lat REAL, lng REAL,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS payments (
  reference TEXT PRIMARY KEY, payer TEXT REFERENCES profiles (id),
  kind TEXT CHECK (kind IN ('subscription','task','creator_fee')), target TEXT, amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE, url TEXT NOT NULL,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
  lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90), lng REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  shared INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- one-off payments to a creator: a tip, unlocking one post, or unlocking one paid message
CREATE TABLE IF NOT EXISTS sales (
  reference TEXT PRIMARY KEY, payer TEXT REFERENCES profiles (id) ON DELETE SET NULL, creator TEXT REFERENCES profiles (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('tip', 'unlock', 'dm')), item INTEGER,
  amount INTEGER NOT NULL CHECK (amount BETWEEN 100 AND 500000), status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS unlocks (
  member TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  PRIMARY KEY (member, post_id)
);
-- a subscriber's private chat with a creator; the creator can put a price on a message
CREATE TABLE IF NOT EXISTS dms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  creator TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE, member TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  sender TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', media_path TEXT, price INTEGER, paid INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS dms_pair_idx ON dms (creator, member, id);
CREATE INDEX IF NOT EXISTS posts_creator_idx ON posts (creator, id);
-- lookups the app makes often (subscriber counts, picture checks, inboxes, dashboards)
CREATE INDEX IF NOT EXISTS subs_creator_idx ON subscriptions (creator, until);
CREATE INDEX IF NOT EXISTS posts_media_idx ON posts (media_path);
CREATE INDEX IF NOT EXISTS dms_member_idx ON dms (member, id);
CREATE INDEX IF NOT EXISTS dms_media_idx ON dms (media_path);
CREATE INDEX IF NOT EXISTS sales_creator_idx ON sales (creator, status);
CREATE INDEX IF NOT EXISTS payments_target_idx ON payments (kind, target);
CREATE INDEX IF NOT EXISTS photos_user_idx ON photos (user_id);
CREATE INDEX IF NOT EXISTS matches_b_idx ON matches (b);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks (status);
CREATE INDEX IF NOT EXISTS reports_status_idx ON reports (status);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS push_subs_user_idx ON push_subs (user_id);
CREATE TABLE IF NOT EXISTS push_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL, tag TEXT NOT NULL, url TEXT NOT NULL DEFAULT '/',
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS push_notes_user_idx ON push_notes (user_id, id);
`;

// Added after the first launch. A database made before these columns existed gets them here;
// a new database already has them from the tables above, so these are skipped.
export const migrations = [
  "ALTER TABLE profiles ADD COLUMN looking_for TEXT",
  "ALTER TABLE profiles ADD COLUMN interests TEXT",
  "ALTER TABLE profiles ADD COLUMN paused INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE private ADD COLUMN max_km INTEGER",
  "ALTER TABLE profiles ADD COLUMN cover_url TEXT",
  "ALTER TABLE posts ADD COLUMN free INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE posts ADD COLUMN removed INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE reports ADD COLUMN post_id INTEGER",
  "ALTER TABLE posts ADD COLUMN price INTEGER",
  "ALTER TABLE tasks ADD COLUMN category TEXT",
];

# 2lovee

React + Vite web app (installable), on Cloudflare Workers with a D1 database (accounts, profiles, chat, files), Paystack payments. Everything runs on Cloudflare's free plan.

## Set up (in order)
1. `npm install`. For sample data with no server: `VITE_DEMO=1 npm run dev`.
2. Live locally: `npm run build && npx wrangler dev` (API and database on port 8787), then `npm run dev` in another terminal (it passes `/api` calls to wrangler).
3. Deploy: Cloudflare dashboard > Workers & Pages > Create > Import a repository > this repo, build command `npm run build`, deploy command `npx wrangler deploy`. The D1 database `2lovee` is created and linked on the first deploy; the tables are made on the first visit.
4. In the Worker's settings add `ADMIN_EMAIL` (your email). Sign up with that email and finish onboarding: that account is the admin, already verified.
5. Email (recommended before launch). Resend only sends to other people from a domain you own and have verified there (not workers.dev). In Resend: add the domain, add the DNS records it shows, wait for Verified, then create an API key with Sending access. In the Worker: secret `RESEND_API_KEY`, variable `MAIL_FROM` like `2lovee <no-reply@your-domain>`. Old note: a free Resend account, then the secret `RESEND_API_KEY` and the variable `MAIL_FROM`. That turns on email confirmation for new accounts and "Forgot password". Without it, accounts work without confirming the email and password resets aren't available.
6. Payments (use Paystack TEST keys first):
   - Secrets: `PAYSTACK_SECRET_KEY`; variables: `APP_URL=https://your-site`, `CREATOR_FEE=2000`
   - In Paystack, set the webhook URL to `https://your-site/api/paystack-webhook`
   - For each creator and concierge, create a Paystack subaccount (their bank account, your commission %) and add its code in the Admin tab.

## Moving the old data from Supabase
With the Supabase project restored, and after opening the new site once:
```
SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_KEY=<service role key> \
  node scripts/import-to-d1.mjs > import.sql
npx wrangler d1 execute 2lovee --remote --file import.sql
```
It copies every table, the member accounts and all files (photos, selfies, creator media). Passwords can't be copied, so members sign up again with the same email and confirm it (step 5) to keep their account.

## How it fits together
- `worker/config.js`: who may read or change each table (the old row level security), and the old SQL functions (`swipe`, `feed`, `post_task`, `task_action`, ...) under the same names.
- `worker/index.js`: the Worker. Serves the app, the database API, files, email links, `pay` and the Paystack webhook.
- `src/d1.js`: the browser client the app uses (same calls as Supabase's). New chat messages are checked every few seconds instead of being pushed.

## Launch must-haves (Dec 30 branch `launch-must-haves`)
- Inbox: new matches first, then chats by latest message, times, unread dots per chat; chat shows day and time lines; sending to an ended chat says so.
- Report with a reason list (fake profile, asking for money, harassment, unwanted sexual content, looks under 18, other) and an optional note.
- Blocked list with Unblock, Pause my profile, Looking for and up to 5 interests (shown on cards).
- A step-by-step verification screen for new members that updates itself while the selfie waits; admins get a dot on Admin when selfies wait.
- Speed: polling stops while the app is in the background; Discover keeps its last list while it refreshes; photos are cached at Cloudflare's edge on a custom domain.
- New columns (`looking_for`, `interests`, `paused`) are added to the live database automatically on first use (`migrations` in `worker/schema.js`).

## Push alerts
New matches and messages wake members' phones through browser push (`worker/push.js`, `public/sw.js`). Nothing to set up: the Worker makes its own VAPID key pair on first use and keeps it in D1. Pushes carry no text; the service worker asks `/api/d1/rpc/push_latest` what to show, and alerts name who matched or messaged, never what they wrote. Messages in the same chat within a minute buzz once. Members turn alerts on after their first match, from a prompt in Messages, or in Profile. On iPhone it works once 2lovee is added to the Home Screen (iOS 16.4 or later).

## Creators
OnlyFans-style creator pages, minus porn (`src/creators.jsx`). There are no word filters or automatic blocking anywhere in Creators or chats: the line is the creator rules (no full nudity or sexual acts), enforced by member reports and admin takedown. Any verified member can become a creator after agreeing to the creator rules. A creator page has a cover, avatar, bio, subscriber count, Subscribe button (monthly price) and Tip, with Posts and Media tabs. Posts are free or subscriber-only; a subscriber-only post can also carry an unlock price for non-subscribers. Locked posts reach the browser with no text and no picture path, and the picture itself is refused unless the viewer subscribed or bought it. Subscribers can chat with the creator under Creators > Chats, and the creator can put a price on a message or photo. Listed creators carry a Creator badge in Discover.

Money (Paystack, test key until you switch): subscriptions (30 days, no auto-renew), tips, unlocks and paid messages go through `/api/fn/pay` to the creator's Paystack subaccount. The platform share is set on each subaccount in Paystack (default shown in the dashboard is 20%, change with the `PLATFORM_CUT` variable so the dashboard matches). Creators also pay a monthly listing fee (`CREATOR_FEE`, default ₦2,000) to show in Explore and post; admins are exempt so you can test. Add each creator's subaccount code (ACCT_...) in Admin.

Safety: members report a post from its Report button; the report lands in Admin with the post, where you take it down or put it back. Creator rules are in the Terms.

## Concierge
A services marketplace (`src/market.jsx`). Members post a task with a category (bookings and reservations, errands and shopping, deliveries and pickups, events and experiences, travel and airport, home help, personal assistant, special request), place, time and budget, or swipe through concierges and request one. Concierges accept, the member pays through Paystack (split to the concierge's subaccount, 2lovee keeps the `PLATFORM_CUT` share), and the task goes Accepted, Paid, Working, Done, Confirmed, with chat, Share location, Panic, Complain and ratings. It is for assistance only: there is no companionship or meetup category, and the rules say so. Nothing filters words; members report a task and admins take it down (it waits in Held tasks until put back). Members ask to become a concierge in Concierge, or tick it at sign-up, and you approve them in Admin.

## What is not built yet
- Automatic ID checks. You approve ID and selfie by hand in the Admin tab.
- Phone OTP. Sign-in is by email; phone needs a paid SMS provider.
- Holding money until a job is done. Paystack splits it at payment time. Refunds are done by hand in the Paystack dashboard.
- Auto-renewing subscriptions (each payment buys 30 days), boosts, premium tier. Video posts.
- SMS alerts. A panic alert only shows in the Admin tab: nobody is paged.
- Image scanning, chat photos and voice notes.
- Terms and privacy policy text. Get these written before real users upload IDs.

## Soft launch
Set `VITE_CONTACT` in `.env`. Creators and Concierge show "Coming soon" to everyone but admins, unless `VITE_ALL=1`.

The old Supabase SQL and its tests are kept in `supabase/` and `test/` for reference.

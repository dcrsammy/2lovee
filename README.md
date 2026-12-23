# 2lovee

React + Vite web app (installable), Supabase backend, Paystack payments.

## Set up (in order)
1. Create a Supabase project. SQL Editor: run `supabase/schema.sql` once.
2. Without keys the app runs in demo mode with sample data. `cp .env.example .env` and paste the project URL and anon key.
3. `npm install && npm run dev`
4. Sign up in the app, then make yourself admin in the SQL Editor:
   `update profiles set is_admin=true, verified=true where id=(select id from auth.users where email='YOU@EMAIL');`
5. Payments (use Paystack TEST keys first):
   - `supabase functions deploy pay`
   - `supabase functions deploy paystack-webhook --no-verify-jwt`
   - `supabase secrets set PAYSTACK_SECRET_KEY=sk_test_xxx APP_URL=https://your-site CREATOR_FEE=2000`
   - In Paystack, set the webhook URL to `https://PROJECT.supabase.co/functions/v1/paystack-webhook`
   - For each creator and concierge, create a Paystack subaccount (their bank account, your commission %) and add its code in the Admin tab.
6. Deploy: `npm run build`, then upload `dist/` to Cloudflare. Add that URL in Supabase Auth settings.

## What is not built yet
- Automatic ID checks. You approve ID and selfie by hand in the Admin tab.
- Phone OTP. Sign-in is by email; phone needs a paid SMS provider.
- Holding money until a job is done. Paystack splits it at payment time. Refunds are done by hand in the Paystack dashboard.
- Auto-renewing subscriptions (each payment buys 30 days), tips, boosts, premium tier.
- Push, SMS and email alerts. A panic alert only shows in the Admin tab: nobody is paged.
- Image scanning, chat photos and voice notes.
- Terms and privacy policy text. Get these written before real users upload IDs.

## Database tests
`test/stub.sql`, then `supabase/schema.sql`, then `test/rls.sql`, on an empty local Postgres 16.

## Soft launch
Run `supabase/schema.sql`, then `supabase/launch-lock.sql`, then `supabase/location.sql`, then `supabase/delete.sql`, then `supabase/v2.sql`. Set `VITE_CONTACT` in `.env`. Creators and Concierge show "Coming soon" unless `VITE_ALL=1`.

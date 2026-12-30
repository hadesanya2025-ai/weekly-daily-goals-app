# Weekly → Daily Goals

A planner that turns ideas into weekly goals and daily tasks: Today, Routine, Plan Day, This Week, Capture and Rank, with limits on how much you take on, a carry-over rule, CSV import and reminders.

## Run

```bash
npm install
npm run dev     # http://localhost:5180 (also on your LAN, so you can open it on your phone)
npm test        # business rules, CSV import, sync merge, database and reminder timing
npm run build   # production build in dist/
```

Without a `.env.local` the app runs on this device only, exactly as before. Sync and push switch on once the Supabase steps below are done.

## Importing from a spreadsheet

In Settings → Data, import CSV files in this order: Ideas, This Week, Daily, Routine. `src/domain/fixtures/` has a made-up example of each, showing the headers the importer reads.

- "BusinessPipeline" maps to a project called "Business ideas", if you have one.
- Goals keep their "G1:" codes; Daily tasks link to goals by those codes, and "Habit" / "Review" rows become habits and the review.
- The Routine grid becomes routine items; ticked days import as done.
- Each goal links to its source idea by matching words.

## How it's built

- React + TypeScript + Vite, installable as a PWA (manifest + service worker, offline after first load in a production build).
- **Local-first:** data lives in the browser's localStorage, so the app works offline. When signed in, `src/sync/` uploads edits to Supabase and pulls other devices' changes (on open, every minute, and straight away via realtime). Settings → Export still backs everything up as CSV.
- All spec rules live in `src/domain/` as pure functions (`rules.ts`, `actions.ts`), covered by `rules.test.ts`. The UI only calls them.

| Rule | Where |
| --- | --- |
| Score = I × C × E, ties by project priority then age | `rules.ts` `score`, `rankIdeas` |
| Max 3 active goals, 4th forces a swap | `actions.ts` `commitGoal` |
| Goal needs outcome, next action, done when | `rules.ts` `validateGoal` |
| Tasks 60 min or less, max 3 goal tasks a day (habits exempt) | `validateTask`, `addTask` |
| Carry once, then split / re-scope / drop | `carryTask`, `splitTask`, `rescopeTask` |
| At risk: nothing done by end of Thursday, or 2 carried tasks | `isAtRisk` |
| Weeks Mon–Sun, Europe/London; closed weeks read-only | `weekStart`, `closeWeek` |

## Not in this MVP yet

- **Phase 2:** Review screen with time-by-project split, parking suggestions.
- **Swipe gestures:** Today uses a `···` menu for carry / re-scope / drop instead.

## Sync and push reminders (Supabase)

### How it works

- **One account, many devices.** Sign in with a code sent by email (magic link). Every table is private to you through row-level security.
- **Merging:** each field keeps the newest edit (by the device clock), so editing a task's title on your phone and its time on your laptop keeps both. Deletes sync too.
- **Ticks are safe:** a sync never un-ticks something you ticked elsewhere; an untick only removes the tick that device had seen.
- **First sign-in on a device:** if the account is empty, this device's data uploads. If both hold data, you choose "Keep both" or "Use account data".
- **Reminders:** an Edge Function (`supabase/functions/send-reminders`) runs every 5 minutes and sends each enabled reminder once a day at its London time, up to 30 minutes late. "Plan the day" is skipped when tasks are already planned; the weekly plan goes out on Sundays only. Devices without push keep the in-app reminders.

### Setup (about 20 minutes, once)

You need a free Supabase account and somewhere to host the built app over HTTPS (your phone can only install the app and receive push from an HTTPS address).

1. **Create the project** at supabase.com. Pick the London region.
2. **Create the tables:** in the SQL editor, paste and run every file in `supabase/migrations/`, in filename order.
3. **Make the keys:**
   ```bash
   node scripts/vapid.mjs
   ```
   It prints `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `CRON_SECRET`. Keep the private key and the secret out of the app and out of git.
4. **Point the app at the project:** copy `.env.example` to `.env.local` and fill in the project URL and anon (publishable) key from Project Settings → API, plus `VITE_VAPID_PUBLIC_KEY`.
5. **Deploy the reminder function:**
   ```bash
   npx supabase login
   ```
   ```bash
   npx supabase link --project-ref YOUR-PROJECT-REF
   ```
   ```bash
   npx supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... CRON_SECRET=... VAPID_SUBJECT=mailto:you@example.com
   ```
   ```bash
   npx supabase functions deploy send-reminders
   ```
6. **Schedule it:** fill the two placeholders in `supabase/cron.sql` and run it in the SQL editor.
7. **Set up sign-in** (Authentication in the dashboard):
   - URL Configuration: set Site URL to your hosted app's address, and add it plus `http://localhost:5180` and `http://localhost:4173` to Redirect URLs.
   - Email Templates → Magic Link: add `Your code: {{ .Token }}` to the message. The installed iPhone app can't open the emailed link itself, so you type the code instead.
8. **Host the app:** `npm run build`, then put `dist/` on any static host (Netlify, Vercel or Cloudflare Pages all work). Set the three `VITE_` variables in the host's build settings if it builds for you.
9. **Sign in on each device:** open the hosted address, Settings → Account and sync → Send link. On iPhone, first Share → Add to Home Screen and open the app from there.
10. **Turn on push** on each device in the same card, then press "Send a test".
11. **Lock it down:** once you've signed in, turn off "Allow new users to sign up" (Authentication → Sign In / Providers), so the project only ever has your account.

Push needs the built app: the dev server has no service worker. To try it locally, run `npm run build` and then `npm run preview` (http://localhost:4173).

### Known limits

- Edits merge by device clock, so a device whose clock is far off can lose a same-field race. Phones and laptops on automatic time are fine.
- iPhone push needs iOS 16.4 or later and the app added to the Home Screen.

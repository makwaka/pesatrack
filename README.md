# PesaTrack

Track your money. Build your future.

## Run it

```powershell
npm install
```

```powershell
npm run dev
```

Open the address it prints.

- **Try the demo** opens 14 months of made-up records. It runs in memory only, apart from your own records, and is gone when you leave or reload. It works in production builds too.
- **Open on-device preview** runs the whole app with no account, starting empty. It keeps data in this browser, unencrypted, so use made-up figures. It does not exist in production builds.

## Connect Supabase (for real records)

1. Create a project at supabase.com.
2. In its SQL Editor, run the files in `supabase/migrations` one at a time, in number order. If you ran some of them before, run only the new ones (`0006_everyday.sql` adds budgets, goals, repeating items, history and reports; `0007_analytics.sql` adds saved plans, targets and rental details; `0008_files_imports_reminders.sql` adds documents, imports, reminders and sign-in codes, and creates the private `documents` bucket).
3. In Authentication, URL Configuration, set the Site URL to the address you open the app at.
4. Copy `.env.example` to `.env.local` and fill in the project URL and **publishable** key. Never use the secret key here.
5. Restart `npm run dev`. The sign-in form appears.

Supabase's built-in email only reaches members of your Supabase team, so set up custom SMTP before anyone else signs up.

## Put it online

Installing the app, offline entry and phone notifications need the built version on an HTTPS address.

1. Run `npm run build`. The `dist` folder is a plain website, so any static host works.
2. Set the host to answer unknown addresses with `index.html`.
3. Set the host not to cache `sw.js` and `index.html` for long, or updates arrive late.
4. Add the new address in Supabase under Authentication, URL Configuration.

### GitHub Pages

The public copy is at https://makwaka.github.io/pesatrack/. It is served from the `gh-pages` branch, which holds only built files.

1. Run `npm run build:pages`. It builds for the `/pesatrack/` address.
2. Replace the contents of the `gh-pages` branch with the contents of `dist` and push it.

To open sign-in there, put the project URL and publishable key in `.env.pages` (same two lines as `.env.example`), build and publish again, and set the address above as the Site URL in Supabase. Without them, only the demo works.

## Two-factor sign-in

Turn it on in the app under Settings. The database enforces it: once it is on, a password alone reads and saves nothing. Add a second device as a spare. If every device is lost, open Authentication, Users in Supabase, choose the user and remove the factor.

## Email and phone reminders (optional)

These come from a small sender that runs in your Supabase project every 15 minutes. Until it is set up, the Notifications page says so. It writes only to the person's own sign-in email and their own devices, at most once a day, and never includes amounts. Names, such as a borrower's, can appear and do pass through the email service.

1. For email, make an account at resend.com, verify a domain you own and create an API key. Leave the email secrets out if you want phone notifications only.
2. For phone notifications, make a key pair. Leave the VAPID secrets out if you want email only.

```powershell
npx web-push generate-vapid-keys
```

3. In Supabase, open Edge Functions, Secrets, and add these. Never put them in the app's `.env` files.

| Secret | What it is |
| --- | --- |
| `REMINDER_SECRET` | A long random text you make up, at least 24 characters |
| `APP_URL` | The address the app is hosted at |
| `RESEND_API_KEY` | From step 1 |
| `REMINDER_FROM` | For example `PesaTrack <reminders@your-domain>` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | From step 2 |
| `VAPID_SUBJECT` | `mailto:` followed by an address the push services can reach you at |

4. Deploy the sender.

```powershell
npx supabase functions deploy send-reminders --use-api --project-ref YOUR-PROJECT-REF
```

5. Fill in the two values in `supabase/setup/reminder-schedule.sql` and run it in the SQL Editor.
6. In the app, open Notifications, turn on what you want and press **Send me a test**.

After changing anything in `server` or the reminder rules in `src/lib`, run `npm run build:reminders` and deploy again.

## Good to know

- Items set to record themselves are recorded the next time you open the app, dated the day they were due. Nothing runs while it is closed, and no real money is ever moved.
- Reminders appear inside the app, and as browser pop-ups while a tab is open if you allow them. Reminders that arrive while it is closed need the sender above.
- Offline entry covers expenses, income, transfers and money added to investments. Entries wait on the device, encrypted, until you are signed in with a connection. Only the PIN reads them, so a forgotten PIN loses what is still waiting. Balances and past records are never kept on the device.
- Imports read Excel and CSV files, on your device. PDF statements cannot be read. Nothing is saved before you review it, and an import can be undone.
- **Download my data** lists your documents but does not contain the files. Download those from the Documents page.
- PDF files use a built-in font for Western European letters. Accents outside that set are dropped, and other scripts show as "?". Excel and CSV keep every character.

## How it is built

- `supabase/migrations`: the ledger and every rule about money. Once these are applied to a real project, change them only by adding a new numbered file.
- `src/lib/forms.ts`: every form in the app, as data.
- `src/lib/backend.ts`: the two ways to reach the database (Supabase, or the preview).
- `src/lib/debt.ts`: repayment schedules and payoff plans. `src/lib/demo.ts`: the demo records, built around today's date.
- `src/lib/plan.ts`: goal, budget and income sums. `src/lib/agenda.ts`: what the calendar and notifications show. `src/lib/reports.ts`: the 22 reports. `src/lib/export.ts`: PDF, Excel and CSV files, made in the browser.
- `src/lib/importer.ts`: reading statements. `src/lib/files.ts`: checking and storing documents. `src/lib/vault.ts`: the encrypted offline entries. `src/sw.ts`: opens the app offline and shows push notifications.
- `server`: the reminder sender. `supabase/functions/send-reminders/index.js` is built from it.
- `tests/accuracy.test.ts`: the 12 required scenarios. `tests/edge.test.ts`: security, history, lending, currency. `tests/debts-assets.test.ts`, `tests/debt-maths.test.ts`, `tests/demo.test.ts`: debts, assets, dashboard figures and the demo. `tests/analytics.test.ts`, `tests/insights.test.ts`: returns, projections, independence, emergency fund, allocation, rent, ratios, insights, alerts and the monthly review. `tests/everyday.test.ts`, `tests/planning.test.ts`, `tests/reports.test.ts`: budgets, goals, repeating items, history, calendar, notifications, and every report in every file type. `tests/files-imports.test.ts`, `tests/importer.test.ts`, `tests/reminders.test.ts`, `tests/vault.test.ts`: documents, imports, sign-in codes, the sender and offline entries.
- `tests/fake-supabase.mjs`: a local stand-in used to check sign-in, codes and documents. Run it, then `npm run dev -- --mode signin --port 5174`.

```powershell
npm test
```

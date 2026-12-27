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
2. In its SQL Editor, run the files in `supabase/migrations` one at a time, in number order. If you ran some of them before, run only the new ones (`0006_everyday.sql` adds budgets, goals, repeating items, history and reports; `0007_analytics.sql` adds saved plans, targets and rental details).
3. In Authentication, URL Configuration, set the Site URL to the address you open the app at.
4. Copy `.env.example` to `.env.local` and fill in the project URL and **publishable** key. Never use the secret key here.
5. Restart `npm run dev`. The sign-in form appears.

Supabase's built-in email only reaches members of your Supabase team, so set up custom SMTP before anyone else signs up.

## Good to know

- Items set to record themselves are recorded the next time you open the app, dated the day they were due. Nothing runs while it is closed, and no real money is ever moved.
- Reminders appear inside the app, and as browser pop-ups while a tab is open if you allow them. Email and phone reminders are not built.
- PDF files use a built-in font for Western European letters. Accents outside that set are dropped, and other scripts show as "?". Excel and CSV keep every character.

## How it is built

- `supabase/migrations`: the ledger and every rule about money. Once these are applied to a real project, change them only by adding a new numbered file.
- `src/lib/forms.ts`: every form in the app, as data.
- `src/lib/backend.ts`: the two ways to reach the database (Supabase, or the preview).
- `src/lib/debt.ts`: repayment schedules and payoff plans. `src/lib/demo.ts`: the demo records, built around today's date.
- `src/lib/plan.ts`: goal, budget and income sums. `src/lib/agenda.ts`: what the calendar and notifications show. `src/lib/reports.ts`: the 22 reports. `src/lib/export.ts`: PDF, Excel and CSV files, made in the browser.
- `tests/accuracy.test.ts`: the 12 required scenarios. `tests/edge.test.ts`: security, history, lending, currency. `tests/debts-assets.test.ts`, `tests/debt-maths.test.ts`, `tests/demo.test.ts`: debts, assets, dashboard figures and the demo. `tests/analytics.test.ts`, `tests/insights.test.ts`: returns, projections, independence, emergency fund, allocation, rent, ratios, insights, alerts and the monthly review. `tests/everyday.test.ts`, `tests/planning.test.ts`, `tests/reports.test.ts`: budgets, goals, repeating items, history, calendar, notifications, and every report in every file type.
- `tests/fake-supabase.mjs`: a local stand-in used to check sign-in. Run it, then `npm run dev -- --mode signin --port 5174`.

```powershell
npm test
```

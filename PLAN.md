# PesaTrack: build plan

**Track Your Money. Build Your Future.**

The brief says "WealthTrack" throughout. This plan uses **PesaTrack** everywhere. All 41 sections of the brief stay in scope. This document covers how they fit together, the order they get built in, and where I suggest something different from the brief.

---

## 1. The central idea: one ledger, everything else is a view

Every shilling lives in one double-entry ledger. Accounts, investments, loans, debts and assets each have a ledger account. No screen stores its own total.

| Ledger class | Examples | In net worth? |
|---|---|---|
| Asset | M-Pesa, bank, MMF, land, "John owes me" | Yes (+) |
| Liability | SACCO loan, mortgage, "I owe Mary" | Yes (−) |
| Income | Salary, interest, dividends, unrealised gains | Explains changes |
| Expense | Rent, fees, tax, loan interest, write-offs | Explains changes |
| Equity | Opening balances, untracked deposits, adjustments | Explains changes |

The database refuses any transaction whose entries do not sum to zero. That one rule delivers most of your 12 accounting rules:

| You do this | Entries | Net worth |
|---|---|---|
| Add 30,000 from bank to MMF | MMF +30,000 / Bank −30,000 | No change |
| MMF earns 5,000, retained | MMF +5,000 / Interest income 5,000 | +5,000 |
| Lend John 20,000 | John +20,000 / Bank −20,000 | No change |
| John repays 12,000 + 2,000 interest | Bank +14,000 / John −12,000 / Interest income 2,000 | +2,000 |
| Repay debt 10,000 + 1,000 interest | Debt −10,000 / Interest expense 1,000 / Bank −11,000 | −1,000 |
| Write off 10,000 | Loss 10,000 / Receivable −10,000 | −10,000 |

## 2. Rules for the hard cases

**Interest counted twice (Test 11).** A valuation is stored as a statement: "on 31 Dec this was worth 105,000". The gain is whatever the ledger does not already explain.
- Interest recorded first, then the valuation: the gain is 0.
- Valuation recorded first, then interest: the form asks "Is this already included in the current value?" If yes, 5,000 moves from *unrealised gain* to *interest*, and the value stays 105,000.
- A backdated contribution added later: the gain at the next valuation is recalculated. Account reconciliations work the same way.

**Edit and reverse (Test 12).** The original is voided and, for an edit, a replacement is posted on the correct date. Nothing is erased, and the audit trail shows before and after. History is worked out from the ledger by date, so past net worth corrects itself. Snapshots are only a cache, rebuilt from the earliest date affected.

**Preview before saving.** The preview runs the same database function as the save and then rolls back, so the two cannot disagree.

**Withdrawals.** Each withdrawal takes capital and earnings in proportion (average cost). If 100,000 is made up of 80,000 capital and 20,000 earnings, withdrawing 20,000 returns 16,000 capital and realises 4,000 of earnings.

**Interest not yet received.**
- Interest a borrower owes you is shown as "expected" and stays out of net worth until paid.
- Interest or penalties charged to you increase your debt as soon as you record them.

**Loan status.** Status is calculated, never typed in. A loan can be *Partially Repaid* and *Overdue* together. Each promised date is a new row, so earlier promises are never overwritten.

**Foreign currency.** Entries keep the original amount and the rate used. FX gain or loss is calculated from dated rates. If a rate is missing, the app asks for one.

**One home per item.** The brief lists some things in several places: land, gold and rentals as both investments and assets, bank savings as both accounts and investments. Each item is recorded once. Real Estate, Emergency Fund and Goals are views that link to it.

**Definitions**
- *Savings* = income − expenses.
- *Passive income* = confirmed interest, dividends, net rent and distributions. It excludes price gains.
- *Available cash* leaves out accounts you exclude, but net worth still includes them.

## 3. Architecture

```
React + TypeScript PWA
      |  every read and write is a named database function
      +-- Your real data:  Supabase (Postgres, Auth, private Storage)
      +-- Demo mode:       the same Postgres schema, in the browser's memory
```

- **Demo mode is a separate database** running the same code. It cannot mix with real records, and leaving it discards it.
- **Money** uses exact `numeric` columns, travels as text and is handled with decimal.js. JavaScript floating point never touches it.
- **Writes** go only through checked database functions. The app has no direct write access to the ledger.
- **Duplicates**: each form submission carries a unique ID, so a double tap or offline retry saves once.

| Need | Choice |
|---|---|
| App | React 19, Vite, TypeScript, Tailwind 4 |
| Charts | Recharts |
| Decimals / dates | decimal.js / date-fns, Africa/Nairobi default |
| Install and offline | vite-plugin-pwa |
| Excel, CSV, PDF | ExcelJS, plain CSV, generated PDF |
| Tests | Vitest with PGlite (embedded Postgres), plus browser checks |

**Already proven on this machine.** There is no Docker here, so Supabase cannot run locally. I tested embedded Postgres instead: a second user saw 0 of the first user's rows, direct ledger writes were refused, and an unbalanced transaction was rejected. It runs Postgres 19, so I will avoid features newer than your Supabase project's version.

## 4. Database

| Group | Tables |
|---|---|
| Core | `profiles`, `preferences`, `categories`, `ledger_accounts`, `transactions`, `ledger_entries`, `audit_log` |
| Money | `accounts`, `reconciliations`, `exchange_rates` |
| Investments | `investments`, `investment_units`, `valuations`, `earnings_details`, `interest_rates` |
| Lending | `people`, `loans`, `repayment_promises`, `loan_notes` |
| Debts | `liabilities`, `liability_terms` |
| Assets | `assets`, `properties`, `tenants`, `rent_charges` |
| Planning | `budgets`, `goals`, `goal_links`, `allocation_targets`, `scenarios` |
| Automation | `schedules`, `schedule_occurrences`, `reminders`, `notifications` |
| Records | `documents`, `document_links`, `import_batches`, `import_rows`, `net_worth_snapshots`, `manual_net_worth` |

**Difference from the brief.** It suggests separate tables for contributions, withdrawals, repayments, transfers, income and expenses. I would make those *types of transaction* in the one ledger. Separate tables would hold the same money twice, which the brief itself forbids. Every screen and report it asks for still exists.

## 5. Phases

Each phase ends with passing tests, a check on phone and desktop sizes, and something you can use.

### Phase 1: Core
1. **Ledger**: schema, security rules, posting functions. Tests 1–12 must pass before any screen is built.
2. **Shell**: sign-up, login, reset, navigation, light and dark, privacy eye, "+" button.
3. **Accounts and transactions**: deposits, transfers, fees, reconciliation, edit, reverse, audit trail.
4. **Investments**: create, **+ Add Money**, earnings, valuation, withdrawal, details page.
5. **Money Lent**: all loan actions, borrower profiles, extensions, WhatsApp/SMS message you review first.
6. **Money Borrowed and Assets**.
7. **Dashboard, onboarding, demo mode**.

*Moved earlier than the brief:* basic income and expense entry, because the ledger needs them; full data export, because you will have real data in the app; currency fields and mobile layout, because both are costly to add later.

### Phase 2: Everyday management
Income, expenses, budgets with 75/90/100% alerts, passive income, goals, net worth history and "what changed" breakdown, recurring items, calendar, in-app reminders, reports to PDF, Excel and CSV.

### Phase 3: Analytics
XIRR and time-weighted returns (or "Insufficient data"), comparisons, projections and What If, financial independence, emergency fund, allocation, real estate, ratios, monthly review, insights.

### Phase 4: Advanced
Documents, imports with preview and undo, exchange-rate service, push and email reminders, encrypted offline entry, two-factor login, PIN and biometric unlock, backup restore, performance.

**My rough working time:** about an hour for Phase 1 and two to three more for Phases 2–4, not counting your setup steps and reviews. This is an estimate.

## 6. Design

- Your navy and emerald palette, Plus Jakarta Sans, and the navy-to-emerald gradient on the net worth card only.
- **Contrast fix:** white text on #10B981 is hard to read, so buttons use your dark emerald #047857. Small green text uses a slightly darker green.
- Gains and losses always carry an arrow and a sign as well as colour.
- **Calmer first view:** the brief lists 19 cards, 12 charts and 10 sections. By default you see net worth, 8 cards, 4 charts, "Who owes me money?", investments and goals. The rest can be switched on in Customise.

## 7. How we will know it is right

- Your 12 scenarios and the extra list in section 40, as automated tests.
- Your sample dashboard becomes the demo data. I checked it and it adds up: 2.5M + 350K + 1.35M + 150K − 500K = **3,850,000**. The demo dashboard must show exactly that.
- Random sequences of transactions, checking that the ledger always balances and that reversing everything returns to the start.
- Tests in which one user tries to read and change another's records.

## 8. What I need from you

None of this blocks the start of Phase 1. The ledger, screens and demo mode can be built first. Real login and saved data cannot be verified until item 1 is done.

| # | What | When | Notes |
|---|---|---|---|
| 1 | Supabase project | During Phase 1 | You create it, then give me the project URL and *publishable* key. Never send the secret key or database password in chat. |
| 2 | Hosting, e.g. Vercel or Netlify | To install on your phone | Needs an HTTPS address |
| 3 | Email sender (SMTP) | Before anyone else signs up | Supabase's built-in email reaches only your project team, 2 messages an hour |
| 4 | Google login credentials | Optional | Google Cloud |
| 5 | Exchange-rate service | Phase 4, optional | Manual rates work without it |
| 6 | Sample M-Pesa and bank statements | Phase 4 | With personal details removed |

**Supabase Free or Pro**

| | Free | Pro (from $25/month) |
|---|---|---|
| Inactivity | Paused after about a week of low activity | Not paused |
| Automatic backups | Not something to rely on | Daily, kept 7 days |
| Database / files | 500 MB / 1 GB | 8 GB / 100 GB |
| Server-enforced session timeout | No | Yes |

Free is enough to build and try. For long-term financial records I would use Pro, or stay on Free and export regularly.

## 9. Limits to know now

- PesaTrack records money. It never moves it, and it never asks for PINs or banking passwords.
- There is no live M-Pesa or bank connection. You enter records or import statements.
- On iPhone, push notifications work only after the app is added to the Home Screen.
- PIN and biometrics lock the app on your device. Your login protects the data on the server.
- On the Free plan, automatic timeout is enforced by the app, not the server.
- Offline entry will require a PIN, because the PIN is what encrypts the waiting records.

## 10. Choices to confirm

I will use these unless you say otherwise:

1. **Withdrawals** take capital and earnings in proportion, not capital first.
2. **Unpaid interest owed to you** stays out of net worth until received.
3. **One ledger** replaces separate contribution, repayment and income tables.
4. **The simpler default dashboard**, with everything else available in Customise.

---

Sources for section 8: [Supabase pricing](https://supabase.com/pricing), [project pausing](https://supabase.com/kb/faqs/platform/free-project-pausing), [email limits](https://supabase.com/docs/guides/auth/auth-smtp), [sessions](https://supabase.com/docs/guides/auth/sessions)

var e=`-- PesaTrack schema. Every shilling lives in ledger_entries; nothing else stores a total.
create schema if not exists app;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  base_currency text not null default 'KES' check (base_currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'Africa/Nairobi',
  theme text not null default 'system' check (theme in ('system','light','dark')),
  hide_on_open boolean not null default false,
  created_at timestamptz not null default now()
);

-- One row per account, investment, loan, debt, asset or category.
create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  class text not null check (class in ('asset','liability','income','expense','equity')),
  kind text not null check (kind in ('cash','investment','receivable','payable','asset','category','equity')),
  code text,
  name text not null check (length(trim(name)) between 1 and 120),
  currency text check (currency ~ '^[A-Z]{3}$'),
  flow text not null default 'none' check (flow in ('none','active','passive','gain','spending','cost','loss')),
  archived_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, code),
  unique (id, user_id),
  check ((kind in ('category','equity')) = (currency is null))
);
create index on public.ledger_accounts (user_id, kind);

create table public.accounts (
  id uuid primary key, user_id uuid not null,
  category text not null, institution text, mask text check (length(mask) <= 8),
  color text not null default '#047857', icon text not null default 'wallet',
  spendable boolean not null default true, opened_on date, notes text,
  foreign key (id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create table public.investments (
  id uuid primary key, user_id uuid not null,
  category text not null, institution text, risk text, liquidity text,
  maturity_date date, lock_until date,
  interest_method text not null default 'compound' check (interest_method in ('simple','compound')),
  interest_frequency text, dividend_frequency text,
  day_count int not null default 365 check (day_count in (360,365)),
  tax_rate numeric(7,4) check (tax_rate between 0 and 100),
  target_amount numeric(20,4) check (target_amount >= 0),
  purpose text, notes text,
  foreign key (id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create table public.interest_rates (
  user_id uuid not null, investment_id uuid not null references public.investments(id) on delete cascade,
  effective_from date not null, annual_rate numeric(9,4) not null check (annual_rate between 0 and 1000),
  primary key (investment_id, effective_from)
);
create table public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  phone text, relationship text, notes text,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create table public.loans (
  id uuid primary key, user_id uuid not null, person_id uuid not null,
  purpose text not null, payment_method text, arrangement text,
  interest_type text not null default 'none' check (interest_type in ('none','fixed','percent_flat','percent_month','percent_year')),
  interest_value numeric(20,4) not null default 0 check (interest_value >= 0),
  collateral text, notes text,
  recovery text not null default 'expected' check (recovery in ('expected','uncertain','unlikely')),
  recoverable_pct numeric(5,2) not null default 100 check (recoverable_pct between 0 and 100),
  foreign key (id, user_id) references public.ledger_accounts (id, user_id) on delete cascade,
  foreign key (person_id, user_id) references public.people (id, user_id)
);
create index on public.loans (person_id);
-- Promises are only ever added, never changed.
create table public.repayment_promises (
  id bigint generated always as identity primary key,
  user_id uuid not null, loan_id uuid not null references public.loans(id) on delete cascade,
  promised_date date not null, agreed_on date not null, reason text, notes text,
  created_at timestamptz not null default now()
);
create index on public.repayment_promises (loan_id, id);
create table public.loan_notes (
  id bigint generated always as identity primary key,
  user_id uuid not null, loan_id uuid not null references public.loans(id) on delete cascade,
  body text not null check (length(trim(body)) > 0), created_at timestamptz not null default now()
);
create table public.liabilities (
  id uuid primary key, user_id uuid not null,
  category text not null, lender text not null, purpose text, due_date date, notes text,
  foreign key (id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create table public.exchange_rates (
  user_id uuid not null references auth.users(id) on delete cascade,
  currency text not null check (currency ~ '^[A-Z]{3}$'), rate_date date not null,
  rate numeric(20,8) not null check (rate > 0), source text not null default 'manual',
  updated_at timestamptz not null default now(),
  primary key (user_id, currency, rate_date)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  seq bigint generated by default as identity,
  type text not null, txn_date date not null,
  subject_id uuid, from_id uuid, to_id uuid,
  amount numeric(20,4) not null default 0, currency text, fee numeric(20,4) not null default 0,
  description text, reference text, notes text,
  payload jsonb not null,
  status text not null default 'posted' check (status in ('posted','void')),
  replaces uuid, void_reason text, voided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (subject_id, user_id) references public.ledger_accounts (id, user_id),
  foreign key (from_id, user_id) references public.ledger_accounts (id, user_id),
  foreign key (to_id, user_id) references public.ledger_accounts (id, user_id)
);
create index on public.transactions (user_id, status, txn_date, seq);
create index on public.transactions (subject_id);

create table public.ledger_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null, transaction_id uuid not null, ledger_account_id uuid not null,
  amount numeric(20,4) not null,       -- debit positive, in \`currency\`
  currency text not null,
  base_amount numeric(20,4) not null,  -- in the user's base currency, at the rate on the day
  units numeric(28,10),
  foreign key (transaction_id, user_id) references public.transactions (id, user_id) on delete cascade,
  foreign key (ledger_account_id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create index on public.ledger_entries (transaction_id);
create index on public.ledger_entries (ledger_account_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(), action text not null, entity_id uuid,
  before jsonb, after jsonb
);
create index on public.audit_log (user_id, entity_id);
-- Makes every save safe to retry: the same client_id never posts twice.
create table public.requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null, result jsonb not null, created_at timestamptz not null default now(),
  primary key (user_id, client_id)
);

create view public.live_entries with (security_invoker = true) as
  select e.*, t.txn_date, t.seq, t.type, t.subject_id
  from public.ledger_entries e join public.transactions t on t.id = e.transaction_id
  where t.status = 'posted';

-- The rule everything rests on: a transaction must sum to zero.
create function app.check_balanced() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare tid uuid := coalesce(new.transaction_id, old.transaction_id); s numeric;
begin
  select coalesce(sum(base_amount),0) into s from ledger_entries where transaction_id = tid;
  if s <> 0 then raise exception 'Unbalanced transaction % (off by %)', tid, s; end if;
  return null;
end $$;
create constraint trigger ledger_balanced after insert or update or delete on public.ledger_entries
  deferrable initially deferred for each row execute function app.check_balanced();

-- Clients may read their own rows and write nothing directly.
do $$ declare t text; begin
  foreach t in array array['profiles','ledger_accounts','accounts','investments','interest_rates','people','loans',
    'repayment_promises','loan_notes','liabilities','exchange_rates','transactions','ledger_entries','audit_log','requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  revoke all on public.live_entries from public, anon, authenticated;
  grant select on public.live_entries to authenticated;
end $$;
`;export{e as default};
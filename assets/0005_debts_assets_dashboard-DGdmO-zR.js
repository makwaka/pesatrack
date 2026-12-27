var e=`-- Debts in full, assets, dashboard data. Extends the engine by wrapping it, so 0001-0004 stay as applied.
alter table public.profiles add column dashboard jsonb, add column onboarded_at timestamptz, add column net_worth_target numeric(20,4) check (net_worth_target > 0);
alter table public.liabilities
  add column contact text,
  add column interest_type text not null default 'none' check (interest_type in ('none','fixed','percent_flat','percent_month','percent_year')),
  add column interest_value numeric(20,4) not null default 0 check (interest_value >= 0),
  add column frequency text not null default 'once' check (frequency in ('once','weekly','fortnightly','monthly','quarterly','yearly')),
  add column installment numeric(20,4) check (installment > 0),
  add column first_payment date, add column maturity_date date, add column collateral text, add column priority int;
create table public.debt_promises (
  id bigint generated always as identity primary key,
  user_id uuid not null, liability_id uuid not null references public.liabilities(id) on delete cascade,
  promised_date date not null, agreed_on date not null, reason text, created_at timestamptz not null default now()
);
create index on public.debt_promises (liability_id, id);
insert into public.debt_promises (user_id, liability_id, promised_date, agreed_on)
  select l.user_id, l.id, l.due_date, least(l.due_date, a.created_at::date) from public.liabilities l join public.ledger_accounts a on a.id = l.id where l.due_date is not null;

create table public.assets (
  id uuid primary key, user_id uuid not null,
  category text not null, location text, purchase_date date, purchase_price numeric(20,4) check (purchase_price >= 0),
  growth_rate numeric(7,3) check (growth_rate between -100 and 1000), liability_id uuid references public.liabilities(id), notes text,
  foreign key (id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
do $$ declare t text; begin
  foreach t in array array['debt_promises','assets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create index on public.transactions ((payload->>'asset_id')) where payload->>'asset_id' is not null;

-- ---------- assets in the ledger ----------
-- The ledger holds only your share. A stated value is the whole asset's value and the share you own.
create function app.my_share(p jsonb, k text) returns numeric language plpgsql immutable set search_path = public, pg_temp as $$
declare pct numeric := coalesce(app.txt(p,'ownership')::numeric, 100);
begin
  if pct <= 0 or pct > 100 then raise exception 'Your share must be between 0 and 100 percent'; end if;
  return round(app.num(p, k, true) * pct / 100, 2);
end $$;

create function app.reflow_asset(aid uuid) returns void language plpgsql set search_path = public, pg_temp as $$
declare r transactions; la ledger_accounts; bal numeric; diff numeric; got numeric; cost numeric; dest ledger_accounts; bad date;
begin
  select * into la from ledger_accounts where id = aid and user_id = auth.uid();
  for r in select * from transactions where subject_id = aid and user_id = auth.uid() and status = 'posted' and type in ('opening','valuation','asset_sell') order by txn_date, seq loop
    delete from ledger_entries where transaction_id = r.id;
    select coalesce(sum(amount),0) into bal from live_entries where ledger_account_id = aid and (txn_date, seq) < (r.txn_date, r.seq);
    if r.type = 'asset_sell' then
      got := app.num(r.payload,'proceeds',true); cost := app.num(r.payload,'costs');
      if cost > got and got > 0 then raise exception 'The selling costs are more than the price'; end if;
      perform app.add(r.id, aid, -bal, la.currency, r.txn_date);
      if app.txt(r.payload,'account_id') is null then perform app.add(r.id, app.sys('equity.external'), got - cost, la.currency, r.txn_date);
      else
        dest := app.acct(r.payload->>'account_id','cash','the receiving account');
        if dest.currency <> la.currency then raise exception 'Use an account in %', la.currency; end if;
        perform app.add(r.id, dest.id, got - cost, la.currency, r.txn_date);
      end if;
      perform app.add(r.id, app.sys('income.capital_gain'), -(got - cost - bal), la.currency, r.txn_date);
      update transactions set amount = got where id = r.id;
    else
      diff := app.my_share(r.payload,'full_value') - bal;
      perform app.add(r.id, aid, diff, la.currency, r.txn_date);
      perform app.add(r.id, app.sys(case r.type when 'opening' then 'equity.opening' else 'income.unrealised' end), -diff, la.currency, r.txn_date);
      update transactions set amount = case when r.type = 'opening' then app.my_share(r.payload,'full_value') else diff end where id = r.id;
    end if;
    perform app.seal(r.id, r.txn_date);
  end loop;
  if exists (select 1 from transactions c join live_entries e on e.ledger_account_id = aid where c.subject_id = aid and c.type = 'asset_sell' and c.status = 'posted' and (e.txn_date, e.seq) > (c.txn_date, c.seq)) then
    raise exception '% was sold before that date. Reverse the sale first.', la.name; end if;
end $$;

alter function app.settle(uuid[], date) rename to settle_core;
create function app.settle(aids uuid[], since date) returns void language plpgsql set search_path = public, pg_temp as $$
declare x uuid;
begin
  perform app.settle_core(aids, since);
  for x in select id from ledger_accounts where id = any(aids) and user_id = auth.uid() and kind = 'asset' loop perform app.reflow_asset(x); end loop;
end $$;

create function app.post_asset(p jsonb, p_replaces uuid, p_seq bigint) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare t text := p->>'type'; d date := app.day(p); tid uuid := gen_random_uuid(); src text := app.txt(p,'account_id'); a ledger_accounts; b ledger_accounts; amt numeric := 0; f uuid; g uuid; share numeric; touched uuid[];
begin
  a := app.acct(p->>'subject_id','asset','an asset'); g := a.id;
  insert into transactions (id, user_id, seq, type, txn_date, subject_id, currency, description, reference, notes, payload, replaces)
  values (tid, auth.uid(), coalesce(p_seq, nextval(pg_get_serial_sequence('public.transactions','seq'))), t, d, a.id, a.currency, app.txt(p,'description'), app.txt(p,'reference'), app.txt(p,'notes'), p - 'client_id', p_replaces);
  if t = 'asset_buy' then
    amt := app.num(p,'amount',true);
    if src is null then f := app.sys('equity.external'); else b := app.acct(src,'cash','the paying account'); f := b.id;
      if b.currency <> a.currency then raise exception 'Use an account in %', a.currency; end if; end if;
    perform app.add(tid, a.id, amt, a.currency, d); perform app.add(tid, f, -amt, a.currency, d);
  elsif t = 'asset_sell' then
    f := a.id; if src is null then g := app.sys('equity.external'); else b := app.acct(src,'cash','the receiving account'); g := b.id; end if;
  else
    share := app.my_share(p,'full_value');
    if t = 'opening' and exists (select 1 from transactions x where x.subject_id = a.id and x.type = 'opening' and x.status = 'posted' and x.id <> tid) then raise exception 'This already has an opening value. Edit that one instead.'; end if;
  end if;
  update transactions set from_id = f, to_id = g, amount = amt where id = tid;
  perform app.seal(tid, d);
  touched := array_remove(array[a.id, b.id], null);
  perform app.settle(touched, d);
  return tid;
end $$;

alter function app.post(jsonb, uuid, bigint) rename to post_core;
create function app.post(p jsonb, p_replaces uuid default null, p_seq bigint default null) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare la ledger_accounts;
begin
  if p->>'type' in ('asset_buy','asset_sell') or (p->>'type' in ('opening','valuation') and exists (select 1 from ledger_accounts where id = (p->>'subject_id')::uuid and user_id = auth.uid() and kind = 'asset')) then
    return app.post_asset(p, p_replaces, p_seq); end if;
  if app.txt(p,'asset_id') is not null then
    if p->>'type' not in ('income','expense') then raise exception 'Only income and expenses can be linked to an asset'; end if;
    la := app.acct(p->>'asset_id','asset','an asset');
  end if;
  return app.post_core(p, p_replaces, p_seq);
end $$;

-- ---------- actions ----------
create function app.save_asset(aid uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare lid uuid := app.txt(p,'liability_id')::uuid; gr text := app.txt(p,'growth_rate'); pd date := app.txt(p,'purchase_date')::date; la ledger_accounts;
begin
  if lid is not null then la := app.acct(lid::text,'payable','a debt'); end if;
  if gr !~ '^-?[0-9]+(\\.[0-9]+)?$' then raise exception 'The yearly change is not a valid number'; end if;
  if pd > app.today() then raise exception 'The purchase date is in the future'; end if;
  update assets set category = coalesce(app.txt(p,'category'),'Other assets'), location = app.txt(p,'location'), purchase_date = pd,
    purchase_price = case when app.txt(p,'purchase_price') is not null then app.num(p,'purchase_price') end, growth_rate = gr::numeric, liability_id = lid, notes = app.txt(p,'notes') where id = aid;
end $$;
create function app.save_debt(did uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare it text := coalesce(app.txt(p,'interest_type'),'none'); fr text := coalesce(app.txt(p,'frequency'),'once');
begin
  if it <> 'none' and app.num(p,'interest_value') = 0 then raise exception 'Enter the interest'; end if;
  if fr <> 'once' and (app.num(p,'installment') = 0 or app.txt(p,'first_payment') is null) then raise exception 'Enter the instalment and the date of an instalment'; end if;
  update liabilities set lender = app.txt(p,'lender'), category = coalesce(app.txt(p,'category'),'Other debts'), purpose = app.txt(p,'purpose'), contact = app.txt(p,'contact'), interest_type = it,
    interest_value = case when it = 'none' then 0 else app.num(p,'interest_value') end, frequency = fr, installment = case when fr <> 'once' then app.num(p,'installment') end,
    first_payment = case when fr <> 'once' then app.txt(p,'first_payment')::date end, maturity_date = app.txt(p,'maturity_date')::date, collateral = app.txt(p,'collateral'), notes = app.txt(p,'notes') where id = did;
end $$;
create function app.debt_promise(did uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare d date := app.txt(p,'promised_date')::date; agreed date := app.day(p);
begin
  if d is null then raise exception 'Enter the new repayment date'; end if;
  if d < agreed then raise exception 'The repayment date cannot be before the date it was agreed'; end if;
  insert into debt_promises (user_id, liability_id, promised_date, agreed_on, reason) values (auth.uid(), did, d, agreed, app.txt(p,'reason'));
end $$;

alter function app.run(text, jsonb) rename to run_core;
create function app.run(action text, p jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare rid uuid; tid uuid; b jsonb; la ledger_accounts; n int := 0; x text; tz text;
begin
  if action = 'debt.create' then
    if app.txt(p,'lender') is null then raise exception 'Enter who you owe'; end if;
    rid := app.new_ledger(p,'payable',app.txt(p,'lender'));
    insert into liabilities (id, user_id, category, lender) values (rid, auth.uid(), 'Other debts', app.txt(p,'lender')); perform app.save_debt(rid, p);
    tid := app.post(jsonb_build_object('type','debt_draw','liability_id',rid,'amount',p->>'amount','source',p->>'source','account_id',p->>'account_id','fee',p->>'fee','reference',p->>'reference','date',p->>'date'));
    if app.txt(p,'promised_date') is not null then perform app.debt_promise(rid, p); end if;
  elsif action in ('debt.update','debt.extend') then
    la := app.acct(p->>'id','payable','a debt'); rid := la.id;
    if action = 'debt.extend' then perform app.debt_promise(rid, p);
    else
      if app.txt(p,'lender') is null then raise exception 'Enter who you owe'; end if;
      select to_jsonb(l) into b from liabilities l where id = rid; perform app.save_debt(rid, p); update ledger_accounts set name = app.txt(p,'lender') where id = rid;
    end if;
  elsif action = 'debt.order' then
    for x in select jsonb_array_elements_text(p->'ids') loop n := n + 1; update liabilities set priority = n where id = x::uuid and user_id = auth.uid(); end loop;
  elsif action = 'asset.create' then
    rid := app.new_ledger(p,'asset',app.txt(p,'name')); insert into assets (id, user_id, category) values (rid, auth.uid(), 'Other assets');
    if coalesce((p->>'existing')::boolean,false) then
      perform app.save_asset(rid, p);
      tid := app.post(jsonb_build_object('type','opening','subject_id',rid,'full_value',p->>'full_value','ownership',p->>'ownership','date',p->>'date'));
    else
      perform app.save_asset(rid, p || jsonb_build_object('purchase_price',p->>'amount','purchase_date',p->>'date'));
      tid := app.post(jsonb_build_object('type','asset_buy','subject_id',rid,'amount',p->>'amount','ownership',p->>'ownership','account_id',p->>'account_id','reference',p->>'reference','date',p->>'date'));
    end if;
  elsif action = 'asset.update' then
    la := app.acct(p->>'id','asset','an asset'); rid := la.id;
    if app.txt(p,'name') is null then raise exception 'Enter a name'; end if;
    select to_jsonb(a) || jsonb_build_object('name', la.name) into b from assets a where id = rid; perform app.save_asset(rid, p); update ledger_accounts set name = app.txt(p,'name') where id = rid;
  elsif action = 'profile.setup' then
    if p ? 'timezone' then tz := p->>'timezone'; begin perform now() at time zone tz; exception when others then raise exception 'Choose a valid time zone'; end; end if;
    if p ? 'base_currency' or p ? 'display_name' then perform app.run_core('profile.update', p - 'theme'); end if;
    update profiles set timezone = coalesce(tz, timezone), dashboard = case when p ? 'dashboard' then nullif(p->'dashboard','null') else dashboard end,
      net_worth_target = case when p ? 'net_worth_target' then nullif(app.num(p,'net_worth_target'),0) else net_worth_target end,
      onboarded_at = case when (p->>'onboarded')::boolean then coalesce(onboarded_at, now()) else onboarded_at end where user_id = auth.uid();
    if pg_column_size(p) > 20000 then raise exception 'That is too large to save'; end if;
  else return app.run_core(action, p); end if;
  insert into audit_log (user_id, action, entity_id, before, after) values (auth.uid(), action, rid, b, p - 'client_id');
  return jsonb_build_object('id', rid, 'transaction_id', tid);
end $$;

-- ---------- reads ----------
create function app.debt_info(did uuid) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare l liabilities; la ledger_accounts; tdy date := app.today(); drawn numeric; paid numeric; charged numeric; first_d date; intp numeric; intc numeric; fees numeric; last_paid date; owed numeric; accr numeric; iout numeric; due date; odue date; n int; fx numeric; settled date;
begin
  select * into l from liabilities where id = did and user_id = auth.uid(); select * into la from ledger_accounts where id = did;
  select coalesce(-sum(amount) filter (where type='debt_draw'),0), coalesce(sum(amount) filter (where type='debt_repay'),0), coalesce(-sum(amount) filter (where type='debt_charge'),0), min(txn_date) into drawn, paid, charged, first_d from live_entries where ledger_account_id = did;
  select coalesce(sum(app.num(payload,'interest')) filter (where type='debt_repay'),0), coalesce(sum(amount) filter (where type='debt_charge' and coalesce(payload->>'charge','interest')<>'penalty'),0),
    coalesce(sum(app.num(payload,'charges')) filter (where type='debt_repay'),0) + coalesce(sum(amount) filter (where type='debt_charge' and payload->>'charge'='penalty'),0), max(txn_date) filter (where type='debt_repay')
    into intp, intc, fees, last_paid from transactions where subject_id = did and status = 'posted';
  owed := drawn + charged - paid;
  if l.interest_type in ('percent_month','percent_year') then
    select coalesce(round(sum(-amount * (tdy - txn_date)) * l.interest_value / 100 * case when l.interest_type='percent_month' then 12 else 1 end / 365, 2),0) into accr from live_entries where ledger_account_id = did;
  else accr := case l.interest_type when 'fixed' then l.interest_value when 'percent_flat' then round(drawn * l.interest_value / 100, 2) else 0 end; end if;
  iout := case when owed = 0 and l.interest_type in ('percent_month','percent_year') then 0 else greatest(accr - intp - intc, 0) end;
  select promised_date into due from debt_promises where liability_id = did order by id desc limit 1; select promised_date into odue from debt_promises where liability_id = did order by id limit 1; select count(*) into n from debt_promises where liability_id = did;
  if drawn > 0 and owed = 0 and iout = 0 then settled := coalesce(last_paid, first_d); end if;
  fx := coalesce(app.rate(la.currency, tdy),0);
  return to_jsonb(l) - 'user_id' - 'due_date' || jsonb_build_object('interest_value',l.interest_value::text,'installment',l.installment::text,'currency',la.currency,'archived',la.archived_at is not null,'borrowed',drawn::text,'repaid',paid::text,'charged',charged::text,
    'owed',owed::text,'interest_paid',(intp+intc)::text,'fees_paid',fees::text,'interest_due',iout::text,'date_borrowed',first_d,'last_paid',last_paid,'due',due,'original_due',odue,'extensions',greatest(n-1,0),'settled_on',settled,
    'state',case when drawn = 0 then 'cancelled' when settled is not null then 'repaid' else 'open' end,'fx',fx::text);
end $$;
create function public.list_debts() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.debt_info(l.id) order by l.priority nulls last, la.created_at),'[]') from liabilities l join ledger_accounts la on la.id = l.id where l.user_id = auth.uid() and la.deleted_at is null
$$;
create function public.get_debt(p_id uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select app.debt_info(l.id) || jsonb_build_object('promises',(select coalesce(jsonb_agg(to_jsonb(x) - 'user_id' order by x.id),'[]') from debt_promises x where x.liability_id = l.id)) from liabilities l where l.id = p_id and l.user_id = auth.uid()
$$;

create function app.asset_info(aid uuid) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare a assets; la ledger_accounts; v numeric; pct numeric; lastv date; sold date; got numeric; gain numeric; inc numeric; mnt numeric; vals jsonb; put numeric; fx numeric;
begin
  select * into a from assets where id = aid and user_id = auth.uid(); select * into la from ledger_accounts where id = aid;
  v := app.balance(aid);
  select coalesce(app.txt(payload,'ownership')::numeric,100) into pct from transactions where subject_id = aid and status = 'posted' and type in ('opening','valuation','asset_buy') and payload ? 'ownership' order by txn_date desc, seq desc limit 1;
  select max(txn_date) filter (where type in ('opening','valuation','asset_buy')), max(txn_date) filter (where type='asset_sell'), sum(app.num(payload,'proceeds') - app.num(payload,'costs')) filter (where type='asset_sell') into lastv, sold, got from transactions where subject_id = aid and status = 'posted';
  select coalesce(sum(amount) filter (where type='asset_buy'),0) into put from live_entries where ledger_account_id = aid;
  select coalesce(-sum(e.amount) filter (where k.code in ('income.unrealised','income.capital_gain')),0) into gain from live_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.subject_id = aid and k.kind = 'category';
  select coalesce(sum(e.base_amount) filter (where t.type='income' and k.class='income'),0) * -1 - coalesce(sum(e.base_amount) filter (where t.type='income' and k.class='expense'),0), coalesce(sum(e.base_amount) filter (where t.type='expense' and k.class='expense'),0)
    into inc, mnt from transactions t join ledger_entries e on e.transaction_id = t.id join ledger_accounts k on k.id = e.ledger_account_id where t.user_id = auth.uid() and t.status = 'posted' and t.payload->>'asset_id' = aid::text and k.kind = 'category';
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'date',x.d,'type',x.type,'value',x.run::text) order by x.d, x.seq),'[]') into vals from (select transaction_id id, txn_date d, seq, type, sum(sum(amount)) over (order by txn_date, seq) run from live_entries where ledger_account_id = aid group by 1,2,3,4) x;
  fx := coalesce(app.rate(la.currency, app.today()),0);
  return to_jsonb(a) - 'user_id' || jsonb_build_object('name',la.name,'currency',la.currency,'archived',la.archived_at is not null,'purchase_price',a.purchase_price::text,'growth_rate',a.growth_rate::text,'value',v::text,'ownership',coalesce(pct,100)::text,
    'full_value',round(v * 100 / coalesce(pct,100),2)::text,'base_value',round(v*fx,4)::text,'last_valuation',lastv,'sold_on',sold,'proceeds',got::text,'gain',gain::text,'spent',put::text,'income',inc::text,'costs',mnt::text,'events',vals,
    'liability',(select name from ledger_accounts where id = a.liability_id),'liability_owed',case when a.liability_id is not null then (-app.balance(a.liability_id))::text end,'liability_currency',(select currency from ledger_accounts where id = a.liability_id));
end $$;
create function public.list_assets() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.asset_info(a.id) order by la.created_at),'[]') from assets a join ledger_accounts la on la.id = a.id where a.user_id = auth.uid() and la.deleted_at is null
$$;

create or replace function public.net_worth_series(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with d as (select distinct least(g::date, p_to) d from generate_series(p_from, p_to + greatest(1,(p_to-p_from)/60), make_interval(days => greatest(1,(p_to-p_from)/60))) g)
  select coalesce(jsonb_agg(jsonb_build_object('date',d.d,'net',s.net::text,'assets',(s.net+s.debt)::text,'cash',s.cash::text,'investments',s.inv::text,'receivable',s.rec::text,'property',s.ast::text,'debt',s.debt::text) order by d.d),'[]') from d,
  lateral (select coalesce(sum(base),0) net, coalesce(sum(base) filter (where kind='cash'),0) cash, coalesce(sum(base) filter (where kind='investment'),0) inv, coalesce(sum(base) filter (where kind='asset'),0) ast,
    coalesce(sum(base) filter (where kind='receivable'),0) rec, coalesce(-sum(base) filter (where kind='payable'),0) debt from app.position(d.d)) s
$$;
-- Net worth at the close of every day on which anything changed, including exchange rates.
create function app.daily() returns table (d date, net numeric) language sql stable set search_path = public, pg_temp as $$
  with la as (select id, currency from ledger_accounts where user_id = auth.uid() and kind in ('cash','investment','receivable','payable','asset') and deleted_at is null),
  e as (select x.ledger_account_id id, x.txn_date d, sum(x.amount) a from live_entries x join la on la.id = x.ledger_account_id group by 1,2),
  days as (select distinct e.d from e union select r.rate_date from exchange_rates r where r.user_id = auth.uid() and r.rate_date between (select min(e.d) from e) and app.today()),
  run as (select days.d, la.currency, sum(coalesce(e.a,0)) over (partition by la.id order by days.d) v from days cross join la left join e on e.id = la.id and e.d = days.d)
  select run.d, sum(round(v * case when currency = app.base() then 1 else coalesce(app.rate(currency, run.d),0) end, 4)) from run group by run.d
$$;
create function public.get_dashboard(p_from date, p_to date) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare tdy date := app.today(); t date := least(p_to, tdy); m date := date_trunc('month', tdy)::date; r jsonb; mile numeric[] := '{100000,250000,500000,1000000,2000000,5000000,10000000,20000000,50000000,100000000}'; q date; months int; fst date;
begin
  select min(txn_date) into fst from transactions where user_id = auth.uid() and status = 'posted';
  select jsonb_build_object('today',tdy,'as_at',t,'first_date',fst,
    'positions',coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'kind',p.kind,'base',p.base::text,'category',coalesce((select category from accounts where id=p.id),(select category from investments where id=p.id),(select category from assets where id=p.id)))) filter (where p.base <> 0),'[]'),
    'net_worth',coalesce(sum(base),0)::text) into r from app.position(t) p;
  r := r || jsonb_build_object('net_yesterday',(select coalesce(sum(base),0) from app.position(tdy-1))::text,'net_month_start',(select coalesce(sum(base),0) from app.position(m-1))::text,
    'net_year_start',(select coalesce(sum(base),0) from app.position(date_trunc('year',tdy)::date-1))::text,'net_before',(select coalesce(sum(base),0) from app.position(p_from-1))::text,
    'last_update',(select max(greatest(created_at, coalesce(voided_at, created_at))) from transactions where user_id = auth.uid()),
    'peak',(select jsonb_build_object('date',d,'value',net::text) from app.daily() order by net desc, d limit 1),
    'milestones',(select coalesce(jsonb_agg(jsonb_build_object('value',x.v::text,'date',x.d) order by x.v),'[]') from (select v, (select min(y.d) from app.daily() y where y.net >= v) d from unnest(mile) v) x where x.d is not null),
    'interest_all',(select coalesce(-sum(e.base_amount),0) from live_entries e join ledger_accounts k on k.id=e.ledger_account_id where e.user_id=auth.uid() and k.code in ('income.interest','income.coupon','income.lending_interest'))::text,
    'dividends_all',(select coalesce(-sum(e.base_amount),0) from live_entries e join ledger_accounts k on k.id=e.ledger_account_id where e.user_id=auth.uid() and k.code in ('income.dividend','income.distribution'))::text,
    'months',(select coalesce(jsonb_agg(to_jsonb(z) order by z.date),'[]') from (
      select date_trunc('month', e.txn_date)::date date,
        coalesce(-sum(e.base_amount) filter (where k.flow='active'),0)::text active, coalesce(-sum(e.base_amount) filter (where k.flow='passive'),0)::text passive,
        coalesce(-sum(e.base_amount) filter (where k.flow in ('active','passive')),0)::text income, coalesce(sum(e.base_amount) filter (where k.flow in ('spending','cost')),0)::text expenses,
        coalesce(-sum(e.base_amount) filter (where k.code in ('income.interest','income.coupon','income.lending_interest')),0)::text interest, coalesce(-sum(e.base_amount) filter (where k.code in ('income.dividend','income.distribution')),0)::text dividends,
        coalesce(sum(e.base_amount) filter (where k.kind='investment' and e.type='contribution'),0)::text contributed,
        coalesce(-sum(e.base_amount) filter (where k.kind='category' and k.code is distinct from 'income.fx' and exists (select 1 from investments i where i.id=e.subject_id)),0)::text earned,
        coalesce(sum(e.base_amount) filter (where k.kind='receivable' and e.type='loan_disburse' and not exists (select 1 from transactions o where o.id=e.transaction_id and o.payload->>'source'='opening')),0)::text lent,
        coalesce(-sum(e.base_amount) filter (where k.kind='receivable' and e.type='loan_repay'),0)::text recovered, coalesce(sum(e.base_amount) filter (where k.kind='payable' and e.type='debt_repay'),0)::text debt_paid
      from live_entries e join ledger_accounts k on k.id=e.ledger_account_id where e.user_id=auth.uid() and e.txn_date between p_from and t group by 1) z));
  -- Typical month: the last three complete months, or as many as there are records for.
  q := greatest((m - interval '3 months')::date, date_trunc('month', fst)::date);
  months := (extract(year from age(m, q)) * 12 + extract(month from age(m, q)))::int;
  return r || (select jsonb_build_object('typical_months',greatest(months,0),'typical_income',case when months > 0 then round(coalesce(-sum(e.base_amount) filter (where k.flow in ('active','passive')),0)/months,2)::text end,
    'typical_expenses',case when months > 0 then round(coalesce(sum(e.base_amount) filter (where k.flow in ('spending','cost')),0)/months,2)::text end)
    from live_entries e join ledger_accounts k on k.id=e.ledger_account_id where e.user_id=auth.uid() and e.txn_date >= q and e.txn_date < m);
end $$;
create or replace function public.export_all() returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare t text; r jsonb := jsonb_build_object('app','PesaTrack','version',2,'exported_at',now()); x jsonb;
begin
  foreach t in array array['profiles','ledger_accounts','accounts','investments','interest_rates','people','loans','repayment_promises','loan_notes','liabilities','debt_promises','assets','exchange_rates','transactions','ledger_entries','audit_log'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(q) - ''user_id''),''[]'') from public.%I q where user_id = auth.uid()', t) into x; r := r || jsonb_build_object(t, x);
  end loop;
  return r;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app' and p.proname in ('my_share','reflow_asset','settle','settle_core','post_asset','post','post_core','save_asset','save_debt','debt_promise','run','run_core','debt_info','asset_info','daily','balance'))
       or (n.nspname = 'public' and p.proname in ('list_debts','get_debt','list_assets','net_worth_series','get_dashboard','export_all')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' or f.proname in ('debt_info','asset_info','daily','balance') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
`;export{e as default};
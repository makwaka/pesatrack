var e=`-- Planning choices, saved projections, rental properties and tenants. Nothing here can change a balance. Wraps the engine again, so 0001-0006 stay as applied.
alter table public.profiles add column planning jsonb not null default '{}';

-- A projection someone wanted to keep. Only the assumptions are stored, never a result.
create table public.scenarios (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80), inputs jsonb not null check (jsonb_typeof(inputs) = 'object'), created_at timestamptz not null default now()
);
-- Rental details for an asset already recorded. Its value and its loan stay where they are.
create table public.properties (
  asset_id uuid primary key, user_id uuid not null, units int not null default 1 check (units between 1 and 10000), occupied int not null default 1 check (occupied >= 0),
  rent_day int not null default 5 check (rent_day between 1 and 28), created_at timestamptz not null default now(), check (occupied <= units),
  foreign key (asset_id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
-- Expected rent changes from a month onwards. Earlier months keep the rent they had.
create table public.property_rents (
  user_id uuid not null, asset_id uuid not null references public.properties(asset_id) on delete cascade, effective_from date not null check (extract(day from effective_from) = 1),
  amount numeric(20,4) not null check (amount >= 0), primary key (asset_id, effective_from)
);
create table public.tenants (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, asset_id uuid not null references public.properties(asset_id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120), phone text, unit text, rent numeric(20,4) check (rent >= 0), start_date date, end_date date, notes text, created_at timestamptz not null default now(), check (end_date >= start_date)
);
create index on public.scenarios (user_id); create index on public.properties (user_id); create index on public.tenants (asset_id);
do $$ declare t text; begin
  foreach t in array array['scenarios','properties','property_rents','tenants'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

alter function app.ensure_user() rename to ensure_user_six;
create function app.ensure_user() returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform app.ensure_user_six();
  insert into ledger_accounts (user_id, class, kind, code, name, flow) values (auth.uid(),'expense','category','expense.property_repairs','Property repairs and maintenance','spending'),
    (auth.uid(),'expense','category','expense.property_management','Property management fees','spending') on conflict (user_id, code) do nothing;
end $$;

alter function app.run(text, jsonb) rename to run_six;
create function app.run(action text, p jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare rid uuid; b jsonb; m date; k text;
begin
  if action = 'plan.save' then
    k := p->>'section';
    if k is null or k not in ('independence','emergency','allocation','benchmarks','ratios') then raise exception 'Unknown setting'; end if;
    if pg_column_size(p) > 20000 then raise exception 'That is too large to save'; end if;
    select planning into b from profiles where user_id = auth.uid();
    update profiles set planning = case when coalesce(p->'value','null') = 'null' then planning - k else planning || jsonb_build_object(k, p->'value') end where user_id = auth.uid();
    rid := auth.uid(); b := b->k;
  elsif action = 'scenario.save' then
    if app.txt(p,'name') is null then raise exception 'Give this plan a name'; end if;
    if pg_column_size(p) > 5000 then raise exception 'That is too large to save'; end if;
    if app.txt(p,'id') is not null then
      select to_jsonb(s) into b from scenarios s where id = (p->>'id')::uuid and user_id = auth.uid();
      update scenarios set name = app.txt(p,'name'), inputs = p->'inputs' where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid;
      if rid is null then raise exception 'That plan was not found'; end if;
    else
      if (select count(*) from scenarios where user_id = auth.uid()) >= 20 then raise exception 'You can keep 20 plans. Delete one you no longer need.'; end if;
      insert into scenarios (user_id, name, inputs) values (auth.uid(), app.txt(p,'name'), p->'inputs') returning id into rid;
    end if;
  elsif action = 'scenario.delete' then
    select to_jsonb(s) into b from scenarios s where id = (p->>'id')::uuid and user_id = auth.uid();
    delete from scenarios where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid; if rid is null then raise exception 'That plan was not found'; end if;
  elsif action = 'property.save' then
    select a.id into rid from assets a join ledger_accounts la on la.id = a.id where a.id = (p->>'asset_id')::uuid and a.user_id = auth.uid() and la.deleted_at is null;
    if rid is null then raise exception 'Choose one of your assets'; end if;
    if app.num(p,'occupied') > app.num(p,'units') then raise exception 'You cannot have more occupied units than units'; end if;
    if app.num(p,'monthly_rent') < 0 then raise exception 'Rent cannot be negative'; end if;
    select to_jsonb(x) into b from properties x where asset_id = rid; m := date_trunc('month', coalesce(app.txt(p,'from')::date, app.today()))::date;
    insert into properties (asset_id, user_id, units, occupied, rent_day) values (rid, auth.uid(), greatest(app.num(p,'units'),1)::int, app.num(p,'occupied')::int, coalesce(nullif(app.num(p,'rent_day'),0),5)::int)
      on conflict (asset_id) do update set units = excluded.units, occupied = excluded.occupied, rent_day = excluded.rent_day;
    -- a new rent replaces anything set for that month or later; saving the same rent again changes nothing
    if (select amount from property_rents where asset_id = rid and effective_from <= m order by effective_from desc limit 1) is distinct from app.num(p,'monthly_rent') then
      delete from property_rents where asset_id = rid and effective_from >= m; insert into property_rents (user_id, asset_id, effective_from, amount) values (auth.uid(), rid, m, app.num(p,'monthly_rent'));
    end if;
  elsif action = 'property.remove' then
    select to_jsonb(x) into b from properties x where asset_id = (p->>'asset_id')::uuid and user_id = auth.uid();
    delete from properties where asset_id = (p->>'asset_id')::uuid and user_id = auth.uid() returning asset_id into rid; if rid is null then raise exception 'That property was not found'; end if;
  elsif action = 'tenant.save' then
    if app.txt(p,'name') is null then raise exception 'Enter the tenant''s name'; end if;
    if app.txt(p,'end_date')::date < app.txt(p,'start_date')::date then raise exception 'The end date is before the start date'; end if;
    if app.txt(p,'id') is not null then
      select to_jsonb(x) into b from tenants x where id = (p->>'id')::uuid and user_id = auth.uid();
      update tenants set name = app.txt(p,'name'), phone = app.txt(p,'phone'), unit = app.txt(p,'unit'), rent = nullif(app.num(p,'rent'),0), start_date = app.txt(p,'start_date')::date, end_date = app.txt(p,'end_date')::date, notes = app.txt(p,'notes')
        where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid; if rid is null then raise exception 'That tenant was not found'; end if;
    else
      if not exists (select 1 from properties where asset_id = (p->>'asset_id')::uuid and user_id = auth.uid()) then raise exception 'Add the rental details first'; end if;
      insert into tenants (user_id, asset_id, name, phone, unit, rent, start_date, end_date, notes) values (auth.uid(), (p->>'asset_id')::uuid, app.txt(p,'name'), app.txt(p,'phone'), app.txt(p,'unit'), nullif(app.num(p,'rent'),0), app.txt(p,'start_date')::date, app.txt(p,'end_date')::date, app.txt(p,'notes')) returning id into rid;
    end if;
  elsif action = 'tenant.delete' then
    select to_jsonb(x) into b from tenants x where id = (p->>'id')::uuid and user_id = auth.uid();
    delete from tenants where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid; if rid is null then raise exception 'That tenant was not found'; end if;
  else return app.run_six(action, p); end if;
  insert into audit_log (user_id, action, entity_id, before, after) values (auth.uid(), action, rid, b, p - 'client_id');
  return jsonb_build_object('id', rid);
end $$;

-- ---------- reads ----------
create function public.list_scenarios() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'inputs',inputs,'created_at',created_at) order by created_at),'[]') from scenarios where user_id = auth.uid() $$;
-- Rental details with what was recorded against each property, by month, in its own currency.
create function public.list_properties() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('asset_id',p.asset_id,'units',p.units,'occupied',p.occupied,'rent_day',p.rent_day,
    'rents',(select coalesce(jsonb_agg(jsonb_build_object('from',r.effective_from,'amount',r.amount::text) order by r.effective_from),'[]') from property_rents r where r.asset_id = p.asset_id),
    'tenants',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'phone',t.phone,'unit',t.unit,'rent',t.rent::text,'start_date',t.start_date,'end_date',t.end_date,'notes',t.notes) order by t.end_date desc nulls first, t.name),'[]') from tenants t where t.asset_id = p.asset_id),
    'flows',(select coalesce(jsonb_agg(jsonb_build_object('month',f.m,'class',f.class,'code',f.code,'name',f.name,'amount',round(f.a,2)::text) order by f.m, f.name),'[]') from (
      select date_trunc('month', t.txn_date)::date m, k.class, coalesce(k.code, up.code) code, k.name, sum(case when k.class = 'income' then -e.base_amount else e.base_amount end / app.rate(la.currency, t.txn_date)) a
      from transactions t join ledger_entries e on e.transaction_id = t.id join ledger_accounts k on k.id = e.ledger_account_id left join ledger_accounts up on up.id = k.parent_id
      where t.user_id = auth.uid() and t.status = 'posted' and t.type in ('income','expense') and t.payload->>'asset_id' = p.asset_id::text and k.kind = 'category' group by 1,2,3,4) f),
    'loan',(select coalesce(jsonb_agg(jsonb_build_object('month',l.m,'amount',round(l.a,2)::text) order by l.m),'[]') from (
      select date_trunc('month', e.txn_date)::date m, sum(e.base_amount / app.rate(la.currency, e.txn_date)) a from live_entries e join ledger_accounts k on k.id = e.ledger_account_id
      where e.user_id = auth.uid() and e.subject_id = ast.liability_id and e.type = 'debt_repay' and (k.kind = 'payable' or k.class = 'expense') group by 1) l)) order by la.created_at),'[]')
  from properties p join assets ast on ast.id = p.asset_id join ledger_accounts la on la.id = p.asset_id where p.user_id = auth.uid() and la.deleted_at is null $$;

create or replace function public.export_all() returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare t text; r jsonb := jsonb_build_object('app','PesaTrack','version',4,'exported_at',now()); x jsonb;
begin
  foreach t in array array['profiles','ledger_accounts','accounts','investments','interest_rates','people','loans','repayment_promises','loan_notes','liabilities','debt_promises','assets','exchange_rates','transactions','ledger_entries','budgets','goals','goal_links','schedules','schedule_events','notice_state','manual_net_worth','scenarios','properties','property_rents','tenants','audit_log'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(q) - ''user_id''),''[]'') from public.%I q where user_id = auth.uid()', t) into x; r := r || jsonb_build_object(t, x);
  end loop;
  return r;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app' and p.proname in ('ensure_user','ensure_user_six','run','run_six')) or (n.nspname = 'public' and p.proname in ('list_scenarios','list_properties','export_all')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
`;export{e as default};
var e=`-- Budgets, goals, repeating items, notices, net worth history and report data. Wraps the engine again, so 0001-0005 stay as applied.
alter table public.profiles add column notify jsonb, add column passive_target numeric(20,4) check (passive_target > 0);
alter table public.ledger_accounts add column parent_id uuid references public.ledger_accounts(id);

-- A budget changes from a month onwards. Earlier months keep the budget they had. Amount 0 means it stopped.
create table public.budgets (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, category_id uuid not null,
  period text not null check (period in ('month','year')), effective_from date not null,
  amount numeric(20,4) not null check (amount >= 0), rollover boolean not null default false,
  alerts int[] not null default '{75,90,100}', created_at timestamptz not null default now(),
  unique (user_id, category_id, period, effective_from),
  foreign key (category_id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create table public.goals (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120), description text,
  kind text not null check (kind in ('net_worth','investments','passive','linked','debt_free','manual')),
  target_amount numeric(20,4) check (target_amount > 0), start_date date not null, start_amount numeric(20,4) not null default 0, target_date date,
  manual_amount numeric(20,4) check (manual_amount >= 0), monthly_target numeric(20,4) check (monthly_target > 0), expected_return numeric(7,3) check (expected_return between 0 and 100),
  priority text not null default 'medium' check (priority in ('high','medium','low')), icon text not null default 'target',
  status text not null default 'active' check (status in ('active','paused','completed','archived')), completed_on date,
  created_at timestamptz not null default now(), unique (id, user_id), check (target_date > start_date)
);
-- A link only says where to look for the money. It never holds any.
create table public.goal_links (
  user_id uuid not null, goal_id uuid not null, ledger_account_id uuid not null, primary key (goal_id, ledger_account_id),
  foreign key (goal_id, user_id) references public.goals (id, user_id) on delete cascade,
  foreign key (ledger_account_id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create table public.schedules (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  type text not null check (type in ('income','expense','transfer','contribution','earning','reminder')), payload jsonb not null default '{}',
  unit text not null check (unit in ('once','day','week','month')), every int not null default 1 check (every between 1 and 365),
  start_date date not null, active_from date not null, end_date date, remind_days int not null default 1 check (remind_days between 0 and 60),
  mode text not null default 'confirm' check (mode in ('confirm','auto')), paused boolean not null default false, notes text,
  last_error text, deleted_at timestamptz, created_at timestamptz not null default now(), unique (id, user_id), check (type <> 'reminder' or mode = 'confirm')
);
-- One row per date dealt with. The key is what stops a scheduled item being recorded twice.
create table public.schedule_events (
  schedule_id uuid not null, user_id uuid not null, due_date date not null, state text not null check (state in ('recorded','done','skipped')),
  transaction_id uuid references public.transactions(id), created_at timestamptz not null default now(), primary key (schedule_id, due_date),
  foreign key (schedule_id, user_id) references public.schedules (id, user_id) on delete cascade
);
create index on public.schedule_events (transaction_id);
create table public.notice_state (
  user_id uuid not null references auth.users(id) on delete cascade, key text not null check (length(key) between 1 and 200),
  state text not null check (state in ('read','dismissed')), at timestamptz not null default now(), primary key (user_id, key)
);
-- Net worth from before the first transaction. For charts only: it never touches the ledger.
create table public.manual_net_worth (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  on_date date not null, assets numeric(20,4) not null check (assets >= 0), debts numeric(20,4) not null default 0 check (debts >= 0), notes text, unique (user_id, on_date)
);
create index on public.budgets (user_id); create index on public.goals (user_id); create index on public.schedules (user_id);
do $$ declare t text; begin
  foreach t in array array['budgets','goals','goal_links','schedules','schedule_events','notice_state','manual_net_worth'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- Tax paid directly, such as a KRA payment, is spending. Tax withheld from income stays in its own category.
alter function app.ensure_user() rename to ensure_user_core;
create function app.ensure_user() returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform app.ensure_user_core();
  insert into ledger_accounts (user_id, class, kind, code, name, flow) values (auth.uid(),'expense','category','expense.tax_direct','Taxes paid directly','spending') on conflict (user_id, code) do nothing;
end $$;

-- ---------- repeating items ----------
create function app.due_dates(s schedules, a date, b date) returns setof date language sql immutable set search_path = public, pg_temp as $$
  select d from (select case s.unit when 'once' then s.start_date when 'month' then (s.start_date + make_interval(months => n * s.every))::date else s.start_date + n * s.every * case s.unit when 'week' then 7 else 1 end end d
    from generate_series(0, case when s.unit = 'once' then 0 else greatest(0, (least(b, coalesce(s.end_date, b)) - s.start_date) / (s.every * case s.unit when 'day' then 1 when 'week' then 7 else 28 end)) end) n) x
  where d between greatest(a, s.active_from) and least(b, coalesce(s.end_date, b)) order by d
$$;
create function app.occur(sid uuid, due text, st text, tid uuid) returns void language plpgsql set search_path = public, pg_temp as $$
declare s schedules; d date := due::date;
begin
  select * into s from schedules where id = sid and user_id = auth.uid() and deleted_at is null;
  if s.id is null then raise exception 'That repeating item was not found'; end if;
  if d is null or not exists (select 1 from app.due_dates(s, d, d)) then raise exception 'That is not one of its dates'; end if;
  begin insert into schedule_events (schedule_id, user_id, due_date, state, transaction_id) values (sid, auth.uid(), d, st, tid);
  exception when unique_violation then raise exception '% on % has already been dealt with', s.title, to_char(d,'DD Mon YYYY'); end;
  update schedules set last_error = null where id = sid;
end $$;
create function app.schedule_title(ty text, x jsonb) returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce(app.txt(x,'description'), (select name from ledger_accounts where user_id = auth.uid() and id = coalesce(app.txt(x,'category_id'), app.txt(x,'investment_id'), app.txt(x,'to_id'))::uuid), initcap(ty)) $$;

alter function app.run(text, jsonb) rename to run_five;
create function app.save_schedule(sid uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare s schedules; ty text := p->>'type'; x jsonb := coalesce(p->'payload','{}') - 'date' - 'client_id' - 'repeat' - 'schedule_id' - 'schedule_due'; sd date := app.txt(p,'start_date')::date; ed date := app.txt(p,'end_date')::date; u text := coalesce(app.txt(p,'unit'),'month'); msg text;
begin
  select * into s from schedules where id = sid;
  if sd is null then raise exception 'Choose the date'; end if;
  if sd < app.today() and (s.id is null or s.start_date <> sd) then raise exception 'Choose today or a later date. Record anything earlier as a normal transaction.'; end if;
  if ed < sd then raise exception 'The end date is before the first date'; end if;
  if ty = 'reminder' then x := '{}'; if app.txt(p,'title') is null then raise exception 'Say what to remind you about'; end if;
  else
    -- Record it for today and undo it, so a repeating item that could never be recorded is refused now.
    begin perform app.post(x || jsonb_build_object('type', ty, 'date', app.today())); raise exception using errcode = 'PTDRY', message = 'ok';
    exception when sqlstate 'PTDRY' then null; when others then get stacked diagnostics msg = message_text;
      raise exception '%', case when msg like '%to amount%' then 'Repeating items need both sides in the same currency' else msg end; end;
  end if;
  if s.id is null then
    insert into schedules (id, user_id, title, type, payload, unit, every, start_date, active_from) values (sid, auth.uid(), 'x', ty, x, u, 1, sd, sd);
  elsif s.type <> ty then raise exception 'The kind of repeating item cannot be changed. Add a new one instead.'; end if;
  update schedules set title = coalesce(app.txt(p,'title'), app.schedule_title(ty, x)), payload = x, unit = u, every = coalesce(app.txt(p,'every')::int, 1), start_date = sd,
    active_from = case when s.id is not null and s.start_date = sd then s.active_from else sd end, end_date = ed, remind_days = coalesce(app.txt(p,'remind_days')::int, 1),
    mode = case when ty = 'reminder' then 'confirm' else coalesce(app.txt(p,'mode'),'confirm') end, notes = app.txt(p,'notes'), last_error = null where id = sid;
end $$;

-- ---------- goals ----------
create function app.month_avg(fl text, d date) returns numeric language plpgsql stable set search_path = public, pg_temp as $$
declare m date := date_trunc('month', d)::date; q date; n int; r numeric;
begin -- the last three complete months, or as many as there are
  q := greatest((m - interval '3 months')::date, (select date_trunc('month', min(txn_date))::date from transactions where user_id = auth.uid() and status = 'posted'));
  n := extract(year from age(m,q)) * 12 + extract(month from age(m,q)); if q is null or n < 1 then return 0; end if;
  select coalesce(-sum(e.base_amount),0) / n into r from live_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.user_id = auth.uid() and k.flow = fl and e.txn_date >= q and e.txn_date < m;
  return round(r, 2);
end $$;
create function app.goal_value(g goals, d date) returns numeric language sql stable set search_path = public, pg_temp as $$
  select case g.kind when 'manual' then coalesce(g.manual_amount,0) when 'passive' then app.month_avg('passive', d)
    else (select coalesce(sum(case when g.kind = 'debt_free' then -base else base end),0) from app.position(d) x where case g.kind when 'net_worth' then true when 'investments' then x.kind = 'investment'
      when 'linked' then x.id in (select ledger_account_id from goal_links where goal_id = g.id)
      else x.kind = 'payable' and (not exists (select 1 from goal_links where goal_id = g.id) or x.id in (select ledger_account_id from goal_links where goal_id = g.id)) end) end $$;
create function app.save_goal(gid uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare g goals; k text := coalesce(p->>'kind','net_worth'); sd date := coalesce(app.txt(p,'start_date')::date, app.today()); td date := app.txt(p,'target_date')::date; x text; fresh boolean; la ledger_accounts;
begin
  select * into g from goals where id = gid; fresh := g.id is null;
  if app.txt(p,'name') is null then raise exception 'Give the goal a name'; end if;
  if sd > app.today() then raise exception 'The start date is in the future'; end if;
  if td <= sd then raise exception 'The target date must be after the start date'; end if;
  if k <> 'debt_free' then perform app.num(p,'target_amount',true); end if;
  if k = 'linked' and jsonb_array_length(coalesce(p->'links','[]')) = 0 then raise exception 'Choose at least one account or investment'; end if;
  if fresh then insert into goals (id, user_id, name, kind, start_date) values (gid, auth.uid(), 'x', k, sd); end if;
  delete from goal_links where goal_id = gid;
  if k in ('linked','debt_free') then for x in select distinct jsonb_array_elements_text(coalesce(p->'links','[]')) loop
    select * into la from ledger_accounts where id = x::uuid and user_id = auth.uid() and deleted_at is null and kind = any(case when k = 'linked' then array['cash','investment','asset'] else array['payable'] end);
    if la.id is null then raise exception 'One of the linked records was not found'; end if;
    insert into goal_links (user_id, goal_id, ledger_account_id) values (auth.uid(), gid, la.id); end loop; end if;
  update goals set name = app.txt(p,'name'), description = app.txt(p,'description'), kind = k, target_amount = case when k <> 'debt_free' then app.num(p,'target_amount',true) end, start_date = sd, target_date = td,
    manual_amount = case when k = 'manual' then app.num(p,'manual_amount') end, monthly_target = nullif(app.num(p,'monthly_target'),0), expected_return = nullif(app.num(p,'expected_return'),0),
    priority = coalesce(app.txt(p,'priority'),'medium'), icon = coalesce(app.txt(p,'icon'),'target') where id = gid returning * into g;
  if k <> 'manual' or fresh then update goals set start_amount = app.goal_value(g, sd) where id = gid returning * into g; end if;
  if k = 'debt_free' and g.start_amount <= 0 then raise exception 'You had no debts on the start date, so there is nothing to clear'; end if;
end $$;

-- ---------- actions ----------
create function app.run(action text, p jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare rid uuid; tid uuid; b jsonb; r jsonb; la ledger_accounts; s schedules; g goals; x jsonb; d date; n int := 0; bad int := 0; msg text; k text; ev schedule_events;
begin
  if action = 'txn.post' then
    r := app.run_five(action, p - 'schedule_id' - 'schedule_due' - 'repeat'); tid := (r->>'transaction_id')::uuid;
    if app.txt(p,'schedule_id') is not null then perform app.occur((p->>'schedule_id')::uuid, p->>'schedule_due', 'recorded', tid); end if;
    if coalesce(app.txt(p,'repeat'),'once') <> 'once' then
      if p->>'type' not in ('income','expense','transfer','contribution','earning') then raise exception 'This cannot repeat'; end if;
      if (p->>'repeat') !~ '^(day|week|month):[0-9]{1,3}$' then raise exception 'Choose how often it repeats'; end if;
      x := p - 'client_id' - 'schedule_id' - 'schedule_due' - 'repeat' - 'date' - 'type' - 'reference'; d := (p->>'date')::date;
      insert into schedules (user_id, title, type, payload, unit, every, start_date, active_from) values (auth.uid(), app.schedule_title(p->>'type', x), p->>'type', x, split_part(p->>'repeat',':',1), split_part(p->>'repeat',':',2)::int, d, greatest(d + 1, app.today()));
    end if;
    return r;
  elsif action = 'txn.edit' then
    r := app.run_five(action, jsonb_set(p, '{txn}', (p->'txn') - 'repeat' - 'schedule_id' - 'schedule_due'));
    update schedule_events set transaction_id = (r->>'transaction_id')::uuid where transaction_id = (p->>'id')::uuid and user_id = auth.uid(); return r;
  elsif action = 'txn.void' then
    r := app.run_five(action, p);
    -- the date is due again, unless it records itself, which would bring the reversed entry straight back
    for ev in select e.* from schedule_events e where e.transaction_id = (p->>'id')::uuid and e.user_id = auth.uid() loop
      if (select mode from schedules where id = ev.schedule_id) = 'auto' then update schedule_events set state = 'skipped', transaction_id = null where schedule_id = ev.schedule_id and due_date = ev.due_date;
      else delete from schedule_events where schedule_id = ev.schedule_id and due_date = ev.due_date; end if; end loop;
    return r;
  elsif action = 'schedule.create' then rid := gen_random_uuid(); perform app.save_schedule(rid, p);
  elsif action = 'schedule.run' then
    for s in select * from schedules where user_id = auth.uid() and mode = 'auto' and not paused and deleted_at is null order by created_at loop
      begin
        for d in select x.x from app.due_dates(s, s.active_from, app.today()) x(x) where not exists (select 1 from schedule_events e where e.schedule_id = s.id and e.due_date = x.x) loop
          r := app.run_five('txn.post', s.payload || jsonb_build_object('type', s.type, 'date', d)); perform app.occur(s.id, d::text, 'recorded', (r->>'transaction_id')::uuid); n := n + 1;
        end loop;
      exception when others then get stacked diagnostics msg = message_text; bad := bad + 1; update schedules set last_error = msg where id = s.id; end;
    end loop;
    return jsonb_build_object('recorded', (select count(*) from schedule_events e where e.user_id = auth.uid() and e.created_at = now() and e.state = 'recorded'), 'failed', bad);
  elsif action like 'schedule.%' then
    select * into s from schedules where id = (p->>'id')::uuid and user_id = auth.uid() and deleted_at is null; rid := s.id; b := to_jsonb(s);
    if rid is null then raise exception 'That repeating item was not found'; end if;
    if action = 'schedule.update' then perform app.save_schedule(rid, p);
    elsif action = 'schedule.pause' then update schedules set paused = true where id = rid;
    elsif action = 'schedule.resume' then update schedules set paused = false, active_from = greatest(active_from, app.today()), last_error = null where id = rid;
    elsif action = 'schedule.delete' then update schedules set deleted_at = now() where id = rid;
    elsif action = 'schedule.skip' then perform app.occur(rid, p->>'due', 'skipped', null);
    elsif action = 'schedule.done' then
      if s.type <> 'reminder' then raise exception 'Record the transaction instead'; end if; perform app.occur(rid, p->>'due', 'done', null);
    elsif action = 'schedule.undo' then
      delete from schedule_events where schedule_id = rid and due_date = (p->>'due')::date and state <> 'recorded'; get diagnostics n = row_count;
      if n = 0 then raise exception 'There is nothing to undo on that date'; end if;
    else raise exception 'Unknown action %', action; end if;
  elsif action = 'budget.set' then
    select * into la from ledger_accounts where id = (p->>'category_id')::uuid and user_id = auth.uid() and class = 'expense' and kind = 'category' and flow in ('spending','cost'); rid := la.id;
    if rid is null then raise exception 'Choose an expense category'; end if; k := coalesce(app.txt(p,'period'),'month');
    d := date_trunc(k, coalesce(app.txt(p,'from')::date, app.today()))::date;
    if exists (select 1 from unnest(coalesce((select array_agg(v::int) from jsonb_array_elements_text(p->'alerts') v),'{75,90,100}')) v where v not between 1 and 500) then raise exception 'Alerts must be between 1 and 500 percent'; end if;
    delete from budgets where user_id = auth.uid() and category_id = rid and period = k and effective_from > d;
    insert into budgets (user_id, category_id, period, effective_from, amount, rollover, alerts) values (auth.uid(), rid, k, d, app.num(p,'amount'), coalesce((p->>'rollover')::boolean,false),
      coalesce((select array_agg(v::int order by v::int) from jsonb_array_elements_text(p->'alerts') v),'{75,90,100}'))
      on conflict (user_id, category_id, period, effective_from) do update set amount = excluded.amount, rollover = excluded.rollover, alerts = excluded.alerts;
  elsif action = 'goal.create' then rid := gen_random_uuid(); perform app.save_goal(rid, p);
  elsif action like 'goal.%' then
    select * into g from goals where id = (p->>'id')::uuid and user_id = auth.uid(); rid := g.id; b := to_jsonb(g);
    if rid is null then raise exception 'That goal was not found'; end if;
    if action = 'goal.update' then perform app.save_goal(rid, p);
    elsif action = 'goal.progress' then
      if g.kind <> 'manual' then raise exception 'This goal follows your records, so its progress updates itself'; end if;
      update goals set manual_amount = app.num(p,'manual_amount') where id = rid;
    elsif action = 'goal.status' then update goals set status = p->>'status', completed_on = case when p->>'status' = 'completed' then app.today() end where id = rid;
    elsif action = 'goal.delete' then delete from goals where id = rid;
    else raise exception 'Unknown action %', action; end if;
  elsif action = 'history.add' then
    d := app.day(p);
    if d >= (select min(txn_date) from transactions where user_id = auth.uid() and status = 'posted') then raise exception 'PesaTrack already works out your net worth from that date. Choose one before your first record.'; end if;
    insert into manual_net_worth (user_id, on_date, assets, debts, notes) values (auth.uid(), d, app.num(p,'assets'), app.num(p,'debts'), app.txt(p,'notes'))
      on conflict (user_id, on_date) do update set assets = excluded.assets, debts = excluded.debts, notes = excluded.notes returning id into rid;
  elsif action = 'history.remove' then
    select to_jsonb(m) into b from manual_net_worth m where id = (p->>'id')::uuid and user_id = auth.uid(); delete from manual_net_worth where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid;
    if rid is null then raise exception 'That record was not found'; end if;
  elsif action = 'notice.mark' then
    if jsonb_array_length(p->'keys') > 200 then raise exception 'Too many at once'; end if;
    insert into notice_state (user_id, key, state) select auth.uid(), v, p->>'state' from (select distinct v from jsonb_array_elements_text(p->'keys') v) z
      on conflict (user_id, key) do update set state = excluded.state, at = now() where notice_state.state <> 'dismissed';
    return '{}';
  elsif action = 'prefs.save' then
    if pg_column_size(p) > 20000 then raise exception 'That is too large to save'; end if;
    update profiles set notify = case when p ? 'notify' then nullif(p->'notify','null') else notify end, passive_target = case when p ? 'passive_target' then nullif(app.num(p,'passive_target'),0) else passive_target end where user_id = auth.uid();
  elsif action = 'category.create' and app.txt(p,'parent_id') is not null then
    select * into la from ledger_accounts where id = (p->>'parent_id')::uuid and user_id = auth.uid() and kind = 'category' and class = p->>'class' and flow in ('active','passive','spending');
    if la.id is null then raise exception 'Choose a main category of the same kind'; end if; if la.parent_id is not null then raise exception 'Choose a main category, not a subcategory'; end if;
    r := app.run_five(action, p || jsonb_build_object('passive', la.flow = 'passive')); update ledger_accounts set parent_id = la.id where id = (r->>'id')::uuid; return r;
  elsif action = 'category.update' then
    select * into la from ledger_accounts where id = (p->>'id')::uuid and user_id = auth.uid() and kind = 'category' and code is null; rid := la.id; b := to_jsonb(la);
    if rid is null then raise exception 'Only categories you added can be changed'; end if; if app.txt(p,'name') is null then raise exception 'Enter a name'; end if;
    update ledger_accounts set name = app.txt(p,'name'), archived_at = case when (p->>'archived')::boolean then coalesce(archived_at, now()) end where id = rid;
  else return app.run_five(action, p); end if;
  insert into audit_log (user_id, action, entity_id, before, after) values (auth.uid(), action, rid, b, p - 'client_id');
  return jsonb_build_object('id', rid, 'transaction_id', tid);
end $$;

-- ---------- reads ----------
create function app.spent(cat uuid, a date, b date) returns numeric language sql stable set search_path = public, pg_temp as $$
  select coalesce(sum(e.base_amount),0) from live_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.user_id = auth.uid() and (k.id = cat or k.parent_id = cat) and e.txn_date between a and b $$;
create function app.budget_line(cat uuid, pr text, at date) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare step interval := ('1 ' || pr)::interval; p0 date; d date; v budgets; carry numeric := 0; sp numeric := 0; last_day date;
begin
  select min(effective_from) into p0 from budgets where user_id = auth.uid() and category_id = cat and period = pr; d := p0;
  while d <= at loop
    select * into v from budgets where user_id = auth.uid() and category_id = cat and period = pr and effective_from <= d order by effective_from desc limit 1;
    last_day := (d + step)::date - 1; if not v.rollover or v.amount = 0 then carry := 0; end if;
    if d = at then return case when v.amount > 0 then jsonb_build_object('category_id',cat,'period',pr,'amount',v.amount::text,'carried',carry::text,'available',(v.amount+carry)::text,'spent',app.spent(cat,d,last_day)::text,'rollover',v.rollover,'alerts',to_jsonb(v.alerts),'since',v.effective_from) end; end if;
    if v.rollover then carry := greatest(v.amount + carry - app.spent(cat, d, last_day), 0); end if;
    d := (d + step)::date;
  end loop;
  return null;
end $$;
create function public.get_budgets(p_month date) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare tdy date := app.today(); m date := date_trunc('month', p_month)::date; y date := date_trunc('year', p_month)::date; c date := date_trunc('month', tdy)::date; q date; n int;
begin
  q := greatest((c - interval '3 months')::date, (select date_trunc('month', min(txn_date))::date from transactions where user_id = auth.uid() and status = 'posted'));
  n := coalesce(extract(year from age(c,q)) * 12 + extract(month from age(c,q)), 0);
  return jsonb_build_object('month',m,'today',tdy,'usual_months',greatest(n,0),
    'lines',(select coalesce(jsonb_agg(l || jsonb_build_object('name',x.name) order by x.name),'[]') from (select distinct b.category_id, b.period, k.name from budgets b join ledger_accounts k on k.id = b.category_id where b.user_id = auth.uid()) x,
      lateral app.budget_line(x.category_id, x.period, case x.period when 'month' then m else y end) l where l is not null),
    -- usual: monthly average. later: what is usually spent after today's day of the month.
    'categories',(select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'name',k.name,'parent_id',k.parent_id,'spent',z.sp::text,'year',z.yr::text,'usual',case when n > 0 then round(z.us/n,2)::text end,'later',case when n > 0 then round(z.lt/n,2)::text end) order by z.sp desc, k.name),'[]')
      from ledger_accounts k join lateral (select coalesce(sum(e.base_amount) filter (where e.txn_date >= m and e.txn_date < m + interval '1 month'),0) sp, coalesce(sum(e.base_amount) filter (where e.txn_date >= y and e.txn_date < y + interval '1 year'),0) yr,
        coalesce(sum(e.base_amount) filter (where e.txn_date >= q and e.txn_date < c),0) us, coalesce(sum(e.base_amount) filter (where e.txn_date >= q and e.txn_date < c and extract(day from e.txn_date) > extract(day from tdy)),0) lt
        from live_entries e where e.ledger_account_id = k.id and e.txn_date >= least(y, q)) z on true where k.user_id = auth.uid() and k.kind = 'category' and k.flow in ('spending','cost') and (z.sp <> 0 or z.yr <> 0 or z.us <> 0)));
end $$;

create function public.list_goals() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(g) - 'user_id' || jsonb_build_object('target_amount',g.target_amount::text,'start_amount',g.start_amount::text,'manual_amount',g.manual_amount::text,'monthly_target',g.monthly_target::text,'expected_return',g.expected_return::text,
    'current',app.goal_value(g, app.today())::text,'links',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'kind',x.kind,'base',x.base::text) order by x.name),'[]') from goal_links l join app.position(app.today()) x on x.id = l.ledger_account_id where l.goal_id = g.id))
    order by array_position(array['high','medium','low'], g.priority), g.target_date nulls last, g.created_at),'[]') from goals g where g.user_id = auth.uid() $$;

create function public.list_schedules() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(s) - 'user_id' - 'deleted_at' || jsonb_build_object(
    'currency',coalesce((select currency from ledger_accounts where id = coalesce(app.txt(s.payload,'account_id'), app.txt(s.payload,'from_id'), app.txt(s.payload,'investment_id'))::uuid), app.base()),
    'names',(select coalesce(jsonb_object_agg(id, name),'{}') from ledger_accounts where user_id = auth.uid() and id::text in (s.payload->>'account_id', s.payload->>'from_id', s.payload->>'to_id', s.payload->>'investment_id', s.payload->>'category_id')),
    'due',case when s.paused then '[]'::jsonb else (select coalesce(jsonb_agg(x order by x),'[]') from app.due_dates(s, s.active_from, app.today()) x where not exists (select 1 from schedule_events e where e.schedule_id = s.id and e.due_date = x)) end,
    'next',case when s.paused then null else (select min(x) from app.due_dates(s, app.today() + 1, app.today() + greatest(s.start_date - app.today(), 0) + 400 * s.every) x where not exists (select 1 from schedule_events e where e.schedule_id = s.id and e.due_date = x)) end,
    'recent',(select coalesce(jsonb_agg(jsonb_build_object('due',e.due_date,'state',e.state,'transaction_id',e.transaction_id) order by e.due_date desc),'[]') from (select * from schedule_events where schedule_id = s.id order by due_date desc limit 6) e))
    order by s.created_at),'[]') from schedules s where s.user_id = auth.uid() and s.deleted_at is null $$;
create function public.get_schedule_dates(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'date',d,'state',state,'transaction_id',tid) order by d),'[]') from (
    select s.id, e.due_date d, e.state, e.transaction_id tid from schedules s join schedule_events e on e.schedule_id = s.id where s.user_id = auth.uid() and s.deleted_at is null and e.due_date between p_from and least(p_to, p_from + 400)
    union all select s.id, x, null, null from schedules s, lateral app.due_dates(s, p_from, least(p_to, p_from + 400)) x where s.user_id = auth.uid() and s.deleted_at is null and not s.paused and not exists (select 1 from schedule_events e where e.schedule_id = s.id and e.due_date = x)) z $$;
create function public.list_notice_state() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_object_agg(key, state),'{}') from notice_state where user_id = auth.uid() and at > now() - interval '400 days' $$;

-- Closing balances are worked out from the ledger each time, so a backdated change corrects every later one.
create function public.get_history(p_unit text) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare tdy date := app.today(); f date; u text := case when p_unit in ('day','week','month','quarter','year') then p_unit else 'month' end;
begin
  select min(txn_date) into f from transactions where user_id = auth.uid() and status = 'posted';
  return jsonb_build_object('first_date',f,'today',tdy,'manual',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'date',on_date,'assets',assets::text,'debts',debts::text,'net',(assets-debts)::text,'notes',notes) order by on_date),'[]') from manual_net_worth where user_id = auth.uid() and (f is null or on_date < f)),
    'rows',(select coalesce(jsonb_agg(jsonb_build_object('date',c.d,'start',c.s,'net',v.net::text,'assets',(v.net+v.debt)::text,'cash',v.cash::text,'investments',v.inv::text,'receivable',v.rec::text,'property',v.ast::text,'debt',v.debt::text) order by c.d),'[]')
      from (select s, least((s + case u when 'quarter' then interval '3 months' else ('1 ' || u)::interval end)::date - 1, tdy) d from (select g::date s from generate_series(date_trunc(u, f::timestamp), tdy::timestamp, case u when 'quarter' then interval '3 months' else ('1 ' || u)::interval end) g order by g desc limit 120) z) c,
      lateral (select coalesce(sum(base),0) net, coalesce(sum(base) filter (where kind='cash'),0) cash, coalesce(sum(base) filter (where kind='investment'),0) inv, coalesce(sum(base) filter (where kind='asset'),0) ast, coalesce(sum(base) filter (where kind='receivable'),0) rec, coalesce(-sum(base) filter (where kind='payable'),0) debt from app.position(c.d)) v));
end $$;
-- Why net worth moved between the close of two days. The parts always add up to the change.
create function public.get_change(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with a as (select coalesce(sum(base),0) v from app.position(p_from)), b as (select coalesce(sum(base),0) v from app.position(p_to)),
  x as (select case when k.code = 'equity.opening' then 'added' when k.code = 'equity.external' then 'outside' when k.code = 'equity.adjustment' then 'corrections' when k.flow = 'active' then 'earned'
      when k.code in ('income.interest','income.coupon','income.lending_interest') then 'interest' when k.code in ('income.dividend','income.distribution') then 'dividends' when k.flow = 'passive' then 'other_passive' when k.flow = 'spending' then 'spending' when k.flow = 'cost' then 'costs'
      when k.flow = 'loss' or k.code = 'income.loan_recovery' then 'losses' when k.code = 'income.unrealised' then case when (select kind from ledger_accounts where id = e.subject_id) = 'asset' then 'asset_values' else 'investment_values' end
      when k.code = 'income.capital_gain' then case when e.base_amount < 0 then 'gains' else 'capital_losses' end else 'fx' end part, sum(-e.base_amount) v
    from live_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.user_id = auth.uid() and k.kind in ('category','equity') and e.txn_date > p_from and e.txn_date <= p_to group by 1),
  y as (select part, v from x where part <> 'fx' union all select 'fx', (select v from b) - (select v from a) - coalesce((select sum(v) from x where part <> 'fx'),0))
  select jsonb_build_object('from',p_from,'to',p_to,'net_from',(select v from a)::text,'net_to',(select v from b)::text,'parts',(select jsonb_object_agg(part, v::text) from y where v <> 0)) $$;

-- Income and spending by day, category and source.
create function public.get_flows(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('date',d,'category_id',cid,'name',cname,'parent_id',pid,'code',code,'flow',flow,'source',src,'source_id',sid,'cash',cash,'amount',a::text) order by d),'[]') from (
    select e.txn_date d, k.id cid, k.name cname, k.parent_id pid, k.code, k.flow, coalesce(ast.name, case when sub.kind in ('investment','receivable','payable','asset') then sub.name end, t.description, k.name) src, coalesce(ast.id, case when sub.kind in ('investment','receivable','payable','asset') then sub.id end) sid,
      not (t.type = 'earning' and coalesce(t.payload->>'destination','retained') in ('retained','reinvested')) cash, sum(case when k.class = 'income' then -e.base_amount else e.base_amount end) a
    from live_entries e join ledger_accounts k on k.id = e.ledger_account_id join transactions t on t.id = e.transaction_id left join ledger_accounts sub on sub.id = t.subject_id left join ledger_accounts ast on ast.id = app.txt(t.payload,'asset_id')::uuid and ast.user_id = auth.uid()
    where e.user_id = auth.uid() and k.flow in ('active','passive','spending','cost') and e.txn_date between p_from and p_to group by 1,2,3,4,5,6,7,8,9) z $$;
create function public.get_cash_flow(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with n as (select e.transaction_id, e.type, sum(e.base_amount) a from live_entries e join accounts c on c.id = e.ledger_account_id where e.user_id = auth.uid() and e.txn_date between p_from and p_to group by 1,2),
  o as (select coalesce(sum(base),0) v from app.position(p_from - 1) where kind = 'cash'), c as (select coalesce(sum(base),0) v from app.position(p_to) where kind = 'cash')
  select jsonb_build_object('opening',(select v from o)::text,'closing',(select v from c)::text,'rows',(select coalesce(jsonb_agg(jsonb_build_object('type',type,'in',i::text,'out',u::text) order by type),'[]') from (select type, coalesce(sum(a) filter (where a > 0),0) i, coalesce(-sum(a) filter (where a < 0),0) u from n group by 1) z where i <> 0 or u <> 0),
    'fx',((select v from c) - (select v from o) - coalesce((select sum(a) from n),0))::text) $$;
create function public.get_tax(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('date',x.txn_date,'type',x.type,'title',coalesce(x.description,x.name),'gross',x.gross::text,'tax',x.tax::text) order by x.txn_date),'[]') from (
    select t.txn_date, t.type, t.description, coalesce(case when s.kind = 'investment' then s.name end, f.name) name, -coalesce(sum(e.base_amount) filter (where k.class = 'income' and k.flow in ('active','passive','gain')),0) gross, sum(e.base_amount) filter (where k.code in ('expense.tax','expense.tax_direct') or p.code = 'expense.tax_direct') tax
    from transactions t join ledger_entries e on e.transaction_id = t.id join ledger_accounts k on k.id = e.ledger_account_id left join ledger_accounts p on p.id = k.parent_id left join ledger_accounts s on s.id = t.subject_id left join ledger_accounts f on f.id = t.from_id
    where t.user_id = auth.uid() and t.status = 'posted' and t.txn_date between p_from and p_to group by t.id, t.txn_date, t.type, t.description, s.kind, s.name, f.name) x where x.tax <> 0 $$;

create or replace function public.list_transactions(f jsonb default '{}') returns jsonb language sql stable set search_path = public, pg_temp as $$
  with aid as (select app.txt(f,'account_id')::uuid id),
  run as (select transaction_id, sum(amount) delta, (sum(sum(amount)) over (order by txn_date, seq))::text balance from live_entries, aid
          where ledger_account_id = aid.id and user_id = auth.uid() group by transaction_id, txn_date, seq),
  hit as (
    select t, r.delta, r.balance from transactions t cross join aid left join run r on r.transaction_id = t.id
    where t.user_id = auth.uid()
      and (aid.id is null or r.transaction_id is not null or t.subject_id = aid.id or t.from_id = aid.id or t.to_id = aid.id)
      and t.status = coalesce(app.txt(f,'status'),'posted')
      and (app.txt(f,'from') is null or t.txn_date >= (f->>'from')::date) and (app.txt(f,'to') is null or t.txn_date <= (f->>'to')::date)
      and (app.txt(f,'currency') is null or t.currency = f->>'currency')
      and (app.txt(f,'category_id') is null or exists (select 1 from ledger_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.transaction_id = t.id and (f->>'category_id')::uuid in (k.id, k.parent_id)))
      and (f->'types' is null or jsonb_array_length(f->'types') = 0 or f->'types' ? t.type)
      and (app.txt(f,'search') is null or strpos(lower(concat_ws(' ', t.description, t.reference, t.notes, t.amount::text,
        (select string_agg(name,' ') from ledger_accounts where id in (t.subject_id,t.from_id,t.to_id)))), lower(app.txt(f,'search'))) > 0))
  select jsonb_build_object('total',(select count(*) from hit),'rows',(select coalesce(jsonb_agg(app.txn_row(h.t) || jsonb_build_object('delta',h.delta::text,'balance',h.balance)),'[]')
    from (select * from hit order by (t).txn_date desc, (t).seq desc limit least(coalesce(app.txt(f,'limit')::int,50),2000) offset coalesce(app.txt(f,'offset')::int,0)) h))
$$;
create or replace function public.get_bootstrap() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform app.ensure_user();
  return jsonb_build_object('today',app.today(),'profile',(select to_jsonb(x) - 'user_id' from profiles x where user_id = auth.uid()),
    'has_transactions',exists (select 1 from transactions where user_id = auth.uid()),
    'categories',(select jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,'class',class,'flow',flow,'parent_id',parent_id) order by code nulls last, name) from ledger_accounts where user_id = auth.uid() and kind = 'category' and archived_at is null),
    'rates',(select coalesce(jsonb_agg(jsonb_build_object('currency',currency,'date',rate_date,'rate',rate::text) order by currency, rate_date desc),'[]') from exchange_rates where user_id = auth.uid()));
end $$;
create or replace function public.export_all() returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare t text; r jsonb := jsonb_build_object('app','PesaTrack','version',3,'exported_at',now()); x jsonb;
begin
  foreach t in array array['profiles','ledger_accounts','accounts','investments','interest_rates','people','loans','repayment_promises','loan_notes','liabilities','debt_promises','assets','exchange_rates','transactions','ledger_entries','budgets','goals','goal_links','schedules','schedule_events','notice_state','manual_net_worth','audit_log'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(q) - ''user_id''),''[]'') from public.%I q where user_id = auth.uid()', t) into x; r := r || jsonb_build_object(t, x);
  end loop;
  return r;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app' and p.proname in ('ensure_user','ensure_user_core','due_dates','occur','schedule_title','save_schedule','month_avg','goal_value','save_goal','run','run_five','spent','budget_line'))
       or (n.nspname = 'public' and p.proname in ('get_budgets','list_goals','list_schedules','get_schedule_dates','list_notice_state','get_history','get_change','get_flows','get_cash_flow','get_tax','list_transactions','get_bootstrap','export_all')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' or f.proname in ('due_dates','month_avg','goal_value','spent','budget_line') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
`;export{e as default};
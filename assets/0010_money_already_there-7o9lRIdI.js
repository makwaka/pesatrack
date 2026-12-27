var e=`-- An opening balance is money that was already there. It is entered on one day, but earlier records can come before that day,
-- so for net worth it counts from the first record on. Without this, spending from before that day made net worth start below zero and then jump.
-- Balances today, and the entries themselves, do not change.
create function app.first_day() returns date language sql stable set search_path = public, pg_temp as $$
  select min(txn_date) from transactions where user_id = auth.uid() and status = 'posted' $$;
create function app.opening_ids() returns setof uuid language sql stable set search_path = public, pg_temp as $$
  select distinct e.transaction_id from ledger_entries e join ledger_accounts k on k.id = e.ledger_account_id where k.user_id = auth.uid() and k.code = 'equity.opening' $$;
revoke all on function app.first_day() from public, anon, authenticated;
revoke all on function app.opening_ids() from public, anon, authenticated;
grant execute on function app.first_day() to authenticated;
grant execute on function app.opening_ids() to authenticated;

create or replace function app.position(as_of date) returns table (id uuid, name text, kind text, currency text, native numeric, base numeric)
language sql stable set search_path = public, pg_temp as $$
  select la.id, la.name, la.kind, la.currency, coalesce(s.n,0), round(coalesce(s.n,0) * coalesce(app.rate(la.currency, as_of), 0), 4)
  from ledger_accounts la left join (select ledger_account_id, sum(amount) n from live_entries where user_id = auth.uid() and (txn_date <= as_of or (as_of >= app.first_day() and transaction_id in (select app.opening_ids()))) group by 1) s on s.ledger_account_id = la.id
  where la.user_id = auth.uid() and la.kind in ('cash','investment','receivable','payable','asset') and la.deleted_at is null
$$;

create or replace function app.daily() returns table (d date, net numeric) language sql stable set search_path = public, pg_temp as $$
  with la as (select id, currency from ledger_accounts where user_id = auth.uid() and kind in ('cash','investment','receivable','payable','asset') and deleted_at is null),
  e as (select x.ledger_account_id id, case when x.transaction_id in (select app.opening_ids()) then app.first_day() else x.txn_date end d, sum(x.amount) a from live_entries x join la on la.id = x.ledger_account_id group by 1,2),
  days as (select distinct e.d from e union select r.rate_date from exchange_rates r where r.user_id = auth.uid() and r.rate_date between (select min(e.d) from e) and app.today()),
  run as (select days.d, la.currency, sum(coalesce(e.a,0)) over (partition by la.id order by days.d) v from days cross join la left join e on e.id = la.id and e.d = days.d)
  select run.d, sum(round(v * case when currency = app.base() then 1 else coalesce(app.rate(currency, run.d),0) end, 4)) from run group by run.d
$$;

create or replace function public.get_change(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with a as (select coalesce(sum(base),0) v from app.position(p_from)), b as (select coalesce(sum(base),0) v from app.position(p_to)),
  x as (select case when k.code = 'equity.opening' then 'added' when k.code = 'equity.external' then 'outside' when k.code = 'equity.adjustment' then 'corrections' when k.flow = 'active' then 'earned'
      when k.code in ('income.interest','income.coupon','income.lending_interest') then 'interest' when k.code in ('income.dividend','income.distribution') then 'dividends' when k.flow = 'passive' then 'other_passive' when k.flow = 'spending' then 'spending' when k.flow = 'cost' then 'costs'
      when k.flow = 'loss' or k.code = 'income.loan_recovery' then 'losses' when k.code = 'income.unrealised' then case when (select kind from ledger_accounts where id = e.subject_id) = 'asset' then 'asset_values' else 'investment_values' end
      when k.code = 'income.capital_gain' then case when e.base_amount < 0 then 'gains' else 'capital_losses' end else 'fx' end part, sum(-e.base_amount) v
    from live_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.user_id = auth.uid() and k.kind in ('category','equity') and case when k.code = 'equity.opening' then app.first_day() else e.txn_date end > p_from and case when k.code = 'equity.opening' then app.first_day() else e.txn_date end <= p_to group by 1),
  y as (select part, v from x where part <> 'fx' union all select 'fx', (select v from b) - (select v from a) - coalesce((select sum(v) from x where part <> 'fx'),0))
  select jsonb_build_object('from',p_from,'to',p_to,'net_from',(select v from a)::text,'net_to',(select v from b)::text,'parts',(select jsonb_object_agg(part, v::text) from y where v <> 0)) $$;

create or replace function public.get_cash_flow(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with n as (select e.transaction_id, e.type, sum(e.base_amount) a from live_entries e join accounts c on c.id = e.ledger_account_id where e.user_id = auth.uid() and case when e.type = 'opening' then app.first_day() else e.txn_date end between p_from and p_to group by 1,2),
  o as (select coalesce(sum(base),0) v from app.position(p_from - 1) where kind = 'cash'), c as (select coalesce(sum(base),0) v from app.position(p_to) where kind = 'cash')
  select jsonb_build_object('opening',(select v from o)::text,'closing',(select v from c)::text,'rows',(select coalesce(jsonb_agg(jsonb_build_object('type',type,'in',i::text,'out',u::text) order by type),'[]') from (select type, coalesce(sum(a) filter (where a > 0),0) i, coalesce(-sum(a) filter (where a < 0),0) u from n group by 1) z where i <> 0 or u <> 0),
    'fx',((select v from c) - (select v from o) - coalesce((select sum(a) from n),0))::text) $$;

create or replace function public.list_transactions(f jsonb default '{}') returns jsonb language sql stable set search_path = public, pg_temp as $$
  with aid as (select app.txt(f,'account_id')::uuid id),
  run as (select transaction_id, sum(amount) delta, (sum(sum(amount)) over (order by txn_date, seq) + coalesce(sum(case when max(type) = 'opening' then sum(amount) end) over (order by txn_date, seq rows between 1 following and unbounded following), 0))::text balance from live_entries, aid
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

create or replace function public.get_added() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('date',d,'kind',kind,'amount',v::text) order by d, kind),'[]') from (
    select app.first_day() d, k.kind, sum(e.base_amount) v from live_entries e join ledger_accounts k on k.id = e.ledger_account_id
    where e.user_id = auth.uid() and k.kind not in ('category','equity')
      and exists (select 1 from ledger_entries o join ledger_accounts q on q.id = o.ledger_account_id where o.transaction_id = e.transaction_id and q.code = 'equity.opening')
    group by 1, 2) z where v <> 0 $$;
`;export{e as default};
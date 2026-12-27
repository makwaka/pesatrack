var e=`-- Everything here runs with the caller's own rights, so row level security applies on top of the explicit filters.
create function app.inv_metrics(iid uuid) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare
  la ledger_accounts; r record; v numeric := 0; c numeric := 0; un numeric := 0; initial numeric := 0; added numeric := 0; opening_earn numeric := 0;
  withdrawn numeric := 0; cap_out numeric := 0; realised numeric := 0; paid numeric := 0; interest numeric := 0; dividends numeric := 0; other numeric := 0; growth numeric := 0;
  fees numeric := 0; taxes numeric := 0; part numeric; evs jsonb := '[]'; put numeric; took numeric; flow numeric; first_d date; last_val date; last_earn date; closed date;
  rt numeric; est numeric := 0; since date; mat numeric; inv investments; i numeric; dv numeric; ot numeric; g numeric; fe numeric; tx numeric; tdy date := app.today();
begin
  select * into la from ledger_accounts where id = iid and user_id = auth.uid();
  select * into inv from investments where id = iid and user_id = auth.uid();
  for r in
    select t.id, t.type, t.txn_date, t.payload, t.subject_id, t.fee, coalesce(m.delta,0) delta, coalesce(m.units,0) units
    from transactions t left join lateral (select sum(amount) delta, sum(e.units) units from ledger_entries e where e.transaction_id = t.id and e.ledger_account_id = iid) m on true
    where t.user_id = auth.uid() and t.status = 'posted' and (t.subject_id = iid or t.to_id = iid) order by t.txn_date, t.seq
  loop
    first_d := coalesce(first_d, r.txn_date); put := 0; took := 0; flow := 0; i := 0; dv := 0; ot := 0; g := 0; fe := 0; tx := 0;
    if r.subject_id = iid then
      -- results of this transaction by kind, in the investment's currency
      select coalesce(sum(x.a) filter (where x.code in ('income.interest','income.coupon')),0), coalesce(sum(x.a) filter (where x.code = 'income.dividend'),0),
        coalesce(sum(x.a) filter (where x.code in ('income.unrealised','income.capital_gain')),0),
        coalesce(sum(x.a) filter (where x.code like 'income.%' and x.code not in ('income.interest','income.coupon','income.dividend','income.unrealised','income.capital_gain','income.fx')),0),
        coalesce(-sum(x.a) filter (where x.code in ('expense.investment_fees','expense.bank_charges')),0), coalesce(-sum(x.a) filter (where x.code = 'expense.tax'),0)
      into i, dv, g, ot, fe, tx
      from (select k.code, -case when e.currency = la.currency then e.amount else e.base_amount / app.rate(la.currency, r.txn_date) end a
            from ledger_entries e join ledger_accounts k on k.id = e.ledger_account_id where e.transaction_id = r.id and k.kind = 'category') x;
    end if;
    if r.type = 'opening' then
      initial := app.num(r.payload,'capital'); c := c + initial; opening_earn := r.delta - initial; flow := -r.delta; put := initial;
    elsif r.type = 'contribution' or (r.type = 'inv_transfer' and r.subject_id <> iid) then
      if initial = 0 and added = 0 then initial := r.delta; else added := added + r.delta; end if;
      c := c + r.delta; put := r.delta; flow := -r.delta - fe;
    elsif r.type in ('inv_withdraw','inv_transfer') then
      took := -r.delta; part := case when v = 0 then 0 else round(c * took / v, 4) end;
      c := c - part; cap_out := cap_out + part; realised := realised + took - part; withdrawn := withdrawn + took; flow := took - fe;
    elsif r.type = 'inv_close' then
      took := app.num(r.payload,'proceeds'); cap_out := cap_out + c; realised := realised + took - c; c := 0; withdrawn := withdrawn + took; flow := took - fe; closed := r.txn_date;
    elsif r.type = 'earning' and coalesce(r.payload->>'destination','retained') in ('account','external') then
      flow := i + dv + ot + g - fe - tx + case when coalesce((r.payload->>'included')::boolean,false) then app.num(r.payload,'amount') - app.num(r.payload,'tax') - app.num(r.payload,'charges') else 0 end;
      paid := paid + flow;
    elsif r.type in ('inv_fee','inv_tax') and r.delta = 0 then flow := -(fe + tx); end if;
    v := v + r.delta; un := un + r.units;
    interest := interest + i; dividends := dividends + dv; other := other + ot; growth := growth + g; fees := fees + fe; taxes := taxes + tx;
    if r.type in ('valuation','opening') then last_val := r.txn_date; end if;
    if r.type = 'earning' then last_earn := r.txn_date; end if;
    evs := evs || jsonb_build_object('id',r.id,'type',r.type,'date',r.txn_date,'delta',r.delta::text,'value',v::text,'capital',c::text,'contributed',put::text,'withdrawn',took::text,
      'earned',(i+dv+ot-tx-fe)::text,'growth',g::text,'flow',flow::text);
  end loop;
  select annual_rate into rt from interest_rates where investment_id = iid and effective_from <= tdy order by effective_from desc limit 1;
  since := greatest(last_val, last_earn, (select max(effective_from) from interest_rates where investment_id = iid and effective_from <= tdy), first_d);
  if closed is null and rt is not null and v > 0 then
    est := round(v * case when inv.interest_method = 'compound' then power(1 + rt/100/inv.day_count, tdy - since) - 1 else rt/100/inv.day_count * (tdy - since) end, 2);
    if inv.maturity_date > tdy then mat := round(v * case when inv.interest_method = 'compound' then power(1 + rt/100/inv.day_count, inv.maturity_date - since) else 1 + rt/100/inv.day_count * (inv.maturity_date - since) end, 2); end if;
  end if;
  return jsonb_build_object('value',v::text,'units',un::text,'initial',initial::text,'additional',added::text,'contributed',(initial+added)::text,'capital_withdrawn',cap_out::text,
    'withdrawn',withdrawn::text,'net_capital',c::text,'interest',interest::text,'dividends',dividends::text,'other_income',other::text,'growth',growth::text,'opening_earnings',opening_earn::text,
    'unrealised',(v-c)::text,'realised',realised::text,'paid_out',paid::text,'fees',fees::text,'taxes',taxes::text,
    'earnings',(interest+dividends+other+growth+opening_earn-fees-taxes)::text,'first_date',first_d,'last_valuation',last_val,'closed_on',closed,
    'rate',rt::text,'estimated_accrued',est::text,'accrued_since',since,'maturity_value',mat::text,'events',evs);
end $$;

create function app.inv_row(iid uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select to_jsonb(i) - 'user_id' || jsonb_build_object('tax_rate',i.tax_rate::text,'target_amount',i.target_amount::text,'name',la.name,'currency',la.currency,'created_at',la.created_at,
    'archived',la.archived_at is not null) || m || jsonb_build_object('base_value', round((m->>'value')::numeric * app.rate(la.currency, app.today()),4)::text,
    'base_earnings', round((m->>'earnings')::numeric * app.rate(la.currency, app.today()),4)::text, 'base_contributed', round((m->>'contributed')::numeric * app.rate(la.currency, app.today()),4)::text)
  from investments i join ledger_accounts la on la.id = i.id, lateral app.inv_metrics(i.id) m where i.id = iid and i.user_id = auth.uid() and la.deleted_at is null
$$;
create function public.list_investments() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.inv_row(i.id) order by la.created_at), '[]') from investments i join ledger_accounts la on la.id = i.id where i.user_id = auth.uid() and la.deleted_at is null
$$;
create function public.get_investment(p_id uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select app.inv_row(p_id) || jsonb_build_object('rates', (select coalesce(jsonb_agg(jsonb_build_object('from',effective_from,'rate',annual_rate::text) order by effective_from desc),'[]')
    from interest_rates where investment_id = p_id and user_id = auth.uid()))
$$;

create function public.list_accounts() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(a) - 'user_id' || jsonb_build_object('name',la.name,'currency',la.currency,'archived',la.archived_at is not null,'balance',ps.native::text,'base_balance',ps.base::text,
    'opening_balance',(select o.amount::text from transactions o where o.subject_id = a.id and o.type = 'opening' and o.status = 'posted' limit 1),
    'last_activity',(select max(txn_date) from live_entries where ledger_account_id = a.id)) order by la.created_at),'[]')
  from accounts a join ledger_accounts la on la.id = a.id join app.position(app.today()) ps on ps.id = a.id where a.user_id = auth.uid()
$$;

create function app.loan_info(lid uuid) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare l loans; la ledger_accounts; pn people; tdy date := app.today(); lent numeric; back numeric; wo numeric; rec numeric; waived numeric; intr numeric; accr numeric; expd numeric;
  prin numeric; iout numeric; due date; first_due date; n int; settled date; b text[] := '{}'; first_d date; yr numeric; days int; st text;
begin
  select * into l from loans where id = lid and user_id = auth.uid();
  select * into la from ledger_accounts where id = lid; select * into pn from people where id = l.person_id;
  select coalesce(sum(amount) filter (where type='loan_disburse' and amount>0),0), coalesce(-sum(amount) filter (where type='loan_repay'),0), coalesce(-sum(amount) filter (where type='loan_writeoff'),0), min(txn_date) filter (where type='loan_disburse')
    into lent, back, wo, first_d from live_entries where ledger_account_id = lid;
  select coalesce(sum(amount) filter (where type='loan_recover'),0), coalesce(sum(amount) filter (where type='loan_waive'),0),
    coalesce(sum((payload->>'interest')::numeric) filter (where type='loan_repay' and app.txt(payload,'interest') is not null),0)
    + coalesce(sum((payload->>'excess')::numeric) filter (where type='loan_repay' and payload->>'excess_as'='interest' and app.txt(payload,'excess') is not null),0)
    into rec, waived, intr from transactions where subject_id = lid and status = 'posted';
  select promised_date into due from repayment_promises where loan_id = lid order by id desc limit 1;
  select promised_date into first_due from repayment_promises where loan_id = lid order by id limit 1;
  select count(*) into n from repayment_promises where loan_id = lid;
  prin := lent - back - wo;
  if l.interest_type in ('percent_month','percent_year') then
    yr := l.interest_value / 100 * case when l.interest_type = 'percent_month' then 12 else 1 end;
    select coalesce(round(sum(amount * (tdy - txn_date)) * yr / 365, 2),0) into accr from live_entries where ledger_account_id = lid;
    expd := accr + case when due > tdy then round(prin * yr * (due - tdy) / 365, 2) else 0 end;
  else accr := case l.interest_type when 'fixed' then l.interest_value when 'percent_flat' then round(lent * l.interest_value / 100, 2) else 0 end; expd := accr; end if;
  iout := case when prin = 0 and wo > 0 then 0 else greatest(accr - intr - waived, 0) end;
  if prin = 0 and iout = 0 and lent > 0 then select max(txn_date) into settled from transactions where subject_id = lid and status = 'posted' and type in ('loan_repay','loan_writeoff','loan_waive'); end if;
  days := due - tdy;
  if lent = 0 then st := 'cancelled'; b := array['cancelled'];
  elsif settled is not null then st := case when wo > 0 then 'written_off' else 'repaid' end; b := array[st];
  else
    st := 'open';
    if back + intr > 0 then b := b || 'partial'::text; end if;
    if due is null then b := b || 'no_date'::text; elsif days < 0 then b := b || 'overdue'::text; elsif days <= 7 then b := b || 'due_soon'::text; elsif back + intr = 0 then b := b || 'active'::text; end if;
  end if;
  return to_jsonb(l) - 'user_id' || jsonb_build_object('interest_value',l.interest_value::text,'recoverable_pct',l.recoverable_pct::text,'person',pn.name,'phone',pn.phone,'relationship',pn.relationship,
    'currency',la.currency,'archived',la.archived_at is not null,'date_lent',first_d,'lent',lent::text,'returned',back::text,'written_off',wo::text,'recovered',rec::text,'waived',waived::text,
    'interest_received',intr::text,'interest_accrued',accr::text,'interest_due',iout::text,'principal_due',prin::text,'total_due',(prin+iout)::text,'expected_total',(lent+expd)::text,
    'due',due,'original_due',first_due,'extensions',greatest(n-1,0),'days',days,'settled_on',settled,'state',st,'badges',to_jsonb(b),
    'base_due',round(prin * coalesce(app.rate(la.currency,tdy),0),4)::text,'fx',coalesce(app.rate(la.currency,tdy),0)::text);
end $$;
create function public.list_loans() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.loan_info(l.id) order by la.created_at desc),'[]') from loans l join ledger_accounts la on la.id = l.id where l.user_id = auth.uid() and la.deleted_at is null
$$;
create function public.get_loan(p_id uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select app.loan_info(l.id) || jsonb_build_object(
    'promises',(select coalesce(jsonb_agg(to_jsonb(x) - 'user_id' order by x.id),'[]') from repayment_promises x where x.loan_id = l.id),
    'notes_log',(select coalesce(jsonb_agg(to_jsonb(x) - 'user_id' order by x.id desc),'[]') from loan_notes x where x.loan_id = l.id))
  from loans l where l.id = p_id and l.user_id = auth.uid()
$$;
create function public.list_people() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) - 'user_id' order by x.name),'[]') from people x where x.user_id = auth.uid()
$$;

create function app.txn_row(t transactions) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id',t.id,'type',t.type,'date',t.txn_date,'created_at',t.created_at,'description',t.description,'reference',t.reference,'notes',t.notes,'status',t.status,
    'void_reason',t.void_reason,'replaces',t.replaces,'amount',t.amount::text,'currency',t.currency,'fee',t.fee::text,'payload',t.payload,'subject_id',t.subject_id,'from_id',t.from_id,'to_id',t.to_id,
    'subject',(select name from ledger_accounts where id = t.subject_id),'subject_kind',(select kind from ledger_accounts where id = t.subject_id),
    'from_name',(select name from ledger_accounts where id = t.from_id),'to_name',(select name from ledger_accounts where id = t.to_id))
$$;
create function public.list_transactions(f jsonb default '{}') returns jsonb language sql stable set search_path = public, pg_temp as $$
  with aid as (select app.txt(f,'account_id')::uuid id),
  run as (select transaction_id, sum(amount) delta, (sum(sum(amount)) over (order by txn_date, seq))::text balance from live_entries, aid
          where ledger_account_id = aid.id and user_id = auth.uid() group by transaction_id, txn_date, seq),
  hit as (
    select t, r.delta, r.balance from transactions t cross join aid left join run r on r.transaction_id = t.id
    where t.user_id = auth.uid()
      and (aid.id is null or r.transaction_id is not null or t.subject_id = aid.id or t.from_id = aid.id or t.to_id = aid.id)
      and t.status = coalesce(app.txt(f,'status'),'posted')
      and (app.txt(f,'from') is null or t.txn_date >= (f->>'from')::date) and (app.txt(f,'to') is null or t.txn_date <= (f->>'to')::date)
      and (f->'types' is null or jsonb_array_length(f->'types') = 0 or f->'types' ? t.type)
      and (app.txt(f,'search') is null or strpos(lower(concat_ws(' ', t.description, t.reference, t.notes, t.amount::text,
        (select string_agg(name,' ') from ledger_accounts where id in (t.subject_id,t.from_id,t.to_id)))), lower(app.txt(f,'search'))) > 0))
  select jsonb_build_object('total',(select count(*) from hit),'rows',(select coalesce(jsonb_agg(app.txn_row(h.t) || jsonb_build_object('delta',h.delta::text,'balance',h.balance)),'[]')
    from (select * from hit order by (t).txn_date desc, (t).seq desc limit least(coalesce(app.txt(f,'limit')::int,50),2000) offset coalesce(app.txt(f,'offset')::int,0)) h))
$$;
create function public.get_transaction(p_id uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with recursive chain as (select t.*, 0 depth from transactions t where t.id = p_id and t.user_id = auth.uid()
    union all select t.*, c.depth + 1 from transactions t join chain c on t.id = c.replaces where t.user_id = auth.uid())
  select app.txn_row(t) || jsonb_build_object(
    'entries',(select coalesce(jsonb_agg(jsonb_build_object('account',la.name,'kind',la.kind,'amount',e.amount::text,'currency',e.currency,'base',e.base_amount::text) order by e.amount desc),'[]')
      from ledger_entries e join ledger_accounts la on la.id = e.ledger_account_id where e.transaction_id = t.id),
    'earlier',(select coalesce(jsonb_agg(jsonb_build_object('payload',c.payload,'amount',c.amount::text,'date',c.txn_date,'saved_at',c.created_at,'replaced_at',c.voided_at,'reason',c.void_reason) order by c.depth),'[]') from chain c where c.depth > 0),
    'replaced_by',(select x.id from transactions x where x.replaces = t.id and x.user_id = auth.uid() limit 1))
  from transactions t where t.id = p_id and t.user_id = auth.uid()
$$;

create function public.get_overview() returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare t date := app.today(); m date := date_trunc('month', t)::date; r jsonb;
begin
  with p as (select * from app.position(t)),
  f as (select k.flow, k.code, sum(-e.base_amount) a from live_entries e join ledger_accounts k on k.id = e.ledger_account_id
        where e.user_id = auth.uid() and k.kind = 'category' and e.txn_date between m and t group by 1,2)
  select jsonb_build_object('today',t,'net_worth',coalesce(sum(base),0)::text,'assets',coalesce(sum(base) filter (where kind <> 'payable'),0)::text,'liabilities',coalesce(-sum(base) filter (where kind = 'payable'),0)::text,
    'cash',coalesce(sum(base) filter (where kind = 'cash'),0)::text,'investments',coalesce(sum(base) filter (where kind = 'investment'),0)::text,
    'receivable',coalesce(sum(base) filter (where kind = 'receivable'),0)::text,
    'spendable',coalesce(sum(base) filter (where kind = 'cash' and id in (select a.id from accounts a where a.spendable)),0)::text,
    'expected_receivable',coalesce(sum(round(base * (select l.recoverable_pct from loans l where l.id = p.id) / 100, 4)) filter (where kind = 'receivable'),0)::text,
    'net_yesterday',(select coalesce(sum(base),0) from app.position(t - 1))::text,'net_month_start',(select coalesce(sum(base),0) from app.position(m - 1))::text,
    'net_year_start',(select coalesce(sum(base),0) from app.position(date_trunc('year', t)::date - 1))::text,
    'first_date',(select min(txn_date) from transactions where user_id = auth.uid() and status = 'posted'),
    'income',(select coalesce(sum(a),0) from f where flow in ('active','passive'))::text,'passive',(select coalesce(sum(a),0) from f where flow = 'passive')::text,
    'expenses',(select coalesce(-sum(a),0) from f where flow in ('spending','cost'))::text,
    'invested',(select coalesce(sum(base_amount),0) from live_entries where user_id = auth.uid() and type = 'contribution' and txn_date between m and t and ledger_account_id in (select id from investments where user_id = auth.uid()))::text) into r from p;
  return r;
end $$;
create function public.net_worth_series(p_from date, p_to date) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with d as (select distinct least(g::date, p_to) d from generate_series(p_from, p_to + greatest(1,(p_to-p_from)/60), make_interval(days => greatest(1,(p_to-p_from)/60))) g)
  select coalesce(jsonb_agg(jsonb_build_object('date',d.d,'net',s.net::text,'cash',s.cash::text,'investments',s.inv::text,'receivable',s.rec::text,'debt',s.debt::text) order by d.d),'[]') from d,
  lateral (select coalesce(sum(base),0) net, coalesce(sum(base) filter (where kind='cash'),0) cash, coalesce(sum(base) filter (where kind='investment'),0) inv,
    coalesce(sum(base) filter (where kind='receivable'),0) rec, coalesce(-sum(base) filter (where kind='payable'),0) debt from app.position(d.d)) s
$$;
create function public.get_bootstrap() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform app.ensure_user();
  return jsonb_build_object('today',app.today(),'profile',(select to_jsonb(x) - 'user_id' from profiles x where user_id = auth.uid()),
    'has_transactions',exists (select 1 from transactions where user_id = auth.uid()),
    'categories',(select jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,'class',class,'flow',flow) order by code nulls last, name) from ledger_accounts where user_id = auth.uid() and kind = 'category' and archived_at is null),
    'rates',(select coalesce(jsonb_agg(jsonb_build_object('currency',currency,'date',rate_date,'rate',rate::text) order by currency, rate_date desc),'[]') from exchange_rates where user_id = auth.uid()));
end $$;
create function public.export_all() returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare t text; r jsonb := jsonb_build_object('app','PesaTrack','version',1,'exported_at',now()); x jsonb;
begin
  foreach t in array array['profiles','ledger_accounts','accounts','investments','interest_rates','people','loans','repayment_promises','loan_notes','liabilities','exchange_rates','transactions','ledger_entries','audit_log'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(q) - ''user_id''),''[]'') from public.%I q where user_id = auth.uid()', t) into x;
    r := r || jsonb_build_object(t, x);
  end loop;
  return r;
end $$;

-- ---------- permissions ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname, p.proname, p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' or (n.nspname = 'public' and p.proname in ('execute_action','list_investments','get_investment','list_accounts','list_loans','get_loan','list_people','list_transactions','get_transaction','get_overview','net_worth_series','get_bootstrap','export_all')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' or f.proname in ('base','today','rate','txt','num','position','inv_metrics','inv_row','loan_info','txn_row') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
revoke all on schema app from public;
grant usage on schema app to authenticated;
`;export{e as default};
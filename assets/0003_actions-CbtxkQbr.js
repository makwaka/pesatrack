var e=`create function app.ensure_user() returns void language plpgsql set search_path = public, pg_temp as $$
declare uid uuid := auth.uid();
begin
  if exists (select 1 from profiles where user_id = uid) then return; end if;
  insert into profiles (user_id) values (uid) on conflict do nothing;
  insert into ledger_accounts (user_id, class, kind, code, name, flow)
  select uid, c, k, code, n, f from (values
    ('equity','equity','equity.opening','Opening balances','none'),
    ('equity','equity','equity.external','Outside tracked accounts','none'),
    ('equity','equity','equity.adjustment','Balance corrections','none'),
    ('income','category','income.salary','Salary','active'),
    ('income','category','income.freelance','Freelancing','active'),
    ('income','category','income.business','Business income','active'),
    ('income','category','income.consulting','Consulting','active'),
    ('income','category','income.commission','Commissions','active'),
    ('income','category','income.work_bonus','Work bonus','active'),
    ('income','category','income.side_hustle','Side hustle','active'),
    ('income','category','income.gift','Gifts received','active'),
    ('income','category','income.other','Other income','active'),
    ('income','category','income.interest','Interest','passive'),
    ('income','category','income.dividend','Dividends','passive'),
    ('income','category','income.coupon','Bond coupons','passive'),
    ('income','category','income.rent','Rental income','passive'),
    ('income','category','income.distribution','Business and chama distributions','passive'),
    ('income','category','income.bonus','Investment bonus','passive'),
    ('income','category','income.other_investment','Other investment earnings','passive'),
    ('income','category','income.lending_interest','Interest from money lent','passive'),
    ('income','category','income.unrealised','Change in investment value','gain'),
    ('income','category','income.capital_gain','Capital gains','gain'),
    ('income','category','income.fx','Exchange gains and losses','gain'),
    ('income','category','income.loan_recovery','Recovered write-offs','gain'),
    ('expense','category','expense.rent','Rent and housing','spending'),
    ('expense','category','expense.food','Food and groceries','spending'),
    ('expense','category','expense.transport','Transport','spending'),
    ('expense','category','expense.fuel','Fuel','spending'),
    ('expense','category','expense.electricity','Electricity','spending'),
    ('expense','category','expense.water','Water','spending'),
    ('expense','category','expense.internet','Internet','spending'),
    ('expense','category','expense.airtime','Airtime','spending'),
    ('expense','category','expense.healthcare','Healthcare','spending'),
    ('expense','category','expense.insurance','Insurance','spending'),
    ('expense','category','expense.education','Education','spending'),
    ('expense','category','expense.family','Family support','spending'),
    ('expense','category','expense.entertainment','Entertainment','spending'),
    ('expense','category','expense.shopping','Shopping','spending'),
    ('expense','category','expense.travel','Travel','spending'),
    ('expense','category','expense.vehicle','Vehicle maintenance','spending'),
    ('expense','category','expense.business','Business expenses','spending'),
    ('expense','category','expense.subscriptions','Subscriptions','spending'),
    ('expense','category','expense.bank_charges','Bank and M-Pesa charges','spending'),
    ('expense','category','expense.charity','Charity','spending'),
    ('expense','category','expense.other','Other expenses','spending'),
    ('expense','category','expense.loan_interest','Loan interest','cost'),
    ('expense','category','expense.penalties','Loan fees and penalties','cost'),
    ('expense','category','expense.tax','Taxes','cost'),
    ('expense','category','expense.investment_fees','Investment fees','cost'),
    ('expense','category','expense.bad_debt','Loans written off','loss')
  ) v(c,k,code,n,f);
end $$;

create function app.new_ledger(p jsonb, k text, nm text) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare r uuid; cur text := upper(coalesce(app.txt(p,'currency'), app.base()));
begin
  if nm is null then raise exception 'Enter a name'; end if;
  if cur !~ '^[A-Z]{3}$' then raise exception 'Use a three-letter currency code, such as KES'; end if;
  insert into ledger_accounts (user_id, class, kind, name, currency)
  values (auth.uid(), case when k = 'payable' then 'liability' else 'asset' end, k, nm, cur) returning id into r;
  return r;
end $$;

create function app.person(p jsonb) returns uuid language plpgsql set search_path = public, pg_temp as $$
declare r uuid;
begin
  if app.txt(p,'person_id') is not null then
    select id into r from people where id = (p->>'person_id')::uuid and user_id = auth.uid();
    if r is null then raise exception 'That person was not found'; end if;
    return r;
  end if;
  if app.txt(p,'person_name') is null then raise exception 'Enter the borrower''s name'; end if;
  insert into people (user_id, name, phone, relationship) values (auth.uid(), app.txt(p,'person_name'), app.txt(p,'phone'), app.txt(p,'relationship')) returning id into r;
  return r;
end $$;

create function app.promise(lid uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare d date; agreed date := app.day(p);
begin
  begin d := (p->>'promised_date')::date; exception when others then raise exception 'Enter a valid repayment date'; end;
  if d is null then raise exception 'Enter the new repayment date'; end if;
  if d < agreed then raise exception 'The repayment date cannot be before the date it was agreed'; end if;
  insert into repayment_promises (user_id, loan_id, promised_date, agreed_on, reason, notes) values (auth.uid(), lid, d, agreed, app.txt(p,'reason'), app.txt(p,'promise_notes'));
end $$;

create function app.save_loan_terms(lid uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare it text := coalesce(app.txt(p,'interest_type'),'none');
begin
  if it <> 'none' and app.num(p,'interest_value') = 0 then raise exception 'Enter the interest'; end if;
  update loans set purpose = coalesce(app.txt(p,'purpose'),'Other'), payment_method = app.txt(p,'payment_method'), arrangement = app.txt(p,'arrangement'),
    interest_type = it, interest_value = case when it = 'none' then 0 else app.num(p,'interest_value') end,
    collateral = app.txt(p,'collateral'), notes = app.txt(p,'notes'), recovery = coalesce(app.txt(p,'recovery'),'expected'),
    recoverable_pct = coalesce(app.txt(p,'recoverable_pct')::numeric, 100) where id = lid;
end $$;

create function app.save_account(aid uuid, p jsonb) returns void language sql set search_path = public, pg_temp as $$
  update accounts set category = coalesce(app.txt(p,'category'),'Other'), institution = app.txt(p,'institution'), mask = app.txt(p,'mask'),
    color = coalesce(app.txt(p,'color'),'#047857'), icon = coalesce(app.txt(p,'icon'),'wallet'), spendable = coalesce((p->>'spendable')::boolean, true),
    opened_on = app.txt(p,'opened_on')::date, notes = app.txt(p,'notes') where id = aid;
$$;
create function app.save_investment(aid uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
begin
  update investments set category = coalesce(app.txt(p,'category'),'Other investments'), institution = app.txt(p,'institution'),
    risk = app.txt(p,'risk'), liquidity = app.txt(p,'liquidity'), maturity_date = app.txt(p,'maturity_date')::date, lock_until = app.txt(p,'lock_until')::date,
    interest_method = coalesce(app.txt(p,'interest_method'),'compound'), interest_frequency = app.txt(p,'interest_frequency'), dividend_frequency = app.txt(p,'dividend_frequency'),
    day_count = coalesce(app.txt(p,'day_count')::int,365), tax_rate = app.txt(p,'tax_rate')::numeric,
    target_amount = nullif(app.num(p,'target_amount'),0), purpose = app.txt(p,'purpose'), notes = app.txt(p,'notes') where id = aid;
end $$;
create function app.set_interest(iid uuid, r numeric, d date) returns void language sql set search_path = public, pg_temp as $$
  insert into interest_rates (user_id, investment_id, effective_from, annual_rate) values (auth.uid(), iid, d, r)
  on conflict (investment_id, effective_from) do update set annual_rate = excluded.annual_rate;
$$;

create function app.run(action text, p jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare rid uuid; tid uuid; old transactions; b jsonb; ids uuid[]; la ledger_accounts; r numeric;
begin
  if action = 'txn.post' then
    if p->>'type' = 'opening' and app.txt(p,'subject_id') is null then raise exception 'Missing subject'; end if;
    tid := app.post(p); rid := tid;
  elsif action = 'txn.void' then
    old := app.void((p->>'id')::uuid, coalesce(app.txt(p,'reason'),'Reversed')); rid := old.id; b := old.payload;
  elsif action = 'txn.edit' then
    select array_agg(ledger_account_id) into ids from ledger_entries e join transactions t on t.id = e.transaction_id where t.id = (p->>'id')::uuid and t.user_id = auth.uid();
    old := app.void((p->>'id')::uuid, '__edit');
    if old.type <> p->'txn'->>'type' then raise exception 'The type of a transaction cannot be changed. Reverse it and add a new one.'; end if;
    ids := coalesce(ids,'{}') || old.subject_id;
    update transactions set void_reason = coalesce(app.txt(p,'reason'),'Edited') where id = old.id;
    for la in select * from ledger_accounts where id = any(ids) and kind in ('cash','investment') loop perform app.reflow(la.id, old.txn_date); end loop;
    tid := app.post(p->'txn', old.id, old.seq); perform app.settle(ids, old.txn_date);
    rid := tid; b := old.payload;
  elsif action = 'txn.note' then
    update transactions set notes = app.txt(p,'notes'), payload = payload || jsonb_build_object('notes', app.txt(p,'notes'))
      where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid;
  elsif action = 'account.create' then
    rid := app.new_ledger(p,'cash',app.txt(p,'name'));
    insert into accounts (id, user_id, category) values (rid, auth.uid(), 'Other'); perform app.save_account(rid, p);
    tid := app.post(jsonb_build_object('type','opening','subject_id',rid,'value',coalesce(app.txt(p,'opening_balance'),'0'),'date',p->>'date'));
  elsif action = 'investment.create' then
    rid := app.new_ledger(p,'investment',app.txt(p,'name'));
    insert into investments (id, user_id, category) values (rid, auth.uid(), 'Other investments'); perform app.save_investment(rid, p);
    if app.txt(p,'annual_rate') is not null then perform app.set_interest(rid, app.num(p,'annual_rate'), app.day(p)); end if;
    if coalesce((p->>'existing')::boolean,false) then
      tid := app.post(jsonb_build_object('type','opening','subject_id',rid,'value',p->>'value','capital',app.num(p,'capital',true)::text,'units',p->>'units','date',p->>'date'));
    elsif app.txt(p,'amount') is not null then
      tid := app.post(jsonb_build_object('type','contribution','investment_id',rid,'amount',p->>'amount','to_amount',p->>'to_amount','account_id',p->>'account_id',
        'fee',p->>'fee','units',p->>'units','reference',p->>'reference','date',p->>'date'));
    end if;
  elsif action = 'loan.create' then
    declare pid uuid := app.person(p); begin
      rid := app.new_ledger(p,'receivable',(select name from people where id = pid));
      insert into loans (id, user_id, person_id, purpose) values (rid, auth.uid(), pid, 'Other'); perform app.save_loan_terms(rid, p);
      tid := app.post(jsonb_build_object('type','loan_disburse','loan_id',rid,'amount',p->>'amount','to_amount',p->>'to_amount','source',p->>'source','account_id',p->>'account_id',
        'fee',p->>'fee','reference',p->>'reference','payment_method',p->>'payment_method','date',p->>'date'));
      if app.txt(p,'promised_date') is not null then perform app.promise(rid, p - 'reason'); end if;
    end;
  elsif action = 'debt.create' then
    rid := app.new_ledger(p,'payable',app.txt(p,'lender'));
    insert into liabilities (id, user_id, category, lender, purpose, due_date, notes) values (rid, auth.uid(), coalesce(app.txt(p,'category'),'Other debts'), p->>'lender', app.txt(p,'purpose'), app.txt(p,'due_date')::date, app.txt(p,'notes'));
    tid := app.post(jsonb_build_object('type','debt_draw','liability_id',rid,'amount',p->>'amount','source',p->>'source','account_id',p->>'account_id','fee',p->>'fee','date',p->>'date'));
  elsif action in ('account.update','investment.update','loan.update') then
    la := app.acct(p->>'id', case split_part(action,'.',1) when 'account' then 'cash' when 'investment' then 'investment' else 'receivable' end, 'a record'); rid := la.id;
    if action = 'loan.update' then select to_jsonb(l) into b from loans l where id = rid; perform app.save_loan_terms(rid, p);
    else
      if app.txt(p,'name') is null then raise exception 'Enter a name'; end if;
      if action = 'account.update' then select to_jsonb(x) into b from accounts x where id = rid; perform app.save_account(rid, p);
      else select to_jsonb(x) into b from investments x where id = rid; perform app.save_investment(rid, p); end if;
      b := b || jsonb_build_object('name', la.name); update ledger_accounts set name = app.txt(p,'name') where id = rid;
    end if;
  elsif action = 'investment.rate' then
    la := app.acct(p->>'id','investment','an investment'); rid := la.id; perform app.set_interest(rid, app.num(p,'annual_rate'), app.day(p));
  elsif action = 'loan.extend' then
    la := app.acct(p->>'id','receivable','a loan'); rid := la.id; perform app.promise(rid, p);
  elsif action = 'loan.note' then
    la := app.acct(p->>'id','receivable','a loan'); rid := la.id;
    if app.txt(p,'body') is null then raise exception 'Write a note first'; end if;
    insert into loan_notes (user_id, loan_id, body) values (auth.uid(), rid, p->>'body');
  elsif action = 'person.update' then
    select to_jsonb(x), x.id into b, rid from people x where id = (p->>'id')::uuid and user_id = auth.uid();
    if rid is null then raise exception 'That person was not found'; end if;
    if app.txt(p,'name') is null then raise exception 'Enter a name'; end if;
    update people set name = app.txt(p,'name'), phone = app.txt(p,'phone'), relationship = app.txt(p,'relationship'), notes = app.txt(p,'notes') where id = rid;
    update ledger_accounts set name = app.txt(p,'name') where user_id = auth.uid() and id in (select id from loans where person_id = rid);
  elsif action in ('record.archive','record.restore','record.delete') then
    select * into la from ledger_accounts where id = (p->>'id')::uuid and user_id = auth.uid() and kind not in ('category','equity') and deleted_at is null;
    if la.id is null then raise exception 'That record was not found'; end if; rid := la.id;
    if action = 'record.delete' then
      if exists (select 1 from live_entries where ledger_account_id = rid or subject_id = rid) then
        raise exception 'This has transactions, so it cannot be deleted. Reverse them first, or archive it.'; end if;
      update ledger_accounts set deleted_at = now() where id = rid;
    else update ledger_accounts set archived_at = case when action = 'record.archive' then now() end where id = rid; end if;
  elsif action = 'category.create' then
    if p->>'class' not in ('income','expense') then raise exception 'Choose income or expense'; end if;
    insert into ledger_accounts (user_id, class, kind, name, flow) values (auth.uid(), p->>'class', 'category', coalesce(app.txt(p,'name'),''),
      case when p->>'class' = 'expense' then 'spending' when (p->>'passive')::boolean then 'passive' else 'active' end) returning id into rid;
  elsif action = 'rate.set' then
    r := app.num(p,'rate',true);
    if upper(p->>'currency') = app.base() then raise exception 'That is your main currency'; end if;
    insert into exchange_rates (user_id, currency, rate_date, rate) values (auth.uid(), upper(p->>'currency'), app.day(p), r)
      on conflict (user_id, currency, rate_date) do update set rate = excluded.rate, updated_at = now();
  elsif action = 'profile.update' then
    select to_jsonb(x) into b from profiles x where user_id = auth.uid();
    if app.txt(p,'base_currency') is not null and p->>'base_currency' <> app.base() and exists (select 1 from transactions where user_id = auth.uid()) then
      raise exception 'Your main currency is fixed once you have transactions'; end if;
    update profiles set display_name = coalesce(p->>'display_name', display_name), base_currency = coalesce(app.txt(p,'base_currency'), base_currency),
      theme = coalesce(app.txt(p,'theme'), theme), hide_on_open = coalesce((p->>'hide_on_open')::boolean, hide_on_open) where user_id = auth.uid();
  else raise exception 'Unknown action %', action; end if;
  if action = 'txn.note' and rid is null then raise exception 'That transaction was not found'; end if;
  insert into audit_log (user_id, action, entity_id, before, after) values (auth.uid(), action, rid, b, p - 'client_id');
  return jsonb_build_object('id', rid, 'transaction_id', tid);
end $$;

create function app.position(as_of date) returns table (id uuid, name text, kind text, currency text, native numeric, base numeric)
language sql stable set search_path = public, pg_temp as $$
  select la.id, la.name, la.kind, la.currency, coalesce(s.n,0), round(coalesce(s.n,0) * coalesce(app.rate(la.currency, as_of), 0), 4)
  from ledger_accounts la left join (select ledger_account_id, sum(amount) n from live_entries where user_id = auth.uid() and txn_date <= as_of group by 1) s on s.ledger_account_id = la.id
  where la.user_id = auth.uid() and la.kind in ('cash','investment','receivable','payable','asset') and la.deleted_at is null
$$;

-- The single way in. A preview runs the real action and rolls it back, so the two cannot disagree.
create function public.execute_action(action text, p jsonb, dry_run boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); res jsonb; cid uuid; before jsonb; msg text;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  perform app.ensure_user();
  if not dry_run then
    cid := (p->>'client_id')::uuid;
    if cid is null then raise exception 'Missing client_id'; end if;
    select result into res from requests where user_id = uid and client_id = cid;
    if res is not null then return res || '{"duplicate":true}'; end if;
    res := app.run(action, p);
    insert into requests (user_id, client_id, result) values (uid, cid, res);
    return res;
  end if;
  begin
    select coalesce(jsonb_object_agg(x.id, x.native::text),'{}') || jsonb_build_object('net', coalesce(sum(x.base),0)::text) into before from app.position(app.today()) x;
    perform app.run(action, p);
    select jsonb_build_object('net_before', before->>'net', 'net_after', coalesce(sum(x.base),0)::text, 'changes',
      coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'kind',x.kind,'currency',x.currency,'before',coalesce(before->>x.id::text,'0'),'after',x.native::text))
        filter (where x.native <> coalesce((before->>x.id::text)::numeric,0)), '[]')) into res from app.position(app.today()) x;
    raise exception using errcode = 'PTDRY', message = res::text;
  exception when sqlstate 'PTDRY' then get stacked diagnostics msg = message_text;
  end;
  return msg::jsonb;
end $$;
`;export{e as default};
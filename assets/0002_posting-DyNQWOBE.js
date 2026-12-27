var e=`-- ---------- helpers ----------
create function app.base() returns text language sql stable set search_path = public, pg_temp as
$$ select coalesce((select base_currency from profiles where user_id = auth.uid()), 'KES') $$;
create function app.today() returns date language sql stable set search_path = public, pg_temp as
$$ select (now() at time zone coalesce((select timezone from profiles where user_id = auth.uid()), 'Africa/Nairobi'))::date $$;
create function app.rate(cur text, d date) returns numeric language sql stable set search_path = public, pg_temp as
$$ select case when cur = app.base() then 1 else
     (select rate from exchange_rates where user_id = auth.uid() and currency = cur and rate_date <= d order by rate_date desc limit 1) end $$;

create function app.txt(p jsonb, k text) returns text language sql immutable as $$ select nullif(trim(p->>k), '') $$;
create function app.num(p jsonb, k text, required boolean default false) returns numeric language plpgsql immutable as $$
declare s text := nullif(trim(p->>k), ''); n numeric; label text := replace(k, '_', ' ');
begin
  if s is null then
    if required then raise exception 'Enter the %', label; end if;
    return 0;
  end if;
  if s !~ '^-?[0-9]+(\\.[0-9]+)?$' then raise exception 'The % is not a valid number', label; end if;
  n := s::numeric;
  if n < 0 then raise exception 'The % cannot be negative', label; end if;
  if required and n = 0 and k <> 'value' and k <> 'stated_balance' and k <> 'proceeds' then raise exception 'The % must be more than zero', label; end if;
  if n >= 1e14 then raise exception 'The % is too large', label; end if;
  if k <> 'units' and n <> round(n, 4) then raise exception 'The % has too many decimal places', label; end if;
  return n;
end $$;
create function app.day(p jsonb, k text default 'date') returns date language plpgsql stable set search_path = public, pg_temp as $$
declare d date;
begin
  begin d := (p->>k)::date; exception when others then raise exception 'Enter a valid date'; end;
  if d is null then raise exception 'Enter a date'; end if;
  if d < date '1950-01-01' then raise exception 'That date is too far in the past'; end if;
  if d > app.today() then raise exception 'That date is in the future. PesaTrack records what has already happened.'; end if;
  return d;
end $$;

create function app.acct(aid text, k text, what text) returns ledger_accounts language plpgsql stable set search_path = public, pg_temp as $$
declare r ledger_accounts;
begin
  if nullif(aid,'') is null then raise exception 'Choose %', what; end if;
  select * into r from ledger_accounts where id = aid::uuid and user_id = auth.uid() and kind = k and deleted_at is null;
  if r.id is null then raise exception 'That record was not found: %', what; end if;
  return r;
end $$;
create function app.sys(c text) returns uuid language plpgsql stable set search_path = public, pg_temp as $$
declare r uuid;
begin
  select id into r from ledger_accounts where user_id = auth.uid() and code = c;
  if r is null then raise exception 'Unknown category %', c; end if;
  return r;
end $$;
create function app.balance(aid uuid, upto date default null) returns numeric language sql stable set search_path = public, pg_temp as
$$ select coalesce(sum(amount),0) from live_entries where ledger_account_id = aid and user_id = auth.uid() and (upto is null or txn_date <= upto) $$;

create function app.add(tid uuid, aid uuid, amt numeric, cur text, d date, u numeric default null) returns void
language plpgsql set search_path = public, pg_temp as $$
declare r numeric;
begin
  if amt = 0 and coalesce(u,0) = 0 then return; end if;
  r := app.rate(cur, d);
  if r is null then raise exception 'Add a % exchange rate dated on or before % first (Settings, Exchange rates)', cur, to_char(d,'DD Mon YYYY'); end if;
  insert into ledger_entries (user_id, transaction_id, ledger_account_id, amount, currency, base_amount, units)
  values (auth.uid(), tid, aid, amt, cur, round(amt * r, 4), nullif(u,0));
end $$;
-- Cross-currency movements leave a small base difference: that is the exchange gain or loss.
create function app.seal(tid uuid, d date) returns void language plpgsql set search_path = public, pg_temp as $$
declare s numeric; n int;
begin
  select coalesce(sum(base_amount),0), count(distinct currency) into s, n from ledger_entries where transaction_id = tid;
  if s = 0 then return; end if;
  if n > 1 or abs(s) < 0.01 then perform app.add(tid, app.sys('income.fx'), -s, app.base(), d);
  else raise exception 'This entry does not balance (off by %)', s; end if;
end $$;

-- ---------- statements of fact ----------
-- Opening balances, valuations, reconciliations and closures say what a balance WAS.
-- Their entries are the unexplained difference, so they are rebuilt when earlier history changes.
create function app.reflow(aid uuid, since date) returns void language plpgsql set search_path = public, pg_temp as $$
declare r transactions; la ledger_accounts; bal numeric; un numeric; diff numeric; dest ledger_accounts; ext uuid; stated numeric; fee numeric; got numeric;
begin
  select * into la from ledger_accounts where id = aid and user_id = auth.uid();
  for r in select * from transactions where subject_id = aid and user_id = auth.uid() and status = 'posted'
      and type in ('opening','valuation','reconcile','inv_close') and txn_date >= since order by txn_date, seq loop
    delete from ledger_entries where transaction_id = r.id;
    select coalesce(sum(amount),0), coalesce(sum(units),0) into bal, un from live_entries
      where ledger_account_id = aid and (txn_date, seq) < (r.txn_date, r.seq);
    if r.type = 'inv_close' then
      got := app.num(r.payload,'proceeds',true); fee := app.num(r.payload,'fee');
      if fee > got then raise exception 'The fee is more than the proceeds'; end if;
      diff := got - bal;
      perform app.add(r.id, aid, -bal, la.currency, r.txn_date, -un);
      perform app.add(r.id, app.sys('expense.investment_fees'), fee, la.currency, r.txn_date);
      if app.txt(r.payload,'account_id') is null then
        perform app.add(r.id, app.sys('equity.external'), got - fee, la.currency, r.txn_date);
      else
        dest := app.acct(r.payload->>'account_id','cash','the receiving account');
        perform app.add(r.id, dest.id, case when dest.currency = la.currency then got - fee else app.num(r.payload,'to_amount',true) end, dest.currency, r.txn_date);
      end if;
      perform app.add(r.id, app.sys('income.capital_gain'), -diff, la.currency, r.txn_date);
      update transactions set amount = got where id = r.id;
    else
      stated := app.num(r.payload, case when r.type = 'reconcile' then 'stated_balance' else 'value' end, true);
      if r.type = 'reconcile' and coalesce((r.payload->>'overdrawn')::boolean, false) then stated := -stated; end if;
      diff := stated - bal;
      perform app.add(r.id, aid, diff, la.currency, r.txn_date, case when r.type = 'opening' then app.num(r.payload,'units') end);
      perform app.add(r.id, app.sys(case r.type when 'opening' then 'equity.opening' when 'reconcile' then 'equity.adjustment' else 'income.unrealised' end),
        -diff, la.currency, r.txn_date);
      update transactions set amount = case when r.type = 'opening' then stated else diff end where id = r.id;
    end if;
    perform app.seal(r.id, r.txn_date);
  end loop;
end $$;

-- Investments, loans and debts may never pass through zero, on any date.
create function app.settle(aids uuid[], since date) returns void language plpgsql set search_path = public, pg_temp as $$
declare la ledger_accounts; bad date;
begin
  for la in select * from ledger_accounts where id = any(aids) and user_id = auth.uid() and kind in ('cash','investment') loop
    perform app.reflow(la.id, since);
  end loop;
  for la in select * from ledger_accounts where id = any(aids) and user_id = auth.uid() and kind in ('investment','receivable','payable') loop
    if la.kind = 'investment' and exists (select 1 from transactions c join live_entries e on e.ledger_account_id = la.id
        where c.subject_id = la.id and c.type = 'inv_close' and c.status = 'posted' and (e.txn_date, e.seq) > (c.txn_date, c.seq)) then
      raise exception '% was closed before that date. Reverse the closure first.', la.name; end if;
    select x.txn_date into bad from (select txn_date, seq, sum(amount) over (order by txn_date, seq) s, sum(coalesce(units,0)) over (order by txn_date, seq) u
      from live_entries where ledger_account_id = la.id) x
      where case when la.kind = 'payable' then x.s > 0 else x.s < 0 end or x.u < 0 order by x.txn_date, x.seq limit 1;
    if bad is not null then
      raise exception '%', case la.kind
        when 'investment' then format('This would take more out of %s than it held on %s. If its value has grown, update the value first.', la.name, to_char(bad,'DD Mon YYYY'))
        when 'receivable' then format('This is more than %s owed on %s.', la.name, to_char(bad,'DD Mon YYYY'))
        else format('This is more than you owed %s on %s.', la.name, to_char(bad,'DD Mon YYYY')) end;
    end if;
  end loop;
end $$;

-- ---------- posting ----------
create function app.post(p jsonb, p_replaces uuid default null, p_seq bigint default null) returns uuid
language plpgsql set search_path = public, pg_temp as $$
declare
  t text := p->>'type'; d date := app.day(p); tid uuid := gen_random_uuid(); src text := app.txt(p,'account_id');
  a ledger_accounts; b ledger_accounts; amt numeric; fee numeric := app.num(p,'fee'); toamt numeric; u numeric := app.num(p,'units');
  tax numeric; chg numeric; net numeric; prin numeric; intr numeric; exc numeric; inc boolean; dest text; opening boolean := p->>'source' = 'opening';
  subj uuid; f uuid; g uuid; cur text; ext uuid := app.sys('equity.external'); head numeric; touched uuid[];
begin
  insert into transactions (id, user_id, seq, type, txn_date, description, reference, notes, payload, replaces)
  values (tid, auth.uid(), coalesce(p_seq, nextval(pg_get_serial_sequence('public.transactions','seq'))), t, d,
    app.txt(p,'description'), app.txt(p,'reference'), app.txt(p,'notes'), p - 'client_id', p_replaces);

  if t in ('deposit','withdrawal') then
    a := app.acct(src,'cash','an account'); amt := app.num(p,'amount',true); cur := a.currency; subj := a.id;
    perform app.add(tid, a.id, case when t = 'deposit' then amt else -amt end, cur, d);
    perform app.add(tid, ext, case when t = 'deposit' then -amt else amt end, cur, d);
    if t = 'deposit' then f := ext; g := a.id; else f := a.id; g := ext; end if;
  elsif t in ('opening','reconcile','valuation','inv_close') then
    select * into a from ledger_accounts where id = (p->>'subject_id')::uuid and user_id = auth.uid() and deleted_at is null
      and kind = any(case t when 'opening' then array['cash','investment'] when 'reconcile' then array['cash'] else array['investment'] end);
    if a.id is null then raise exception 'That record was not found'; end if;
    if t = 'reconcile' and app.txt(p,'reason') is null then raise exception 'Give a reason for the correction'; end if;
    if exists (select 1 from transactions x where x.subject_id = a.id and x.type = 'opening' and x.status = 'posted' and t = 'opening' and x.id <> tid) then
      raise exception 'This already has an opening balance. Edit that one instead.'; end if;
    subj := a.id; cur := a.currency; f := case when t = 'inv_close' then a.id end;
    g := case when t = 'inv_close' then coalesce(src::uuid, ext) else a.id end; amt := 0;
    if t = 'inv_close' and src is not null then b := app.acct(src,'cash','the receiving account'); touched := array[b.id]; end if;
  elsif t = 'transfer' then
    a := app.acct(p->>'from_id','cash','the account to move money from'); b := app.acct(p->>'to_id','cash','the account to move money to');
    if a.id = b.id then raise exception 'Choose two different accounts'; end if;
    amt := app.num(p,'amount',true); toamt := case when a.currency = b.currency then amt else app.num(p,'to_amount',true) end;
    perform app.add(tid, a.id, -amt, a.currency, d); perform app.add(tid, b.id, toamt, b.currency, d);
    f := a.id; g := b.id; subj := a.id; cur := a.currency;
  elsif t = 'income' then
    a := app.acct(src,'cash','the receiving account'); b := app.acct(p->>'category_id','category','an income category');
    if b.class <> 'income' or b.flow not in ('active','passive') then raise exception 'Choose an income category'; end if;
    amt := app.num(p,'amount',true); tax := app.num(p,'tax'); cur := a.currency;
    if tax >= amt then raise exception 'Deductions must be less than the gross amount'; end if;
    perform app.add(tid, a.id, amt - tax, cur, d); perform app.add(tid, app.sys('expense.tax'), tax, cur, d); perform app.add(tid, b.id, -amt, cur, d);
    f := b.id; g := a.id; subj := a.id;
  elsif t = 'expense' then
    a := app.acct(src,'cash','the paying account'); b := app.acct(p->>'category_id','category','an expense category');
    if b.class <> 'expense' or b.flow <> 'spending' then raise exception 'Choose an expense category'; end if;
    amt := app.num(p,'amount',true); cur := a.currency;
    perform app.add(tid, b.id, amt, cur, d); perform app.add(tid, a.id, -amt, cur, d);
    f := a.id; g := b.id; subj := a.id;
  elsif t = 'contribution' then
    b := app.acct(p->>'investment_id','investment','an investment'); amt := app.num(p,'amount',true); subj := b.id; g := b.id;
    if src is null then
      if fee > 0 then raise exception 'Choose the account that paid the fee'; end if;
      cur := b.currency; f := ext; perform app.add(tid, ext, -amt, cur, d); perform app.add(tid, b.id, amt, cur, d, u);
    else
      a := app.acct(src,'cash','the source account'); cur := a.currency; f := a.id;
      toamt := case when a.currency = b.currency then amt else app.num(p,'to_amount',true) end;
      perform app.add(tid, a.id, -amt, cur, d); perform app.add(tid, b.id, toamt, b.currency, d, u);
    end if;
  elsif t = 'earning' then
    b := app.acct(p->>'investment_id','investment','an investment'); cur := b.currency; subj := b.id; g := b.id;
    amt := app.num(p,'amount',true); tax := app.num(p,'tax'); chg := app.num(p,'charges'); net := amt - tax - chg;
    if net < 0 then raise exception 'Tax and charges are more than the gross amount'; end if;
    dest := coalesce(app.txt(p,'destination'),'retained'); inc := coalesce((p->>'included')::boolean, false);
    if p->>'category' not in ('income.interest','income.dividend','income.coupon','income.rent','income.distribution','income.bonus','income.capital_gain','income.other_investment') then
      raise exception 'Choose the type of earnings'; end if;
    f := app.sys(p->>'category');
    perform app.add(tid, f, -amt, cur, d); perform app.add(tid, app.sys('expense.tax'), tax, cur, d);
    perform app.add(tid, app.sys('expense.investment_fees'), chg, cur, d);
    if dest in ('retained','reinvested') then
      -- already inside the recorded value: relabel growth as earnings, value unchanged
      if inc then perform app.add(tid, app.sys('income.unrealised'), net, cur, d);
      else perform app.add(tid, b.id, net, cur, d, u); end if;
    elsif dest in ('account','external') then
      if inc then perform app.add(tid, b.id, -net, cur, d); perform app.add(tid, app.sys('income.unrealised'), net, cur, d); end if;
      if dest = 'account' then
        a := app.acct(src,'cash','the receiving account'); g := a.id;
        perform app.add(tid, a.id, case when a.currency = cur then net else app.num(p,'to_amount',true) end, a.currency, d);
      else g := ext; perform app.add(tid, ext, net, cur, d); end if;
    else raise exception 'Choose where the earnings went'; end if;
  elsif t = 'inv_withdraw' then
    a := app.acct(p->>'investment_id','investment','an investment'); amt := app.num(p,'amount',true); cur := a.currency; subj := a.id; f := a.id;
    if fee > amt then raise exception 'The fee is more than the amount'; end if;
    perform app.add(tid, a.id, -amt, cur, d, -u); perform app.add(tid, app.sys('expense.investment_fees'), fee, cur, d);
    if src is null then g := ext; perform app.add(tid, ext, amt - fee, cur, d);
    else b := app.acct(src,'cash','the receiving account'); g := b.id;
      perform app.add(tid, b.id, case when b.currency = cur then amt - fee else app.num(p,'to_amount',true) end, b.currency, d); end if;
  elsif t = 'inv_transfer' then
    a := app.acct(p->>'investment_id','investment','the investment to move from'); b := app.acct(p->>'to_id','investment','the investment to move to');
    if a.id = b.id then raise exception 'Choose two different investments'; end if;
    amt := app.num(p,'amount',true); cur := a.currency; subj := a.id; f := a.id; g := b.id;
    if fee >= amt then raise exception 'The fee is more than the amount'; end if;
    perform app.add(tid, a.id, -amt, cur, d, -u); perform app.add(tid, app.sys('expense.investment_fees'), fee, cur, d);
    perform app.add(tid, b.id, case when b.currency = cur then amt - fee else app.num(p,'to_amount',true) end, b.currency, d);
  elsif t in ('inv_fee','inv_tax') then
    b := app.acct(p->>'investment_id','investment','an investment'); amt := app.num(p,'amount',true); subj := b.id;
    g := app.sys(case t when 'inv_fee' then 'expense.investment_fees' else 'expense.tax' end);
    if src is null then a := b; else a := app.acct(src,'cash','the paying account'); end if;
    f := a.id; cur := a.currency; perform app.add(tid, a.id, -amt, cur, d); perform app.add(tid, g, amt, cur, d);
  elsif t = 'loan_disburse' then
    b := app.acct(p->>'loan_id','receivable','a loan'); amt := app.num(p,'amount',true); subj := b.id; g := b.id; cur := b.currency;
    if opening then f := app.sys('equity.opening'); perform app.add(tid, f, -amt, cur, d); perform app.add(tid, b.id, amt, cur, d);
    elsif src is null then f := ext; perform app.add(tid, ext, -amt, cur, d); perform app.add(tid, b.id, amt, cur, d);
    else a := app.acct(src,'cash','the source account'); f := a.id; cur := a.currency; perform app.add(tid, a.id, -amt, cur, d);
      perform app.add(tid, b.id, case when a.currency = b.currency then amt else app.num(p,'to_amount',true) end, b.currency, d); end if;
    if src is null and fee > 0 then raise exception 'Choose the account that paid the fee'; end if;
  elsif t = 'loan_repay' then
    b := app.acct(p->>'loan_id','receivable','a loan'); prin := app.num(p,'principal'); intr := app.num(p,'interest'); exc := app.num(p,'excess');
    amt := prin + intr + exc; cur := b.currency; subj := b.id; f := b.id;
    if amt = 0 then raise exception 'Enter the amount received'; end if;
    if fee > 0 then raise exception 'Record the fee as an expense'; end if;
    if exc > 0 and coalesce(p->>'excess_as','') not in ('interest','gift') then raise exception 'Say what the extra money is for'; end if;
    perform app.add(tid, b.id, -prin, cur, d); perform app.add(tid, app.sys('income.lending_interest'), -intr, cur, d);
    if exc > 0 then perform app.add(tid, app.sys(case p->>'excess_as' when 'gift' then 'income.gift' else 'income.lending_interest' end), -exc, cur, d); end if;
    if src is null then g := ext; perform app.add(tid, ext, amt, cur, d);
    else a := app.acct(src,'cash','the receiving account'); g := a.id;
      perform app.add(tid, a.id, case when a.currency = cur then amt else app.num(p,'to_amount',true) end, a.currency, d); end if;
  elsif t = 'loan_writeoff' then
    a := app.acct(p->>'loan_id','receivable','a loan'); amt := app.num(p,'amount',true); cur := a.currency; subj := a.id; f := a.id; g := app.sys('expense.bad_debt');
    perform app.add(tid, a.id, -amt, cur, d); perform app.add(tid, g, amt, cur, d);
  elsif t = 'loan_recover' then
    b := app.acct(p->>'loan_id','receivable','a loan'); a := app.acct(src,'cash','the receiving account'); amt := app.num(p,'amount',true);
    if a.currency <> b.currency then raise exception 'Use an account in %', b.currency; end if;
    cur := a.currency; subj := b.id; f := app.sys('income.loan_recovery'); g := a.id;
    perform app.add(tid, a.id, amt, cur, d); perform app.add(tid, f, -amt, cur, d);
  elsif t = 'loan_waive' then  -- unpaid interest was never in net worth, so nothing to post
    a := app.acct(p->>'loan_id','receivable','a loan'); amt := app.num(p,'amount',true); cur := a.currency; subj := a.id;
  elsif t = 'debt_draw' then
    b := app.acct(p->>'liability_id','payable','a debt'); amt := app.num(p,'amount',true); cur := b.currency; subj := b.id; f := b.id;
    perform app.add(tid, b.id, -amt, cur, d);
    if opening then g := app.sys('equity.opening'); perform app.add(tid, g, amt, cur, d);
    elsif src is null then g := ext; perform app.add(tid, ext, amt, cur, d);
    else a := app.acct(src,'cash','the receiving account'); g := a.id;
      perform app.add(tid, a.id, case when a.currency = cur then amt else app.num(p,'to_amount',true) end, a.currency, d); end if;
    if src is null and fee > 0 then raise exception 'Choose the account that paid the fee'; end if;
  elsif t = 'debt_repay' then
    b := app.acct(p->>'liability_id','payable','a debt'); a := app.acct(src,'cash','the paying account');
    if a.currency <> b.currency then raise exception 'Use an account in %', b.currency; end if;
    prin := app.num(p,'principal'); intr := app.num(p,'interest'); chg := app.num(p,'charges'); amt := prin + intr + chg; cur := a.currency; subj := b.id; f := a.id; g := b.id;
    if amt = 0 then raise exception 'Enter the amount paid'; end if;
    perform app.add(tid, b.id, prin, cur, d); perform app.add(tid, app.sys('expense.loan_interest'), intr, cur, d);
    perform app.add(tid, app.sys('expense.penalties'), chg, cur, d); perform app.add(tid, a.id, -amt, cur, d);
  elsif t = 'debt_charge' then
    b := app.acct(p->>'liability_id','payable','a debt'); amt := app.num(p,'amount',true); cur := b.currency; subj := b.id; f := b.id;
    g := app.sys(case when p->>'charge' = 'penalty' then 'expense.penalties' else 'expense.loan_interest' end);
    perform app.add(tid, b.id, -amt, cur, d); perform app.add(tid, g, amt, cur, d);
  else raise exception 'Unknown transaction type %', t; end if;

  -- Fees paid from the cash account are a separate cost, never part of the movement itself.
  if fee > 0 and t not in ('inv_withdraw','inv_transfer','inv_close','opening','reconcile','valuation') then
    perform app.add(tid, app.sys('expense.bank_charges'), fee, a.currency, d); perform app.add(tid, a.id, -fee, a.currency, d);
  end if;
  update transactions set subject_id = subj, from_id = f, to_id = g, amount = amt, currency = cur, fee = app.num(p,'fee') where id = tid;
  perform app.seal(tid, d);
  select coalesce(touched,'{}') || array_agg(ledger_account_id) || subj into touched from ledger_entries where transaction_id = tid;
  perform app.settle(touched, d);
  if t = 'loan_recover' and exists (select 1 from transactions x where x.subject_id = subj and x.status = 'posted'
      having sum(case type when 'loan_writeoff' then amount when 'loan_recover' then -amount else 0 end) < 0) then
    raise exception 'That is more than was written off'; end if;
  return tid;
end $$;

create function app.void(p_id uuid, reason text) returns transactions language plpgsql set search_path = public, pg_temp as $$
declare r transactions; touched uuid[];
begin
  select * into r from transactions where id = p_id and user_id = auth.uid() for update;
  if r.id is null then raise exception 'That transaction was not found'; end if;
  if r.status = 'void' then raise exception 'That transaction has already been reversed'; end if;
  select array_agg(ledger_account_id) || r.subject_id into touched from ledger_entries where transaction_id = r.id;
  update transactions set status = 'void', void_reason = reason, voided_at = now() where id = r.id;
  -- a caller replacing this row settles once, after the replacement is in
  if reason is distinct from '__edit' then perform app.settle(coalesce(touched, array[r.subject_id]), r.txn_date); end if;
  return r;
end $$;
`;export{e as default};
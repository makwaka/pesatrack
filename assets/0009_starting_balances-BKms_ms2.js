var e=`-- Money you already had is where you start from, not growth. This says how much was entered as an opening balance, by day and kind of record.
create function public.get_added() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('date',d,'kind',kind,'amount',v::text) order by d, kind),'[]') from (
    select e.txn_date d, k.kind, sum(e.base_amount) v from live_entries e join ledger_accounts k on k.id = e.ledger_account_id
    where e.user_id = auth.uid() and k.kind not in ('category','equity')
      and exists (select 1 from ledger_entries o join ledger_accounts q on q.id = o.ledger_account_id where o.transaction_id = e.transaction_id and q.code = 'equity.opening')
    group by 1, 2) z where v <> 0 $$;
revoke all on function public.get_added() from public, anon, authenticated;
grant execute on function public.get_added() to authenticated;

-- "Other expenses" becomes "Miscellaneous", for people already here and for new ones.
alter function app.ensure_user() rename to ensure_user_eight;
create function app.ensure_user() returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform app.ensure_user_eight();
  update ledger_accounts set name = 'Miscellaneous' where user_id = auth.uid() and code = 'expense.other' and name = 'Other expenses';
end $$;
revoke all on function app.ensure_user() from public, anon, authenticated;
revoke all on function app.ensure_user_eight() from public, anon, authenticated;
`;export{e as default};
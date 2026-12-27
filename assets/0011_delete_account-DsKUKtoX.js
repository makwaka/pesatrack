var e=`-- Delete an archived cash account together with its transactions. Each one is reversed through the normal route, latest first, so every other
-- balance stays right and the rows stay under Reversed. A preview (dry_run) says beforehand which other balances would move.
alter function app.run(text, jsonb) rename to run_eight;
create function app.delete_account(rid uuid) returns int language plpgsql set search_path = public, pg_temp as $$
declare la ledger_accounts; t record; n int := 0; msg text; k text;
begin
  select * into la from ledger_accounts where id = rid and user_id = auth.uid() and kind = 'cash' and deleted_at is null for update;
  if la.id is null then raise exception 'That account was not found'; end if;
  if la.archived_at is null then raise exception 'Archive this account first, then delete it'; end if;
  begin
    for t in select x.id from transactions x where x.user_id = auth.uid() and x.status = 'posted' and (rid in (x.subject_id, x.from_id, x.to_id)
        or exists (select 1 from ledger_entries e where e.transaction_id = x.id and e.ledger_account_id = rid)) order by x.txn_date desc, x.seq desc loop
      perform app.run_eight('txn.void', jsonb_build_object('id', t.id, 'reason', left('Account deleted: ' || la.name, 200))); n := n + 1;
    end loop;
  exception when others then get stacked diagnostics msg = message_text;
    raise exception 'This account cannot be deleted because other records depend on its transactions. % Keep it archived, or reverse those records first.', msg;
  end;
  -- a repeating item is kept, but it asks which account to use instead of failing by itself
  foreach k in array array['account_id','from_id','to_id'] loop
    update schedules set payload = payload - k, mode = 'confirm', last_error = null where user_id = auth.uid() and deleted_at is null and payload->>k = rid::text; end loop;
  delete from goal_links where ledger_account_id = rid and user_id = auth.uid();
  update ledger_accounts set deleted_at = now() where id = rid;
  return n;
end $$;
create function app.run(action text, p jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare rid uuid; n int;
begin
  if action <> 'account.delete' then return app.run_eight(action, p); end if;
  rid := (p->>'id')::uuid; n := app.delete_account(rid);
  insert into audit_log (user_id, action, entity_id, after) values (auth.uid(), action, rid, jsonb_build_object('reversed', n));
  return jsonb_build_object('id', rid, 'reversed', n);
end $$;
revoke all on function app.run(text, jsonb) from public, anon, authenticated;
revoke all on function app.run_eight(text, jsonb) from public, anon, authenticated;
revoke all on function app.delete_account(uuid) from public, anon, authenticated;
`;export{e as default};
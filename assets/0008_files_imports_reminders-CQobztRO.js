var e=`-- Documents, imports, reminders sent while the app is closed, and sign-in codes.

-- ---------- two-factor ----------
-- Someone who turned on sign-in codes must have entered one in this session. A password alone reads and writes nothing.
-- It raises instead of returning false, so a half-finished sign-in never looks like an empty account.
create function app.second_step() returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare need boolean;
begin
  if auth.uid() is null or to_regclass('auth.mfa_factors') is null then return true; end if;
  execute 'select exists (select 1 from auth.mfa_factors where user_id = $1 and status::text = ''verified'')' into need using auth.uid();
  if need and coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'aal', 'aal1') <> 'aal2' then
    raise exception 'Enter your sign-in code first' using errcode = '42501'; end if;
  return true;
end $$;
-- Every save and the start-up read pass through here.
alter function app.ensure_user() rename to ensure_user_seven;
create function app.ensure_user() returns void language plpgsql set search_path = public, pg_temp as $$
begin perform app.second_step(); perform app.ensure_user_seven(); end $$;

-- ---------- documents ----------
create table public.documents (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160), kind text not null default 'Other' check (length(kind) <= 60),
  mime text not null check (mime in ('application/pdf','image/jpeg','image/png')), size int not null check (size between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'), doc_date date, notes text, created_at timestamptz not null default now(),
  unique (id, user_id), unique (user_id, sha256)
);
create table public.document_links (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, document_id uuid not null,
  ledger_id uuid, transaction_id uuid, person_id uuid, created_at timestamptz not null default now(),
  check (num_nonnulls(ledger_id, transaction_id, person_id) = 1),
  unique nulls not distinct (document_id, ledger_id, transaction_id, person_id),
  foreign key (document_id, user_id) references public.documents (id, user_id) on delete cascade,
  foreign key (ledger_id, user_id) references public.ledger_accounts (id, user_id) on delete cascade,
  foreign key (transaction_id, user_id) references public.transactions (id, user_id) on delete cascade,
  foreign key (person_id, user_id) references public.people (id, user_id) on delete cascade
);
create index on public.document_links (user_id); create index on public.document_links (transaction_id);

-- ---------- imports ----------
create table public.import_batches (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200), source text not null, account_id uuid,
  statement_date date, statement_balance numeric(20,4), created_at timestamptz not null default now(), undone_at timestamptz,
  unique (id, user_id), foreign key (account_id, user_id) references public.ledger_accounts (id, user_id) on delete cascade
);
create index on public.import_batches (user_id);
create table public.import_rows (
  batch_id uuid not null, user_id uuid not null, line int not null, transaction_id uuid not null, raw text,
  primary key (batch_id, line), foreign key (batch_id, user_id) references public.import_batches (id, user_id) on delete cascade,
  foreign key (transaction_id, user_id) references public.transactions (id, user_id) on delete cascade
);
create index on public.import_rows (transaction_id);

-- ---------- reminders ----------
create table public.reminder_settings (
  user_id uuid primary key references auth.users(id) on delete cascade, email boolean not null default false,
  hour int not null default 8 check (hour between 0 and 23), test_at timestamptz,
  tried_on date, tried_at timestamptz, tries int not null default 0, done boolean not null default false, last_ok timestamptz, last_error text
);
create table public.push_devices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) <= 1000), p256dh text not null check (length(p256dh) between 80 and 100), auth text not null check (length(auth) between 16 and 40),
  label text not null default 'Browser' check (length(label) <= 80), created_at timestamptz not null default now()
);
create index on public.push_devices (user_id);
create table public.reminder_sent (user_id uuid not null references auth.users(id) on delete cascade, key text not null, at timestamptz not null default now(), primary key (user_id, key));
-- Written only by the sender, so the app can say truthfully whether it is running and what it is able to send.
create table public.sender_status (one boolean primary key default true check (one), at timestamptz not null, email boolean not null, push_key text);
alter table public.sender_status enable row level security;
create policy signed_in on public.sender_status for select to authenticated using (true);
revoke all on public.sender_status from public, anon, authenticated; grant select on public.sender_status to authenticated;

do $$ declare t text; begin
  foreach t in array array['documents','document_links','import_batches','import_rows','reminder_settings','push_devices','reminder_sent'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- Every table that holds someone's records, old and new. A later table needs this policy too.
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'own_rows' loop
    execute format('create policy second_step on public.%I as restrictive for select to authenticated using ((select app.second_step()))', t);
  end loop;
end $$;

-- A private bucket. Each person can reach only the folder named after their own id. Skipped where there is no Supabase Storage.
do $$ begin
  if to_regclass('storage.objects') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('documents', 'documents', false, 10485760, array['application/pdf','image/jpeg','image/png'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  execute $p$create policy pesatrack_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.second_step()))$p$;
  execute $p$create policy pesatrack_read on storage.objects for select to authenticated using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.second_step()))$p$;
  execute $p$create policy pesatrack_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.second_step()))$p$;
end $$;
-- Is the file really there? Only answerable where Supabase Storage is.
create function app.has_file(d uuid) returns boolean language plpgsql stable set search_path = public, pg_temp as $$
declare r boolean := true;
begin
  if to_regclass('storage.objects') is not null then
    execute 'select exists (select 1 from storage.objects where bucket_id = ''documents'' and name = $1)' into r using auth.uid()::text || '/' || d::text; end if;
  return r;
end $$;

-- ---------- actions ----------
create function app.link_document(d uuid, p jsonb) returns void language plpgsql set search_path = public, pg_temp as $$
declare l uuid := app.txt(p,'ledger_id')::uuid; t uuid := app.txt(p,'transaction_id')::uuid; h uuid := app.txt(p,'person_id')::uuid;
begin
  if num_nonnulls(l, t, h) = 0 then return; end if;
  if (l is not null and not exists (select 1 from ledger_accounts where id = l and user_id = auth.uid() and kind not in ('category','equity') and deleted_at is null))
    or (t is not null and not exists (select 1 from transactions where id = t and user_id = auth.uid()))
    or (h is not null and not exists (select 1 from people where id = h and user_id = auth.uid())) then raise exception 'That record was not found'; end if;
  insert into document_links (user_id, document_id, ledger_id, transaction_id, person_id) values (auth.uid(), d, l, t, h) on conflict do nothing;
end $$;

alter function app.run(text, jsonb) rename to run_seven;
create function app.run(action text, p jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare rid uuid; r jsonb; b jsonb; x jsonb; bt import_batches; n int := 0; msg text; t uuid; host text;
begin
  if action = 'txn.edit' then  -- an edit makes a new row, so what points at the old one moves with it
    r := app.run_seven(action, p); t := (r->>'transaction_id')::uuid;
    update document_links set transaction_id = t where transaction_id = (p->>'id')::uuid and user_id = auth.uid();
    update import_rows set transaction_id = t where transaction_id = (p->>'id')::uuid and user_id = auth.uid();
    return r;

  elsif action = 'document.add' then
    rid := (p->>'id')::uuid; if app.txt(p,'name') is null then raise exception 'Give the document a name'; end if;
    if exists (select 1 from documents where user_id = auth.uid() and sha256 = p->>'sha256') then raise exception 'You already have this file'; end if;
    if not app.has_file(rid) then raise exception 'The file did not finish uploading. Try again.'; end if;
    insert into documents (id, user_id, name, kind, mime, size, sha256, doc_date, notes)
      values (rid, auth.uid(), app.txt(p,'name'), coalesce(app.txt(p,'kind'),'Other'), p->>'mime', (p->>'size')::int, p->>'sha256', app.txt(p,'doc_date')::date, app.txt(p,'notes'));
    perform app.link_document(rid, p);
  elsif action in ('document.update','document.link','document.remove') then
    select to_jsonb(d), d.id into b, rid from documents d where id = (p->>'id')::uuid and user_id = auth.uid();
    if rid is null then raise exception 'That document was not found'; end if;
    if action = 'document.update' then
      if app.txt(p,'name') is null then raise exception 'Give the document a name'; end if;
      update documents set name = app.txt(p,'name'), kind = coalesce(app.txt(p,'kind'),'Other'), doc_date = app.txt(p,'doc_date')::date, notes = app.txt(p,'notes') where id = rid;
    elsif action = 'document.link' then
      if num_nonnulls(app.txt(p,'ledger_id'), app.txt(p,'transaction_id'), app.txt(p,'person_id')) <> 1 then raise exception 'Choose one record'; end if; perform app.link_document(rid, p);
    else delete from documents where id = rid; end if;
  elsif action = 'document.unlink' then
    select to_jsonb(l) into b from document_links l where id = (p->>'link_id')::uuid and user_id = auth.uid();
    delete from document_links where id = (p->>'link_id')::uuid and user_id = auth.uid() returning document_id into rid;
    if rid is null then raise exception 'That document is not attached here'; end if;

  elsif action = 'import.save' then
    rid := (p->>'batch_id')::uuid; if rid is null then raise exception 'Missing batch'; end if;
    if coalesce(jsonb_array_length(p->'rows'),0) not between 1 and 200 then raise exception 'Send between 1 and 200 rows at a time'; end if;
    select * into bt from import_batches where id = rid;
    if bt.id is null then
      if app.txt(p,'account_id') is not null then perform app.acct(p->>'account_id','cash','an account'); end if;
      insert into import_batches (id, user_id, file_name, source, account_id, statement_date, statement_balance)
        values (rid, auth.uid(), coalesce(left(app.txt(p,'file_name'),200),'File'), coalesce(app.txt(p,'source'),'file'), app.txt(p,'account_id')::uuid, app.txt(p,'statement_date')::date, app.txt(p,'statement_balance')::numeric);
    elsif bt.user_id <> auth.uid() or bt.undone_at is not null then raise exception 'That import was not found'; end if;
    for x in select value from jsonb_array_elements(p->'rows') loop
      begin
        if x->'txn'->>'type' not in ('income','expense','transfer','contribution','loan_repay','debt_repay','deposit','withdrawal') then raise exception 'Choose what this is'; end if;
        r := app.run_seven('txn.post', (x->'txn') - 'client_id' - 'repeat' - 'schedule_id' - 'schedule_due'); n := n + 1;
        insert into import_rows (batch_id, user_id, line, transaction_id, raw) values (rid, auth.uid(), (x->>'line')::int, (r->>'transaction_id')::uuid, left(x->>'raw',1000));
      exception when raise_exception then get stacked diagnostics msg = message_text; raise exception 'Row %: %', x->>'line', msg; end;
    end loop;
    insert into audit_log (user_id, action, entity_id, after) values (auth.uid(), action, rid, (p - 'client_id' - 'rows') || jsonb_build_object('rows', n));
    return jsonb_build_object('id', rid, 'saved', n);
  elsif action = 'import.undo' then
    select * into bt from import_batches where id = (p->>'id')::uuid and user_id = auth.uid(); rid := bt.id;
    if rid is null then raise exception 'That import was not found'; end if;
    for t in select i.transaction_id from import_rows i join transactions y on y.id = i.transaction_id where i.batch_id = rid and y.status = 'posted' order by y.txn_date desc, y.seq desc limit 100 loop
      perform app.run_seven('txn.void', jsonb_build_object('id', t, 'reason', 'Import undone: ' || bt.file_name)); end loop;
    select count(*) into n from import_rows i join transactions y on y.id = i.transaction_id where i.batch_id = rid and y.status = 'posted';
    if n = 0 then update import_batches set undone_at = coalesce(undone_at, now()) where id = rid; end if;
    insert into audit_log (user_id, action, entity_id, after) values (auth.uid(), action, rid, jsonb_build_object('left', n));
    return jsonb_build_object('id', rid, 'left', n);

  elsif action = 'reminders.save' then
    insert into reminder_settings (user_id, email, hour) values (auth.uid(), (p->>'email')::boolean, (p->>'hour')::int)
      on conflict (user_id) do update set email = excluded.email, hour = excluded.hour;
  elsif action = 'reminders.test' then
    insert into reminder_settings (user_id, test_at) values (auth.uid(), now()) on conflict (user_id) do update set test_at = now(); return '{}';
  elsif action = 'device.add' then
    -- The sender will contact this address, so it may only be one of the browsers' own push services.
    host := substring(p->>'endpoint' from '^https://([a-z0-9.-]+)/');
    if host is null or not (host = 'fcm.googleapis.com' or host ~ '(^|\\.)(push\\.services\\.mozilla\\.com|push\\.apple\\.com|notify\\.windows\\.com)$') then raise exception 'This browser''s push service is not supported'; end if;
    delete from push_devices where endpoint = p->>'endpoint';
    if (select count(*) from push_devices where user_id = auth.uid()) >= 10 then raise exception 'Remove a device first. Ten is the most.'; end if;
    insert into push_devices (user_id, endpoint, p256dh, auth, label) values (auth.uid(), p->>'endpoint', p->>'p256dh', p->>'auth', coalesce(left(app.txt(p,'label'),80),'Browser')) returning id into rid;
    p := jsonb_build_object('label', p->>'label');  -- the keys stay out of the history
  elsif action = 'device.remove' then
    delete from push_devices where id = (p->>'id')::uuid and user_id = auth.uid() returning id into rid; if rid is null then raise exception 'That device was not found'; end if;
  else return app.run_seven(action, p); end if;
  insert into audit_log (user_id, action, entity_id, before, after) values (auth.uid(), action, rid, b, p - 'client_id');
  return jsonb_build_object('id', rid);
end $$;

-- ---------- reads ----------
create function public.list_documents() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'kind',d.kind,'mime',d.mime,'size',d.size,'sha256',d.sha256,'doc_date',d.doc_date,'notes',d.notes,'created_at',d.created_at,
    'links',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'ledger_id',l.ledger_id,'transaction_id',l.transaction_id,'person_id',l.person_id,'kind',coalesce(a.kind, case when l.person_id is null then 'transaction' else 'person' end),
        'name',coalesce(a.name, h.name, t.description, s.name),'type',t.type,'date',t.txn_date) order by l.created_at),'[]')
      from document_links l left join ledger_accounts a on a.id = l.ledger_id left join people h on h.id = l.person_id left join transactions t on t.id = l.transaction_id left join ledger_accounts s on s.id = coalesce(t.subject_id, t.to_id)
      where l.document_id = d.id)) order by coalesce(d.doc_date, d.created_at::date) desc, d.created_at desc),'[]') from documents d where d.user_id = auth.uid() $$;
create function public.list_imports() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'file_name',b.file_name,'source',b.source,'account_id',b.account_id,'account',a.name,'currency',a.currency,'statement_date',b.statement_date,'statement_balance',b.statement_balance::text,'created_at',b.created_at,'undone_at',b.undone_at,
    'rows',c.n,'live',c.live,'from',c.f,'to',c.l) order by b.created_at desc),'[]')
  from import_batches b left join ledger_accounts a on a.id = b.account_id
    cross join lateral (select count(*) n, count(*) filter (where t.status = 'posted') live, min(t.txn_date) f, max(t.txn_date) l from import_rows r join transactions t on t.id = r.transaction_id where r.batch_id = b.id) c
  where b.user_id = auth.uid() $$;
create function public.get_reminders() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('email',coalesce(s.email,false),'hour',coalesce(s.hour,8),'testing',s.test_at is not null,'last_ok',s.last_ok,'last_error',s.last_error,
    'devices',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'endpoint',endpoint,'created_at',created_at) order by created_at),'[]') from push_devices where user_id = auth.uid()),
    -- quiet for two hours means it has stopped
    'sender',(select jsonb_build_object('running',at > now() - interval '2 hours','at',at,'email',email,'push_key',push_key) from sender_status))
  from (select 1) o left join reminder_settings s on s.user_id = auth.uid() $$;

create or replace function public.export_all() returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare t text; r jsonb := jsonb_build_object('app','PesaTrack','version',5,'exported_at',now()); x jsonb;
begin
  foreach t in array array['profiles','ledger_accounts','accounts','investments','interest_rates','people','loans','repayment_promises','loan_notes','liabilities','debt_promises','assets','exchange_rates','transactions','ledger_entries','budgets','goals','goal_links','schedules','schedule_events','notice_state','manual_net_worth','scenarios','properties','property_rents','tenants','documents','document_links','import_batches','import_rows','reminder_settings','audit_log'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(q) - ''user_id''),''[]'') from public.%I q where user_id = auth.uid()', t) into x; r := r || jsonb_build_object(t, x);
  end loop;
  return r;
end $$;

-- ---------- for the reminder sender only ----------
-- Hands out who is due, once each day, at the hour they chose where they live. Taking a turn is recorded in the same step, so two runs cannot both send.
create function public.reminder_due() returns jsonb language sql volatile security definer set search_path = public, pg_temp as $$
  with who as (select s.user_id, s.test_at is not null test, (now() at time zone p.timezone)::date today
      from reminder_settings s join profiles p using (user_id)
      where (s.email or exists (select 1 from push_devices d where d.user_id = s.user_id)) and (s.test_at is not null or (extract(hour from now() at time zone p.timezone) >= s.hour
        and (s.tried_on is distinct from (now() at time zone p.timezone)::date or (not s.done and s.tries < 4 and s.tried_at < now() - interval '10 minutes'))))
      limit 200 for update of s skip locked),
  took as (update reminder_settings s set test_at = null, tried_at = case when w.test then s.tried_at else now() end, tried_on = case when w.test then s.tried_on else w.today end,
      tries = case when w.test then s.tries when s.tried_on is distinct from w.today then 1 else s.tries + 1 end, done = case when w.test then s.done else false end
      from who w where w.user_id = s.user_id returning s.user_id, s.email, w.test, w.today)
  select coalesce(jsonb_agg(jsonb_build_object('user_id',t.user_id,'test',t.test,'today',t.today,'email',case when t.email then u.email end,
    'devices',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'endpoint',endpoint,'p256dh',p256dh,'auth',auth)),'[]') from push_devices d where d.user_id = t.user_id))),'[]')
  from took t join auth.users u on u.id = t.user_id $$;
-- One person's records, read with that person's own rights and nothing more.
create function public.reminder_feed(p_user uuid) returns jsonb language plpgsql volatile set search_path = public, pg_temp as $$
declare t date;
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true), set_config('request.jwt.claims', jsonb_build_object('sub',p_user,'role','authenticated','aal','aal2')::text, true), set_config('role', 'authenticated', true);
  t := app.today();
  return jsonb_build_object('today',t,'profile',(select jsonb_build_object('notify',notify,'planning',planning,'base_currency',base_currency) from profiles where user_id = p_user),
    'state',public.list_notice_state(),'sent',(select coalesce(jsonb_agg(key),'[]') from reminder_sent where user_id = p_user),
    'schedules',public.list_schedules(),'loans',public.list_loans(),'debts',public.list_debts(),'investments',public.list_investments(),'goals',public.list_goals(),'accounts',public.list_accounts(),'assets',public.list_assets(),
    'budgets',public.get_budgets(date_trunc('month', t)::date),'first',(select min(txn_date) from transactions where user_id = p_user and status = 'posted'),'flows',public.get_flows((date_trunc('month', t) - interval '13 months')::date, t),
    'txns',public.list_transactions(jsonb_build_object('from',t - 30,'limit',1000))->'rows');
end $$;
create function public.reminder_done(p_user uuid, p_keys text[], p_error text, p_gone uuid[]) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into reminder_sent (user_id, key) select p_user, k from unnest(p_keys) k on conflict do nothing;
  delete from reminder_sent where user_id = p_user and at < now() - interval '400 days';
  delete from push_devices where user_id = p_user and id = any(p_gone);
  update reminder_settings set done = p_error is null, last_error = p_error, last_ok = case when p_error is null then now() else last_ok end where user_id = p_user $$;
create function public.reminder_status(p_email boolean, p_push_key text) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into sender_status (one, at, email, push_key) values (true, now(), p_email, p_push_key) on conflict (one) do update set at = excluded.at, email = excluded.email, push_key = excluded.push_key $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app' and p.proname in ('second_step','ensure_user','ensure_user_seven','has_file','link_document','run','run_seven'))
       or (n.nspname = 'public' and p.proname in ('list_documents','list_imports','get_reminders','export_all','reminder_due','reminder_feed','reminder_done','reminder_status')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' and f.proname !~ '^reminder_' or f.proname = 'second_step' then execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.proname ~ '^reminder_' and exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end $$;
`;export{e as default};
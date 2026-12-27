-- Run once in the Supabase SQL Editor, after the send-reminders function is deployed and its secrets are set.
-- Replace the two values in capitals first. Do not save the filled-in version anywhere.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co/functions/v1/send-reminders', 'pesatrack_reminder_url');
select vault.create_secret('THE SAME VALUE AS REMINDER_SECRET', 'pesatrack_reminder_secret');
select cron.schedule('pesatrack-reminders', '*/15 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'pesatrack_reminder_url'),
    headers := jsonb_build_object('content-type', 'application/json', 'x-reminder-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'pesatrack_reminder_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
-- To stop: select cron.unschedule('pesatrack-reminders');

-- Run once in the Supabase SQL editor AFTER deploying the send-reminders function.
-- Replace the two placeholders first:
--   YOUR-PROJECT-REF   from Project Settings > General (the xxxx in https://xxxx.supabase.co)
--   YOUR-CRON-SECRET   the same value you set with: supabase secrets set CRON_SECRET=...
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Keep the secret in Vault rather than in the job text.
select vault.create_secret('YOUR-CRON-SECRET', 'reminders_cron_secret');

select cron.schedule(
  'send-reminders',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- To check it is running:   select * from cron.job_run_details order by start_time desc limit 5;
-- To stop it:               select cron.unschedule('send-reminders');

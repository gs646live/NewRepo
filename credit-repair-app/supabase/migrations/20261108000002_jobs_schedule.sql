-- Runs the `jobs` Edge Function every 15 minutes (reminders, test-mode billing, email, purge).
--
-- The URL and secret live in Supabase Vault. Set them once per project (SQL editor):
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   select vault.create_secret('<same value as the JOBS_SECRET function secret>', 'jobs_secret');
-- Until both exist, the schedule does nothing.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'credit-repair-jobs',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/jobs',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-jobs-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  where exists (select 1 from vault.decrypted_secrets where name = 'project_url')
    and exists (select 1 from vault.decrypted_secrets where name = 'jobs_secret');
  $$
);

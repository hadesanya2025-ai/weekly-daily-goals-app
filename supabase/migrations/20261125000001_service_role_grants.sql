-- Newer Supabase projects do not grant table privileges to service_role by default.
-- The send-reminders Edge Function runs as service_role: it reads reminders, tasks and
-- push_subscriptions for every user, records sends, and removes dead subscriptions.
-- (service_role already bypasses row-level security; this only adds table privileges.)
grant usage on schema public to service_role;

grant select on public.reminders, public.tasks to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select, insert on public.reminder_sends to service_role;

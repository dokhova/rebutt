-- Раз в 5 минут Supabase вызывает /api/notify: сервер отправляет напоминания, время которых подошло, и очередь разовых рассылок.
-- Если отправлять нечего (нет включённых рассылок и очереди), запрос не делается.
-- Секрет создаётся здесь и лежит в bot_settings (видна только серверу) — вручную ничего копировать не нужно.
create extension if not exists pg_cron;
create extension if not exists pg_net;

insert into public.bot_settings (key, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- Вызвать отправку сейчас. Возвращает id запроса (ответ — в net._http_response). Доступна только серверу и из SQL Editor.
create or replace function public.run_notify() returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://www.rebutt.app/api/notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || s.value),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from public.bot_settings s where s.key = 'cron_secret'
$$;
revoke all on function public.run_notify() from public, anon, authenticated;

select cron.schedule('rebutt-notify', '*/5 * * * *', $$
  select public.run_notify()
  where exists (select 1 from public.campaigns where kind = 'recurring' and active)
     or exists (select 1 from public.campaign_messages where status = 'queued')
     or exists (select 1 from public.bot_users where username_checked_at is null)
$$);

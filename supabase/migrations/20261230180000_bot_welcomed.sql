-- Когда бот прислал приветствие: тем, кто пришёл прямой ссылкой без /start, оно уходит один раз после разрешения писать.
alter table public.bot_users add column if not exists welcomed_at timestamptz;

-- Кому бот уже писал, у тех чат есть — приветствие не нужно
update public.bot_users b set welcomed_at = now()
where welcomed_at is null
  and exists (select 1 from public.campaign_messages m where m.tg_id = b.tg_id and m.status = 'sent');

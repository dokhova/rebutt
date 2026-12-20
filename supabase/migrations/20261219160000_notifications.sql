-- Рассылки бота и админка (/admin).
-- bot_users         — кому бот может писать: Telegram id, ник, часовой пояс. Пишет сервер (api/auth/telegram.js, api/bot.js).
-- campaigns         — рассылки: постоянные (recurring) и разовые (once).
-- campaign_prefs    — что человек выбрал кнопками: своё время, «Отключить»; счётчики отправок.
-- campaign_messages — журнал и очередь: одна рассылка одному человеку не чаще раза в день.
-- Все таблицы — только для сервера (secret key). Исключение: свою строку bot_users человек может прочитать и удалить («Удалить все данные»).

create table if not exists public.bot_users (
  tg_id               bigint primary key,
  tg_text             text generated always as (tg_id::text) stored,   -- для поиска по части id
  user_id             uuid unique references auth.users (id) on delete cascade, -- null: нажал /start, но приложение не открывал
  username            text,
  first_name          text,
  tz                  text,                                            -- 'Europe/Moscow'; null — считаем московским
  last_seen_at        timestamptz,
  blocked_at          timestamptz,                                     -- бот не может писать: заблокирован или нет разрешения
  username_checked_at timestamptz,
  created_at          timestamptz not null default now()
);

create table if not exists public.campaigns (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('recurring', 'once')),
  title           text not null check (char_length(title) between 1 and 120),
  body            text not null default '' check (char_length(body) <= 1000),
  send_time       text not null default '20:00' check (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekdays        smallint[] not null default '{1,2,3,4,5,6,7}',       -- 1 — понедельник
  only_incomplete boolean not null default false,                      -- не отправлять, если день уже записан
  active          boolean not null default false,
  activated_at    timestamptz,
  audience        text not null default 'all' check (audience in ('all', 'selected', 'test')), -- test: проба себе, в истории не показываем
  created_by      bigint,
  created_at      timestamptz not null default now()
);

create table if not exists public.campaign_prefs (
  campaign_id     uuid not null references public.campaigns (id) on delete cascade,
  tg_id           bigint not null references public.bot_users (tg_id) on delete cascade,
  send_time       text check (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  time_changed_at timestamptz,
  disabled_at     timestamptz,
  sent_count      integer not null default 0,
  unanswered      integer not null default 0,                          -- подряд без захода в приложение
  last_sent_at    timestamptz,
  primary key (campaign_id, tg_id)
);
create index if not exists campaign_prefs_tg_idx on public.campaign_prefs (tg_id);

create table if not exists public.campaign_messages (
  id          bigint generated always as identity primary key,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  tg_id       bigint not null references public.bot_users (tg_id) on delete cascade,
  day         date not null,
  status      text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  error       text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  is_test     boolean not null default false                           -- проба: не мешает настоящей отправке в тот же день
);
create unique index if not exists campaign_messages_once_a_day on public.campaign_messages (campaign_id, tg_id, day) where not is_test;
create index if not exists campaign_messages_status_idx on public.campaign_messages (campaign_id, status);
create index if not exists campaign_messages_queue_idx on public.campaign_messages (id) where status = 'queued';
create index if not exists campaign_messages_tg_idx on public.campaign_messages (tg_id);

alter table public.bot_users         enable row level security;
alter table public.campaigns         enable row level security;
alter table public.campaign_prefs    enable row level security;
alter table public.campaign_messages enable row level security;

drop policy if exists "bot_users: read own" on public.bot_users;
create policy "bot_users: read own" on public.bot_users
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "bot_users: delete own" on public.bot_users;
create policy "bot_users: delete own" on public.bot_users
  for delete to authenticated using (user_id = (select auth.uid()));

-- Те, кто уже входил через Telegram
insert into public.bot_users (tg_id, user_id, first_name, last_seen_at, created_at)
select (raw_user_meta_data ->> 'telegram_id')::bigint, id, nullif(raw_user_meta_data ->> 'first_name', ''), last_sign_in_at, created_at
from auth.users
where raw_user_meta_data ->> 'telegram_id' ~ '^[0-9]+$'
on conflict do nothing;

-- Первое напоминание. Выключено: включается в админке.
insert into public.campaigns (kind, title, body, send_time, only_incomplete)
select 'recurring', 'Запишем сегодняшний день?', '{осталось}', '20:00', true
where not exists (select 1 from public.campaigns where kind = 'recurring');

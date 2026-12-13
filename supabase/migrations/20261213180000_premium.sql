-- Платный доступ (оплата через Tribute, api/tribute-webhook.js).
-- Запустить: Supabase → SQL Editor → вставить файл → Run.
--
-- premium — срок доступа по Telegram ID (покупатель может оплатить раньше, чем впервые откроет приложение).
--   Пишет только сервер (secret key). Пользователь может прочитать только свою строку — по telegram_id из своей сессии.
-- tribute_events — журнал событий Tribute: защита от двойного зачёта и история оплат. Только сервер.

create table if not exists public.premium (
  tg_id         bigint primary key,
  premium_until timestamptz not null,
  updated_at    timestamptz not null default now()
);

create table if not exists public.tribute_events (
  event_key   text primary key,                                   -- одинаковый у повторных доставок одного события
  kind        text not null check (kind in ('purchase', 'refund')),
  tg_id       bigint not null,
  product_id  text,
  amount      integer,                                            -- в копейках / центах
  currency    text,
  payload     jsonb,
  received_at timestamptz not null default now()
);
create index if not exists tribute_events_tg_idx on public.tribute_events (tg_id);

alter table public.premium        enable row level security;
alter table public.tribute_events enable row level security;

drop policy if exists "premium: read own" on public.premium;
create policy "premium: read own" on public.premium
  for select to authenticated
  using (tg_id = nullif(auth.jwt() -> 'user_metadata' ->> 'telegram_id', '')::bigint);

-- Трекинг с друзьями: группа (ты + до 4 друзей) по одной ссылке-приглашению.
-- Запустить: Supabase → SQL Editor → вставить файл → Run.
--
-- Доступ — только у сервера (api/friends.js, secret key): RLS включён, политик нет.
-- Друзья не видят записей друг друга — сервер отдаёт только «отметился ли за день» и комфорт кишечника в %.

create table if not exists public.friend_groups (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,                       -- метка в ссылке t.me/<бот>?startapp=f_<code>
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Человек состоит не больше чем в одной группе (primary key — user_id)
create table if not exists public.friend_members (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  group_id  uuid not null references public.friend_groups (id) on delete cascade,
  name      text,                                         -- только имя, без фамилии
  tg_id     bigint,                                       -- куда бот пишет напоминания
  joined_at timestamptz not null default now()
);
create index if not exists friend_members_group_idx on public.friend_members (group_id);

-- «Напомнить» — не чаще раза в день одному человеку от одного друга
create table if not exists public.friend_nudges (
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user   uuid not null references auth.users (id) on delete cascade,
  day       date not null,
  primary key (from_user, to_user, day)
);

alter table public.friend_groups  enable row level security;
alter table public.friend_members enable row level security;
alter table public.friend_nudges  enable row level security;

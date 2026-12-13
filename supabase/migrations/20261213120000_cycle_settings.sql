-- Настройки цикла (экран «Твой цикл»): сколько длятся месячные, «Разный» цикл, кормление грудью.
-- Пока миграция не применена, приложение сохраняет профиль без этих колонок (store.js → OPTIONAL_PROFILE_COLUMNS).
-- Запустить: Supabase → SQL Editor → вставить файл → Run.
alter table public.profiles add column if not exists period_length smallint check (period_length between 2 and 10);
alter table public.profiles add column if not exists cycle_irregular boolean not null default false;
alter table public.profiles add column if not exists breastfeeding boolean not null default false;

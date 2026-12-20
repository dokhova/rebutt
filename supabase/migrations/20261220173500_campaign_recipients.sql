-- Постоянная рассылка выбранным: audience = 'selected' и список Telegram id. Так её можно проверить на себе, прежде чем включать всем.
alter table public.campaigns add column if not exists recipients bigint[] not null default '{}';

-- Кнопка под рассылкой: текст и куда ведёт. Экраны — BUTTON_TARGETS в src/domain/notifications.js.
alter table public.campaigns
  add column if not exists button_text   text not null default 'Открыть rebutt' check (char_length(button_text) <= 40),
  add column if not exists button_target text not null default 'today' check (button_target in ('none', 'today', 'add', 'insights', 'assistant', 'profile', 'url')),
  add column if not exists button_url    text check (button_url ~ '^https://[^[:space:]]+$' and char_length(button_url) <= 500);

-- напоминание «Запишем сегодняшний день?» открывает «+»
update public.campaigns set button_text = 'Записать', button_target = 'add' where only_incomplete;

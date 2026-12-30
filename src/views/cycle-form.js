// «Твой цикл» — один и тот же блок в онбординге (шаг «Цикл») и в профиле (экран «Твой цикл»).
// Шаблон: src/templates/partials/cycle-form.html. Всё значения — в объекте cf.
// Онбординг: день начала не подсвечен, пока его не выбрали (profile.lastAgo по умолчанию — заглушка).
// Профиль: выбор дня сразу сохраняется (App.setPeriodStart) и учит длину цикла по отметкам.
import { CYCLE_OPTIONS } from '../domain/catalog.js';
import { addDays, parseKey } from '../domain/dates.js';
import { noCyclePhases } from '../domain/profile.js';
import { lenBucket } from '../domain/cycle.js';

export const STRIP_DAYS = 35; // лента «Когда начались»: 5 недель назад, сегодня — справа
const WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const PERIOD_LENGTHS = [3, 4, 5, 6, 7];
// длина цикла словами, без счёта дней (ключи — CYCLE_LEN_BUCKETS и «Разный»)
const USUAL_LABELS = { 'до 25': 'Чаще', '26–30': 'Раз в месяц', '31+': 'Реже', 'Разный': 'Нерегулярно' };

// иконки «Если актуально» (одна линия, 24×24)
const ICONS = {
  pregnant: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9 21v-6a3 3 0 0 1 3-3c3 0 5 2 5 5s-2 4-5 4',
  feeding: 'M12 3c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z',
  coc: 'M8.5 15.5l7-7M10.5 20.5a4.95 4.95 0 0 1-7-7l6-6a4.95 4.95 0 0 1 7 7z',
  menopause: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'
};

/** Лента дней от STRIP_DAYS-1 дней назад до сегодня; прокручивается к сегодняшнему дню один раз при появлении */
export function dayStrip(todayK, selectedAgo, pick) {
  const days = [];
  for (let ago = STRIP_DAYS - 1; ago >= 0; ago--) {
    const d = parseKey(addDays(todayK, -ago)), on = selectedAgo === ago;
    days.push({
      wd: ago === 0 ? 'Сег' : ago === 1 ? 'Вчера' : WEEKDAYS[d.getDay()],
      num: d.getDate(),
      on,
      aria: d.getDate() + ' ' + MONTHS[d.getMonth()] + (on ? ', выбран' : ''),
      cls: 'cf-day' + (on ? ' on' : ''),
      pick: () => pick(ago)
    });
  }
  return days;
}

// Прокрутка ленты дней: запоминаем, где её оставили, и возвращаем после перерисовки — иначе выбор дня
// «откатывал» ленту. Первый показ — к выбранному дню (по центру), без выбора — к сегодняшнему (вправо).
// Ставим после раскладки (requestAnimationFrame): пока у ленты нет ширины, прокрутка не срабатывает.
const stripScroll = {};
export const clearStripScroll = (key) => { delete stripScroll[key]; };
export const stripRef = (key) => (el) => {
  if (!el || el.dataset.strip === key) return;
  el.dataset.strip = key;
  el.addEventListener('scroll', () => { stripScroll[key] = el.scrollLeft; }, { passive: true });
  const place = () => {
    if (stripScroll[key] != null) { el.scrollLeft = stripScroll[key]; return; }
    const on = el.querySelector('.cf-day.on');
    el.scrollLeft = on ? on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2 : el.scrollWidth;
  };
  if (el.scrollWidth > el.clientWidth) place();
  requestAnimationFrame(place);
};

export function cycleForm(app, where) {
  const s = app.state, p = s.profile, todayK = app.today();
  const inProfile = where === 'profile';
  // в онбординге подсвечиваем только выбранный день; в профиле — сохранённое начало
  const known = !p.lastUnknown && (inProfile || s.onbPeriodPicked);
  const selectedAgo = known && p.lastAgo < STRIP_DAYS ? p.lastAgo : -1;
  const pick = inProfile ? (ago) => app.setPeriodStart(ago, 'profile') : (ago) => app.pickPeriodStart(ago);
  const chip = (on) => 'cf-chip' + (on ? ' on' : '');
  // в онбординге длину подсвечиваем, только если её выбрали (28 дней по умолчанию — заглушка)
  const usualOn = p.irregular ? 'Разный' : (inProfile || s.onbCycleLenPicked) ? lenBucket(p.len) : null;

  return {
    showDates: !noCyclePhases(p),
    days: dayStrip(todayK, selectedAgo, pick),
    daysRef: stripRef(where),
    // «Не знаю» в онбординге подсвечиваем, только если его нажали; в профиле — когда длительность не указана
    lens: PERIOD_LENGTHS.map((n) => {
      const on = p.perLen === n;
      return { label: n === 7 ? '7+' : String(n), on, cls: chip(on) + ' cf-num', pick: () => app.setPeriodLength(n) };
    }).concat([(() => {
      const on = !p.perLen && (inProfile || !!s.onbPerLenPicked);
      return { label: 'Не знаю', on, cls: chip(on), pick: () => app.setPeriodLength(null) };
    })()]),
    // «Как часто приходят?»: необязательный ответ, дальше длина уточняется по отметкам
    usual: ['26–30', 'до 25', '31+', 'Разный'].map((label) => {
      const on = usualOn === label;
      return { label: USUAL_LABELS[label], on, cls: chip(on), pick: () => app.setCycleBucket(label) };
    }),
    options: CYCLE_OPTIONS.map(([id, label]) => ({
      label, icon: ICONS[id], on: !!p[id], cls: 'cf-tile' + (p[id] ? ' on' : ''), pick: () => app.toggleCycleOption(id)
    }))
  };
}

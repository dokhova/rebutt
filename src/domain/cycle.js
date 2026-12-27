// Менструальный цикл: день цикла и фаза. Учитывается только если включён в профиле.
import { diffDays } from './dates.js';

/** Сколько длятся месячные: из профиля (3…7), если не указали — 5 */
export const periodLen = (profile) => profile.perLen || 5;

/** Цикл с неточными прогнозами: сама выбрала «Разный» или кормит грудью — овуляцию и «скоро месячные» не предсказываем */
export const unpredictable = (profile) => !!(profile.irregular || profile.feeding);

/** Сколько дней после обычной длины ещё считаем; при «Разном» цикле и кормлении — до UNPREDICTABLE_MAX дней всего */
const CYCLE_LATE_MAX = 14, UNPREDICTABLE_MAX = 60;

/**
 * День цикла для дня `dayK`. 0 — цикл не учитывается или дата начала неизвестна.
 * profile.lastAgo — сколько дней назад от сегодня начались последние месячные.
 * После начала счёт идёт без перескока: если месячные задерживаются, будет 30-й, 31-й… день, а не снова 1-й.
 * Но не бесконечно: сильно позже обычного срока (CYCLE_LATE_MAX) начало, скорее всего, просто не отметили — тогда 0,
 *   и вместо «84-й день» приложение просит указать начало.
 * Дни раньше последнего начала относятся к прошлому циклу — их считаем по длине цикла назад.
 */
export function cycleDay(profile, dayK, todayK) {
  if (!profile.cycle || profile.lastUnknown || profile.pregnant || profile.menopause) return 0;
  const sinceStart = diffDays(dayK, todayK) + profile.lastAgo;
  const len = profile.len;
  if (sinceStart >= 0) {
    const max = unpredictable(profile) ? UNPREDICTABLE_MAX : len + CYCLE_LATE_MAX;
    return sinceStart + 1 > max ? 0 : sinceStart + 1;
  }
  return ((sinceStart % len) + len) % len + 1;
}

/** Задержка: день цикла уже больше обычной длины (на КОК и при «Разном» цикле не считаем) */
export const isLate = (profile, cd) => !!cd && cd > profile.len && !profile.coc && !unpredictable(profile);

/** День считается днём месячных: первые perLen дней цикла или отмечено вручную */
export const isPeriodDay = (profile, day, cd) => profile.cycle && ((cd >= 1 && cd <= periodLen(profile)) || !!day.period);

/** Фаза цикла: [название, как это влияет на кишечник]. На КОК фазы сглажены — две «фазы». */
export function cyclePhase(d, len, coc = false) {
  if (coc) {
    if (d <= 5) return ['Перерыв в таблетках', 'Стул может быть мягче, как во время обычных месячных.'];
    return ['Приём таблеток', 'На КОК гормоны ровные, резких фазовых перемен нет. Если после начала приёма кишечник ведёт себя иначе — отмечайте, это удобно обсудить со специалистом.'];
  }
  if (d > len) return ['Задержка', 'Стресс, перелёты и болезнь могут сдвигать цикл.'];
  if (d <= 5) return ['Месячные', 'Стул может быть мягче и чаще — это частая история, так действуют простагландины.'];
  if (d <= len - 16) return ['После месячных', 'Обычно самый ровный период для кишечника.'];
  if (d <= len - 12) return ['Овуляция', 'У некоторых бывает лёгкое вздутие на 1–2 дня.'];
  return ['Перед месячными', 'Прогестерон немного замедляет кишечник — вздутие и более редкий стул в эти дни частые и нормальные. Помогут вода и клетчатка.'];
}

/**
 * Короткая подсказка о цикле для «Сегодня» — только когда цикл реально может влиять на кишечник:
 * месячные, овуляция, 2 дня перед месячными, задержка. В остальные дни — null (блок не показываем).
 * unsure — цикл непредсказуемый (unpredictable): тогда только месячные. Возвращает [заголовок, одна строка].
 */
export function cycleHint(d, len, coc = false, periodDay = false, unsure = false) {
  if (coc) return periodDay ? ['Перерыв в таблетках', 'Стул может быть мягче — это нормально.'] : null;
  if (periodDay) return ['Месячные', 'Стул может быть мягче и чаще — это нормально.'];
  if (!d || unsure) return null;
  if (d > len) return ['Задержка · ' + (d - len) + ' дн.', 'Начались — отметь в записи.'];
  if (d >= len - 15 && d <= len - 12) return ['Овуляция', 'Возможно лёгкое вздутие на 1–2 дня.'];
  if (d >= len - 1) return ['Скоро месячные', 'Вздутие и более редкий стул сейчас — частая история.'];
  return null;
}

/** Сколько дней до фазы «перед месячными» (минимум 1) */
export const daysToLuteal = (cd, len) => Math.max(1, (len - 11) - cd);

/**
 * Отметили месячные в день `dayK` — не начало ли это нового цикла?
 * Да, если накануне месячных не было, а по расчёту этот день не попадает в первые 5 дней цикла
 * (или дата начала была неизвестна). Тогда возвращает новое profile.lastAgo (дней от сегодня до начала), иначе null.
 * Если по расчёту уже идут месячные (день 1–5), ничего не двигаем: скорее всего, первые дни просто не отметили.
 * Если дату начала указали примерно (profile.lastApprox), первая отметка всегда считается днём 1.
 */
export function newCycleStartAgo(profile, dayK, todayK, prevDayPeriod) {
  if (!profile.cycle || profile.pregnant || profile.menopause || prevDayPeriod) return null;
  const ago = diffDays(todayK, dayK);
  if (ago < 0 || ago > 60) return null;
  if (profile.lastApprox) return ago; // дата была примерной — первая отметка уточняет начало цикла
  const cd = cycleDay(profile, dayK, todayK);
  if (cd >= 1 && cd <= periodLen(profile)) return null;
  return ago;
}

/** Дни начала месячных по отметкам: отмеченный день, накануне которого отметки не было. По возрастанию. */
export function cycleStarts(log) {
  return Object.keys(log).filter((k) => log[k] && log[k].period).sort()
    .filter((k, i, all) => i === 0 || diffDays(k, all[i - 1]) > 1);
}

/**
 * Длина цикла по отметкам: среднее трёх последних промежутков между началами (только правдоподобные, 21–40 дней).
 * starts — даты начала по возрастанию (cycleStarts + новое начало). Если промежутков нет — fallback.
 */
export function learnedLength(starts, fallback) {
  const gaps = [];
  for (let i = 1; i < starts.length; i++) {
    const g = diffDays(starts[i], starts[i - 1]);
    if (g >= 21 && g <= 40) gaps.push(g);
  }
  if (!gaps.length) return fallback;
  const last = gaps.slice(-3);
  return Math.round(last.reduce((a, b) => a + b, 0) / last.length);
}

/** «Цикл обычно» в настройках: вариант → длина цикла. «Разный» — profile.irregular, длину не трогаем. */
export const CYCLE_LEN_BUCKETS = [['до 25', 24], ['26–30', 28], ['31+', 33]];
export const lenBucket = (len) => (len <= 25 ? 'до 25' : len <= 30 ? '26–30' : '31+');

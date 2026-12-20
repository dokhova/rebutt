// Рассылки бота: тексты, время отправки, кому пора. Чистая логика — общая для сервера (api/_lib/notify.js) и админки (src/admin).

/** Часовой пояс, пока человек не открыл приложение и мы не знаем его собственный */
export const DEFAULT_TZ = 'Europe/Moscow';
/** Подстановка в подзаголовке: чего не хватает за день */
export const MISSING_TOKEN = '{осталось}';
/** Варианты на кнопке «Изменить время» */
export const TIME_CHOICES = ['09:00', '13:00', '18:00', '20:00', '21:00', '22:00'];
/** Столько сообщений подряд без захода в приложение — и перестаём писать, пока человек не вернётся */
export const MAX_UNANSWERED = 7;
/** Если сервер опоздал, отправляем не позже чем через столько минут */
export const LATE_LIMIT_MIN = 120;
export const TITLE_MAX = 120;
export const BODY_MAX = 1000;

export const BUTTON_MAX = 40;
/** Куда ведёт кнопка: экран приложения, своя ссылка или без кнопки. text — подпись по умолчанию */
export const BUTTON_TARGETS = [
  { id: 'today', title: 'Главная', text: 'Открыть rebutt' },
  { id: 'add', title: 'Запись дня', text: 'Записать' },
  { id: 'insights', title: 'Инсайты', text: 'Смотреть инсайты' },
  { id: 'assistant', title: 'ИИ-помощник', text: 'Спросить ИИ' },
  { id: 'profile', title: 'Профиль', text: 'Открыть профиль' },
  { id: 'url', title: 'Своя ссылка', text: 'Открыть' },
  { id: 'none', title: 'Без кнопки', text: '' }
];
const SCREENS = ['today', 'add', 'insights', 'assistant', 'profile'];
const isLink = (url) => { try { return /^https:\/\/\S+$/.test(url) && url.length <= 500 && !!new URL(url).hostname; } catch (_) { return false; } };

/** Метка ссылки t.me/<бот>?startapp=… : откуда пришли и какой экран открыть */
export const startParamOf = (c) => (c.only_incomplete ? 'remind' : c.kind === 'once' ? 'news' : 'regular') + '_' + c.button_target;
/** 'news_insights' → 'insights'; чужая метка — '' */
export const screenFromStart = (param) => {
  const m = /^(?:remind|regular|news)_([a-z]+)$/.exec(param || '');
  return m && SCREENS.includes(m[1]) ? m[1] : '';
};

export const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');
const minutesOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export function validTz(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch (_) { return null; }
}

/** Местные день 'YYYY-MM-DD', минуты от полуночи и день недели (1 — понедельник) */
export function localClock(tz, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: validTz(tz) || DEFAULT_TZ, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const day = p.year + '-' + p.month + '-' + p.day;
  return { day, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: new Date(day + 'T00:00:00Z').getUTCDay() || 7 };
}

/**
 * Пора ли отправить постоянную рассылку. Возвращает местный день или null.
 * Если рассылку включили (или человек сменил время) уже после назначенного часа, сегодня не отправляем.
 */
export function dueDay(campaign, pref, user, now = new Date()) {
  if (!campaign.active || user.blocked_at || (pref && pref.disabled_at)) return null;
  if (unansweredOf(pref, user) >= MAX_UNANSWERED) return null;
  const clock = localClock(user.tz, now);
  if (!campaign.weekdays.includes(clock.weekday)) return null;
  const late = clock.minutes - minutesOf((pref && pref.send_time) || campaign.send_time);
  if (late < 0 || late >= LATE_LIMIT_MIN) return null;
  const planned = Math.floor(now.getTime() / 60000) * 60000 - late * 60000;
  const since = Math.max(Date.parse(campaign.activated_at) || 0, Date.parse(pref && pref.time_changed_at) || 0);
  return planned >= Math.floor(since / 60000) * 60000 ? clock.day : null;
}

/** Сколько сообщений подряд остались без захода в приложение */
export const unansweredOf = (pref, user) => {
  if (!pref) return 0;
  const seen = Date.parse(user.last_seen_at) || 0;
  return seen > (Date.parse(pref.last_sent_at) || 0) ? 0 : pref.unanswered || 0;
};

const PARTS = [['food', 'еда', 'Осталась'], ['water', 'жидкость', 'Осталась'], ['stool', 'стул', 'Остался']];

/** done = { food, water, stool } → «Остались жидкость и стул.» Пустой день и полный день — пустая строка */
export function missingLine(done) {
  const left = PARTS.filter(([k]) => !done[k]);
  if (!left.length || left.length === PARTS.length) return '';
  return left.length === 1 ? left[0][2] + ' ' + left[0][1] + '.' : 'Остались ' + left.map((x) => x[1]).join(' и ') + '.';
}

export const isDayComplete = (done) => PARTS.every(([k]) => done[k]);

/** Подзаголовок с подставленными данными */
export const renderBody = (body, done) => (body || '').split(MISSING_TOKEN).join(missingLine(done || {})).replace(/ {2,}/g, ' ').trim();

/** Ошибка в полях рассылки или '' */
export function campaignError(c) {
  if (!String(c.title || '').trim()) return 'Добавьте заголовок';
  if (c.title.length > TITLE_MAX) return 'Заголовок длиннее ' + TITLE_MAX + ' символов';
  if ((c.body || '').length > BODY_MAX) return 'Подзаголовок длиннее ' + BODY_MAX + ' символов';
  if (c.kind === 'once' && (c.title + (c.body || '')).includes(MISSING_TOKEN)) return MISSING_TOKEN + ' работает только в постоянных рассылках';
  if (c.title.includes(MISSING_TOKEN)) return MISSING_TOKEN + ' работает только в подзаголовке';
  if (!BUTTON_TARGETS.some((t) => t.id === c.button_target)) return 'Выберите, куда ведёт кнопка';
  if (c.button_target !== 'none' && !String(c.button_text || '').trim()) return 'Добавьте текст кнопки';
  if ((c.button_text || '').length > BUTTON_MAX) return 'Текст кнопки длиннее ' + BUTTON_MAX + ' символов';
  if (c.button_target === 'url' && !isLink(c.button_url || '')) return 'Ссылка должна начинаться с https://';
  if (c.kind === 'recurring') {
    if (!isTime(c.send_time)) return 'Укажите время';
    if (c.audience === 'selected' && !(c.recipients || []).length) return 'Выберите, кому отправлять';
    if (!Array.isArray(c.weekdays) || !c.weekdays.length || c.weekdays.some((d) => ![1, 2, 3, 4, 5, 6, 7].includes(d))) return 'Выберите хотя бы один день';
  }
  return '';
}

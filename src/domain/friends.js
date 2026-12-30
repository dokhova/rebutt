// Трекинг с друзьями: серия «N дней подряд», дни недели, кто сегодня ещё не отметился.
// Чистая логика — без DOM и сети, общая для приложения и сервера (api/friends.js).
//
// Участник (Member): { id, name, me?, joinedDay: 'YYYY-MM-DD', days: { 'YYYY-MM-DD': { m: boolean, c: number|null } } }
//   m — отметился в этот день (хоть одна запись: стул, еда или жидкость)
//   c — комфорт кишечника за 7 дней на этот день, % (null — нет данных)
//
// Правила (описаны и в docs/ARCHITECTURE.md → «Друзья»):
//   • В группе ты и до FRIENDS_MAX друзей.
//   • День засчитывается, когда отметились все, кто «в счёте». В счёте — кто вступил раньше этого дня
//     (в день прихода новичок не обязан отмечаться) и отмечался хотя бы раз за 3 предыдущих дня
//     (пропавший тускнеет и не держит всех на нуле).
//   • Серия — дни подряд, заканчивая вчера; сегодняшний день добавляется, когда засчитан, и не обрывает серию, пока идёт.

/** Как часто перечитывать друзей, пока открыта главная или Инсайты, мс. null — незачем.
 *  waiting — недавно звали друга: ждём, что он вот-вот войдёт */
export const friendsPollMs = ({ waiting, inGroup }) => (waiting ? 5000 : inGroup ? 30000 : null);

export const FRIENDS_MAX = 4;
/** Сколько дней без отметок — и человек перестаёт влиять на серию */
export const INACTIVE_DAYS = 3;
/** На сколько дней назад считаем серию и лучшую серию */
export const STREAK_HORIZON = 60;

const marked = (m, k) => !!(m.days && m.days[k] && m.days[k].m);

/** Отмечался ли хотя бы раз за INACTIVE_DAYS дней до k */
function recent(m, k, addDays) {
  for (let i = 1; i <= INACTIVE_DAYS; i++) if (marked(m, addDays(k, -i))) return true;
  return false;
}

/** Засчитан ли день k для группы */
export function dayCounts(members, k, addDays) {
  const present = members.filter((m) => m.joinedDay <= k);
  if (present.length < 2) return false;
  const required = present.filter((m) => m.joinedDay < k && recent(m, k, addDays));
  if (!required.length) return present.some((m) => marked(m, k));
  return required.every((m) => marked(m, k));
}

/** Серия «N дней подряд» на сегодня */
export function streakOf(members, todayK, addDays) {
  let n = 0;
  for (let i = 1; i <= STREAK_HORIZON; i++) {
    if (!dayCounts(members, addDays(todayK, -i), addDays)) break;
    n++;
  }
  return n + (dayCounts(members, todayK, addDays) ? 1 : 0);
}

/** Лучшая серия за STREAK_HORIZON дней */
export function bestStreakOf(members, todayK, addDays) {
  let best = 0, run = 0;
  for (let i = STREAK_HORIZON; i >= 0; i--) {
    if (dayCounts(members, addDays(todayK, -i), addDays)) { run++; best = Math.max(best, run); } else run = 0;
  }
  return best;
}

/** Семь дней с понедельника: засчитан ли день; будущие — пустые */
export function weekDays(members, mondayK, todayK, addDays) {
  return Array.from({ length: 7 }, (_, i) => {
    const k = addDays(mondayK, i);
    return { k, future: k > todayK, on: k <= todayK && dayCounts(members, k, addDays) };
  });
}

/** Отметился ли участник сегодня; комфорт на сегодня (или последний известный за 7 дней) */
export function memberToday(m, todayK, addDays) {
  let comfort = null;
  for (let i = 0; i < 7 && comfort == null; i++) {
    const d = m.days && m.days[addDays(todayK, -i)];
    if (d && d.c != null) comfort = d.c;
  }
  return { marked: marked(m, todayK), comfort, isNew: m.joinedDay === todayK && !m.me };
}

/** Только имя — даже если в Telegram указаны имя и фамилия */
export const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'Друг';

/** «Лена», «Лена и Олег», «Лена, Олег и Ника» */
export function namesList(names) {
  if (names.length <= 1) return names[0] || '';
  return names.slice(0, -1).join(', ') + ' и ' + names[names.length - 1];
}

/** Подпись под заголовком блока: кто сегодня ещё не отметился, кто новенький */
export function groupStatus(members, todayK, addDays) {
  const others = members.filter((m) => !m.me);
  const me = members.find((m) => m.me);
  const fresh = others.filter((m) => m.joinedDay === todayK);
  const waiting = others.filter((m) => !marked(m, todayK) && m.joinedDay !== todayK);
  const meWaiting = me && !marked(me, todayK);
  if (!meWaiting && !waiting.length) {
    return { text: fresh.length ? namesList(fresh.map((m) => firstName(m.name))) + ' с вами с сегодня' : 'Все отметились', done: !fresh.length, waiting: [] };
  }
  if (meWaiting && !waiting.length) return { text: 'Отметься, чтобы продолжить серию', done: false, waiting: [] };
  const names = waiting.map((m) => firstName(m.name));
  return { text: namesList(meWaiting ? ['Ты', ...names] : names) + ' ещё нет', done: false, waiting: waiting.map((m) => m.id) };
}

/** «4 дня подряд», «1 день подряд» */
export function streakTitle(n) {
  const a = n % 10, b = n % 100;
  const w = a === 1 && b !== 11 ? 'день' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'дня' : 'дней';
  return n + ' ' + w + ' подряд';
}

/** Ключи дня → { m, c } по записям одного человека (log — формат domain/score.js) */
export function daysFromLog(log, fromK, toK, { hasData, weekComfort, addDays }) {
  const out = {};
  for (let k = fromK; k <= toK; k = addDays(k, 1)) {
    const wc = weekComfort(log, k, addDays);
    const m = hasData(log[k]);
    if (m || wc) out[k] = { m, c: wc ? wc.value : null };
  }
  return out;
}

/** Код приглашения из метки startapp: 'f_7KQ2AB' → '7KQ2AB' */
export const inviteCodeFrom = (startParam) => {
  const m = /^f_([A-Za-z0-9]{4,16})$/.exec(startParam || '');
  return m ? m[1] : '';
};

// Личный совет дня: после каждой записи сверяем её с прошлыми и подбираем проверенный совет (domain/evidence.js).
// Здесь только расчёт — что изменилось и что подходит. Текст под человека пишет ИИ (api/tip.js); нет сети — берём готовый.
import { SYMPTOM_OK } from './catalog.js';
import { addDays, diffDays } from './dates.js';
import { hasData, fiberOf } from './score.js';
import { dailyTargets } from './targets.js';
import { EVIDENCE, evidenceById, withCaution } from './evidence.js';

const PAST_DAYS = 14, WEEK = 7;
/** Совет не возвращается столько дней */
export const REPEAT_DAYS = 30;
const MAX_CANDIDATES = 5;

const norm = (d) => ({ gut: [], meals: [], water: 0, ...(d || {}) });
const types = (d) => d.gut.filter((g) => g.type > 0).map((g) => g.type);
const lastType = (d) => types(d).slice(-1)[0] || 0;
const syms = (d) => new Set(d.gut.flatMap((g) => g.sym || []).filter((s) => s !== SYMPTOM_OK));
const gassy = (d) => syms(d).has('Вздутие') || syms(d).has('Газы');
const hard = (d) => (types(d).length ? lastType(d) <= 2 : d.gut.some((g) => g.type === 0));
const okType = (d) => lastType(d) >= 3 && lastType(d) <= 5;
const foodText = (d) => d.meals.map((m) => (m.name || '') + ' ' + (m.note || '')).join('\n');
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/** Когда не до советов: спокойно говорим про специалиста, без ИИ и без юмора */
function careTip(d) {
  if (!d) return null;
  if (d.gut.some((g) => g.color === 'red' || g.color === 'dark')) return { id: 'color', icon: 'calm', tone: 'sens', title: 'Цвет стоит показать специалисту', text: 'Чаще причина в еде, но если непонятно, откуда он, лучше не гадать.', sources: ['nhs_bowel'] };
  if (syms(d).has('Боль')) return { id: 'pain', icon: 'calm', tone: 'sens', title: 'Сегодня можно помягче', text: 'Если боль сильная или повторяется, лучше обратиться к специалисту.', sources: ['nhs_bowel'] };
  if (lastType(d) >= 6) return { id: 'sip', icon: 'water', tone: 'sens', title: 'Пить понемногу весь день', text: 'Так легче восполнить жидкость. Если держится несколько дней, лучше к специалисту.', sources: ['nhs_bowel'] };
  return null;
}

/** Помог ли прошлый совет: пробовал ли человек (видно по еде в записях) и что стало со стулом */
function followUp(log, k, history) {
  const last = [...history].filter((h) => h.day < k && diffDays(k, h.day) <= WEEK).sort((a, b) => b.day.localeCompare(a.day))
    .find((h) => (evidenceById(h.id) || {}).match);
  if (!last) return null;
  const card = evidenceById(last.id), before = norm(log[last.day]), now = norm(log[k]);
  const tried = Array.from({ length: diffDays(k, last.day) }, (_, i) => addDays(k, -i)).some((x) => card.match.test(foodText(norm(log[x]))));
  if (!tried || !types(now).length || !hard(before)) return null;
  return okType(now)
    ? { id: 'follow_good', title: 'После ' + card.what + ' стул мягче', text: 'Совпадение или нет, покажут следующие записи.' }
    : hard(now) ? { id: 'follow_same', title: 'После ' + card.what + ' пока без перемен', text: 'Пары дней для этого мало.' } : null;
}

/** Сверка записи с прошлыми: самое заметное — первым. Каждое наблюдение — факт из записей, без причин */
export function observe(log, k, history = []) {
  const d = norm(log[k]);
  if (!hasData(d)) return [];
  const past = [];
  for (let i = 1; i <= PAST_DAYS; i++) { const p = norm(log[addDays(k, -i)]); if (hasData(p)) past.push(p); }
  if (!past.length) return [];
  const out = [], add = (id, title, text) => out.push({ id, title, text });

  const f = followUp(log, k, history);
  if (f) out.push(f);

  const prev = past.find((p) => types(p).length || p.gut.some((g) => g.type === 0));
  if (prev && types(d).length) {
    if (!f && hard(prev) && okType(d)) add('softer', 'Стул стал мягче', 'В прошлый раз было труднее.');
    else if (okType(prev) && hard(d)) add('harder', 'Стул стал твёрже', 'В прошлый раз был мягче.');
    else if (!f && hard(prev) && hard(d)) add('hard_again', 'Стул снова твёрдый', 'Как и в прошлой записи.');
  }
  const felt = past.find((p) => p.gut.length);
  if (felt && d.gut.length) {
    if (gassy(felt) && !gassy(d) && !syms(d).size) add('gas_gone', 'Живот успокоился', 'В прошлый раз вздувало, сегодня нет.');
    else if (gassy(d) && gassy(felt)) add('gas_again', 'Вздутие не первый раз подряд', 'Было и в прошлой записи.');
    else if (gassy(d)) add('gas_new', 'Сегодня вздутие', 'В прошлой записи его не было.');
  }
  const waters = past.map((p) => p.water).filter((x) => x > 0);
  if (d.water > 0 && waters.length >= 2) {
    if (d.water >= avg(waters) * 1.3) add('water_up', 'Жидкости больше обычного', 'Обычно в твоих записях её меньше.');
    else if (d.water <= avg(waters) * 0.7) add('water_down', 'Жидкости меньше обычного', 'День ещё может это исправить.');
  }
  const fibers = past.map(fiberOf).filter((x) => x != null), fiber = fiberOf(d);
  if (fiber != null && fibers.length >= 2) {
    if (fiber >= avg(fibers) * 1.3) add('fiber_up', 'Клетчатки больше обычного', 'Еда сегодня разнообразнее.');
    else if (fiber <= avg(fibers) * 0.7) add('fiber_down', 'Клетчатки меньше обычного', 'Овощей или фруктов сегодня маловато.');
  }
  if (!out.length && !syms(d).size && okType(d)) add('steady', 'Как обычно, и это хорошо', 'Без сюрпризов по сравнению с прошлыми днями.');
  return out;
}

/** Состояния: today — видно в сегодняшней записи, week — повторялось за неделю */
function states(log, k, profile) {
  const week = [];
  for (let i = 0; i < WEEK; i++) { const d = norm(log[addDays(k, -i)]); if (hasData(d)) week.push({ ...d, ago: i }); }
  const t = dailyTargets(profile), out = {};
  const mark = (name, pred) => {
    if (week.some((d) => d.ago === 0 && pred(d))) out[name] = 'today';
    else if (week.filter(pred).length >= 2) out[name] = 'week';
  };
  mark('hard', hard); mark('gas', gassy);
  mark('dry', (d) => d.water > 0 && d.water < t.waterMl * 0.65);
  mark('lowfiber', (d) => fiberOf(d) != null && fiberOf(d) < t.fiberG * 0.65);
  if (!Object.keys(out).length && week.length) out.steady = 'today';
  return out;
}

const GOAL_STATE = { stool: 'hard', bloat: 'gas' };

/**
 * План совета на день k: { care } — только бережный совет; иначе { seen, candidates }.
 *   seen       — наблюдения observe()
 *   candidates — id карточек, лучшие первыми; без тех, что показывали за REPEAT_DAYS (все показали — самые давние)
 * history — [{ day, id }] показанных советов.
 */
export function tipPlan(log, k, profile = {}, history = []) {
  const recentDay = [0, 1].map((i) => norm(log[addDays(k, -i)])).find(hasData);
  const care = careTip(recentDay);
  if (care) return { care, seen: [], candidates: [], states: {} };
  const st = states(log, k, profile);
  if (!Object.keys(st).length) return { care: null, seen: [], candidates: [], states: st };
  const goals = new Set((profile.goals || []).map((g) => GOAL_STATE[g]).filter(Boolean));
  const eaten = Array.from({ length: 3 }, (_, i) => foodText(norm(log[addDays(k, -i)]))).join('\n');
  const shown = new Map();
  for (const h of history) if (h.day < k && (!shown.has(h.id) || shown.get(h.id) < h.day)) shown.set(h.id, h.day);

  const fit = EVIDENCE.map((c, i) => {
    if (c.avoid && c.avoid(profile)) return null;
    if (c.gasRisk && st.gas) return null;
    const score = Math.max(0, ...c.for.map((s) => (st[s] === 'today' ? 4 : st[s] === 'week' ? 2 : 0) && (st[s] === 'today' ? 4 : 2) + (goals.has(s) ? 1 : 0)));
    if (!score) return null;
    return { c, i, score: score + c.for.filter((s) => st[s]).length * 0.5 - (c.match && c.match.test(eaten) ? 3 : 0) };
  }).filter(Boolean);
  const fresh = fit.filter(({ c }) => !shown.has(c.id) || diffDays(k, shown.get(c.id)) >= REPEAT_DAYS);
  // при равных — порядок меняется по дням, чтобы у разных людей и дней первым был не один и тот же совет
  const turn = (i) => (i * 7 + diffDays(k, '2026-01-01') * 5) % EVIDENCE.length;
  const list = fresh.length
    ? fresh.sort((a, b) => b.score - a.score || turn(a.i) - turn(b.i))
    : fit.sort((a, b) => shown.get(a.c.id).localeCompare(shown.get(b.c.id)));
  return { care: null, seen: observe(log, k, history), candidates: list.slice(0, MAX_CANDIDATES).map(({ c }) => c.id), states: st };
}

/** Строки блока: сверка + совет. ai — ответ /api/tip ({ card_id, title, text, seen_title, seen_text }); без него — готовые тексты */
export function tipRows(plan, ai = null) {
  if (plan.care) return [plan.care];
  const card = evidenceById(ai && plan.candidates.includes(ai.card_id) ? ai.card_id : plan.candidates[0]);
  const rows = [], first = plan.seen[0];
  if (first) rows.push({ id: 'seen', icon: 'ai', tone: 'mild', title: (ai && ai.seen_title) || first.title, text: ai && ai.seen_title ? ai.seen_text || '' : first.text, sources: [] });
  if (card) {
    const own = ai && ai.card_id === card.id && ai.title && ai.text;
    rows.push({ id: card.id, icon: card.icon, tone: 'calm', title: own ? ai.title : card.title, text: withCaution(card, own ? ai.text : card.text), sources: card.sources });
  }
  return rows;
}

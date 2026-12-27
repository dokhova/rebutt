// «Что может помочь» на главной: советы из записей человека + факт из исследования, почему это может сработать.
// Мы не ставим диагнозов и не командуем: заголовок — идея (не «сделай»), строка под ним — что в записях и чем это интересно.
//
// Порядок: 1) когда важно быть осторожнее (жидкий стул, боль) → 2) совпадения в записях самого человека
// (еда ↔ вздутие, стресс ↔ живот, любимое время) → 3) идеи под то, что отмечено → 4) идеи под цели → 5) просто интересное.
// Внутри группы идеи сменяются по дням, чтобы блок не повторялся.
//
// У каждой идеи из исследований есть sources (domain/sources.js) — их видно по «?» у заголовка. Нет источника — нет совета.
// Совпадения из своих записей — без источника и с оговоркой, что совпадение ещё не причина.
// Цель «Похудеть» намеренно не даёт советов про еду и калории.

import { SYMPTOM_OK } from './catalog.js';
import { addDays, diffDays } from './dates.js';
import { hasData } from './score.js';
import { isDayMeal } from './meal.js';
import { dailyTargets } from './targets.js';

const MAX = 3;
/** Неделя — для того, что происходит сейчас; две недели — для совпадений */
const WEEK = 7, PATTERN_DAYS = 14;
const HIGH_STRESS = 6;

/** Еда, которую узнаём в названии блюда: ИИ называет одно и то же по-разному («Пицца пепперони», «Пицца с грибами») */
const FOODS = [
  [/пицц/i, 'Пицца'], [/паст[аыу]|спагетти|макарон/i, 'Паста'], [/овсян/i, 'Овсянка'], [/греч/i, 'Гречка'],
  [/бургер/i, 'Бургер'], [/шаурм|шаверм/i, 'Шаурма'], [/суши|ролл/i, 'Роллы'], [/творо|сырник/i, 'Творог'],
  [/йогурт/i, 'Йогурт'], [/морожен/i, 'Мороженое'], [/фасол|чечев|горох|нут(?![а-яё])|хумус/i, 'Бобовые'], [/капуст/i, 'Капуста']
];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const foodsOf = (meal) => {
  const name = String(meal.name || '').trim(), whole = isDayMeal(meal);
  // еда за день: продукты ищем в описании, а название («Еда за день») продуктом не считаем
  const text = whole ? name + '\n' + (meal.note || '') : name;
  const known = FOODS.filter(([re]) => re.test(text)).map(([, label]) => label);
  return known.length || whole || !name || name.length > 24 ? known : [cap(name)];
};

const norm = (d) => ({ gut: [], meals: [], water: 0, ...(d || {}) });
const typesOf = (d) => d.gut.filter((g) => g.type > 0).map((g) => g.type);
const symsOf = (d) => new Set(d.gut.flatMap((g) => g.sym || []).filter((s) => s !== SYMPTOM_OK));
const gassy = (d) => symsOf(d).has('Вздутие') || symsOf(d).has('Газы');
const isHard = (d) => typesOf(d).some((t) => t <= 2) || (d.gut.some((g) => g.type === 0) && !typesOf(d).length);
const stressed = (d) => d.gut.some((g) => g.stress != null && g.stress >= HIGH_STRESS);

/** Записи за n дней, заканчивая днём k; свежие — первыми. Пустые дни пропускаем. */
function recent(log, k, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const key = addDays(k, -i), d = norm(log[key]);
    if (hasData(d)) out.push({ ...d, ago: i });
  }
  return out;
}

/** Сколько дней ели продукт и сколько раз потом, в тот же день, было вздутие или всё было ровно */
function foodStats(days) {
  const stats = new Map();
  for (const d of days) {
    const seen = new Map();
    for (const m of d.meals) {
      const time = isDayMeal(m) ? '00:00' : m.time; // за день — когда именно ели, неизвестно: берём все отметки дня
      for (const f of foodsOf(m)) if (!seen.has(f) || time < seen.get(f)) seen.set(f, time);
    }
    for (const [food, time] of seen) {
      const after = { ...d, gut: d.gut.filter((g) => g.time >= time) };
      if (!after.gut.length) continue; // после еды ничего не отмечено — сравнивать не с чем
      const s = stats.get(food) || { food, n: 0, bloat: 0, good: 0 };
      s.n++;
      if (gassy(after)) s.bloat++;
      else if (!symsOf(after).size && typesOf(after).length && typesOf(after).every((t) => t >= 3 && t <= 5)) s.good++;
      stats.set(food, s);
    }
  }
  return [...stats.values()].sort((a, b) => b.n - a.n);
}

/** Совпадения в записях самого человека */
function patterns(days, loose) {
  const out = [];
  const foods = foodStats(days);
  const bad = foods.find((f) => f.bloat >= 2 && f.bloat / f.n >= 2 / 3);
  if (bad) out.push({ id: 'food_bloat', icon: 'photo', tone: 'sens', title: bad.food + ' и вздутие', text: 'Встретились в записях не раз. Может, случайность — посмотрим, что будет дальше' });

  const both = days.filter((d) => stressed(d) && symsOf(d).size).length;
  const tense = days.filter(stressed).length;
  if (both >= 2 && both / tense >= 2 / 3) out.push({ id: 'stress_gut', icon: 'calm', tone: 'sens', title: 'Живот слышит твой стресс', text: 'В напряжённые дни он чаще даёт о себе знать. Пара минут медленного дыхания животом — простой способ это проверить', sources: ['breathing'] });

  const good = foods.find((f) => f.good >= 3 && f.good / f.n >= 0.75);
  if (good) out.push({ id: 'food_good', icon: 'fiber', tone: 'calm', title: good.food + ' и спокойный живот', text: 'В дни с такой едой ты чаще отмечаешь, что всё ровно' });

  const times = days.flatMap((d) => d.gut.filter((g) => g.type > 0).map((g) => g.time));
  if (!loose && times.length >= 4 && times.filter((t) => t >= '05:00' && t < '12:00').length / times.length >= 0.7) {
    out.push({ id: 'morning', icon: 'warm', tone: 'calm', title: 'Твоё время — утро', text: 'Чаще всего стул у тебя до обеда. Кишечник просыпается вместе с тобой и оживает после еды', sources: ['colon_day', 'heaton'] });
  }
  return out;
}

/** Идеи из исследований. when — в чьих записях это к месту; goal — под какие цели подходит и без записей. */
const IDEAS = [
  { id: 'footstool', when: 'hard', goal: 'stool', icon: 'calm', tone: 'mild', title: 'Подставка под ноги в туалете', text: 'Колени выше бёдер — и тужиться меньше. Проверили на добровольцах', sources: ['footstool'] },
  { id: 'kiwi', when: 'hard', goal: 'stool', icon: 'fiber', tone: 'calm', title: 'Киви на перекус', text: 'Пара киви в день помогала стулу не хуже, чем псиллиум — известная клетчатка', sources: ['kiwi'] },
  { id: 'coffee', when: 'hard', goal: 'stool', icon: 'warm', tone: 'mild', title: 'Кофе будит и кишечник', text: 'У некоторых он оживает через несколько минут. Без кофеина тоже работает', sources: ['coffee'], skip: (p) => p.pregnant || p.feeding },
  { id: 'phone', when: 'hard', goal: 'stool', icon: 'calm', tone: 'mild', title: 'Туалет без телефона', text: 'С телефоном там засиживаются заметно чаще, а кишечнику долгое сидение ни к чему', sources: ['phone'] },
  { id: 'walk', when: 'gas', goal: 'bloat', icon: 'walk', tone: 'calm', title: 'Короткая прогулка после еды', text: 'В исследовании при вздутии она помогла не хуже средств из аптеки', sources: ['walk'] },
  { id: 'air', when: 'gas', goal: 'bloat', icon: 'slow', tone: 'mild', title: 'День без жвачки и газировки', text: 'С ними глотаешь лишний воздух, и часть его остаётся в животе', sources: ['air'] },
  { id: 'breath', when: 'gas', goal: 'bloat', icon: 'calm', tone: 'mild', title: 'Подышать животом', text: 'Несколько минут медленного дыхания — и вздутие у участников исследования слабело', sources: ['breathing'] },
  { id: 'breath', when: 'stress', icon: 'calm', tone: 'mild', title: 'Подышать животом', text: 'Кишечник и мозг всё время на связи. Медленное дыхание — способ сказать обоим, что всё спокойно', sources: ['breathing'] },
  { id: 'plants', when: 'food', goal: 'food', icon: 'fiber', tone: 'calm', title: 'Что-то новое с грядки', text: 'Чем больше разных растений в тарелке за неделю, тем разнообразнее микробы внутри. Орехи и специи тоже считаются', sources: ['plants'] }
];

/** Что заметили — начало строки под советом: так видно, почему он именно сейчас */
const SEEN = {
  hard: ['Стул сегодня твёрдый.', 'На неделе стул был не самым лёгким.'],
  none: ['Стула сегодня не было.'],
  gas: ['Живот сегодня вздувает.', 'На неделе живот вздувало.'],
  stress: ['Сегодня много стресса.', 'Неделя была нервной.']
};

/** Сдвиг по дням: сегодня первым один совет группы, завтра — следующий */
const rotate = (list, k) => {
  if (list.length < 2) return list;
  const n = ((diffDays(k, '2026-01-01') % list.length) + list.length) % list.length;
  return [...list.slice(n), ...list.slice(0, n)];
};

/**
 * Советы на день k.
 * @param log     — все записи { 'YYYY-MM-DD': day }; дни позже k не учитываются
 * @param profile — профиль: цели, пол, беременность, кормление
 * @returns [{ id, icon, tone, title, text, sources }]; icon: water | fiber | walk | slow | warm | calm | photo; tone: calm | mild | sens
 */
export function suggestionsFor(log, k, profile = {}) {
  const days = recent(log, k, PATTERN_DAYS);
  const week = days.filter((d) => d.ago < WEEK);
  const today = days.find((d) => d.ago === 0);
  const goals = new Set(profile.goals || []);
  const out = [];
  const add = (s) => { if (out.length < MAX && !out.some((x) => x.id === s.id)) out.push({ sources: [], ...s }); };

  // последняя отмеченная форма (сегодня или вчера) решает, жидкий ли стул сейчас
  const lastTyped = week.find((d) => d.ago <= 1 && typesOf(d).length);
  const loose = !!lastTyped && typesOf(lastTyped).slice(-1)[0] >= 6;
  const pain = !!today && symsOf(today).has('Боль');

  if (pain) add({ id: 'pain', icon: 'calm', tone: 'sens', title: 'Сегодня можно помягче', text: 'Если боль сильная или повторяется — лучше обратиться к специалисту', sources: ['nhs_bowel'] });
  if (loose) add({ id: 'sip', icon: 'water', tone: 'sens', title: 'Пить понемногу весь день', text: 'Так легче восполнить жидкость. Если держится несколько дней или есть кровь — лучше к специалисту', sources: ['nhs_bowel'] });

  // совпадения: то, что мешает, — сразу; приятное (tone calm) — после идей под сегодняшние записи
  const found = patterns(days, loose);
  rotate(found.filter((x) => x.tone !== 'calm'), k).slice(0, 1).forEach(add);

  // что отмечено: сегодня важнее, чем на неделе (на неделе — от двух дней)
  const seen = (pred) => (today && pred(today) ? 0 : week.filter(pred).length >= 2 ? 1 : -1);
  const state = { hard: loose ? -1 : seen(isHard), gas: seen(gassy), stress: seen(stressed) };
  if (loose && state.gas === 1) state.gas = -1; // жидкий стул сейчас важнее вздутия на неделе
  const fits = (i) => !(i.skip && i.skip(profile)) && !((loose || pain) && i.when === 'hard');
  for (const when of [0, 1]) {
    const now = Object.keys(state).filter((s) => state[s] === when);
    // по одной идее на каждое состояние, потом по второй
    const lists = now.map((s) => rotate(IDEAS.filter((i) => i.when === s && fits(i)), k));
    for (let n = 0; n < 2; n++) lists.forEach((l, j) => l[n] && add({ ...l[n], text: (n ? '' : SEEN[now[j] === 'hard' && !when && !typesOf(today).length ? 'none' : now[j]][when] + ' ') + l[n].text }));
    if (!when && !pain) rotate(found.filter((x) => x.tone === 'calm'), k).slice(0, 1).forEach(add);
  }

  // мало жидкости — только если её отмечают: пустая плитка не значит, что человек не пил
  const drank = week.filter((d) => d.ago > 0 && d.water > 0);
  if (!loose && drank.length >= 3 && drank.reduce((a, d) => a + d.water, 0) / drank.length < dailyTargets(profile).waterMl / 2) {
    add({ id: 'water', icon: 'water', tone: 'mild', title: 'Суп и чай тоже считаются', text: 'Жидкости в записях немного. Идёт в счёт всё: чай, кофе, суп и даже арбуз', sources: ['efsa_water'] });
  }

  // цели — и когда записей ещё нет; потом просто интересное, если еду отмечают
  rotate(IDEAS.filter((i) => goals.has(i.goal) && fits(i)), k).forEach(add);
  if (!loose && week.some((d) => d.meals.length)) IDEAS.filter((i) => i.when === 'food').forEach(add);
  return out;
}

/** 1200 → '1,2' */
export const litres = (ml) => (Math.round(ml / 100) / 10).toString().replace('.', ',');

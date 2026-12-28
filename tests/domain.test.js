// Тесты чистой логики (без браузера): npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyOf, parseKey, addDays, diffDays, mondayOf, yearsWord } from '../src/domain/dates.js';
import { gutScore, toneOf, symptomsOf } from '../src/domain/score.js';
import { cycleDay, cyclePhase, cycleHint, isPeriodDay, newCycleStartAgo, isLate, cycleStarts, learnedLength, lenBucket } from '../src/domain/cycle.js';
import { blankProfile, onboardingFlow } from '../src/domain/profile.js';
import { buildAiContext } from '../src/domain/ai-context.js';

const day = (gut, meals = [], period = false) => ({ gut, meals, period });
const g = (type, sym = []) => ({ id: String(Math.random()), time: '09:00', type, sym });

test('даты: ключи, сдвиги, понедельник', () => {
  assert.equal(keyOf(parseKey('2026-10-18')), '2026-10-18');
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(diffDays('2026-10-18', '2026-10-11'), 7);
  assert.equal(mondayOf('2026-10-18'), '2026-10-12'); // 18.10.2026 — воскресенье
  assert.deepEqual([1, 2, 5, 11, 21, 22].map(yearsWord), ['год', 'года', 'лет', 'лет', 'год', 'года']);
});

test('показатель: нет записей → null', () => {
  assert.equal(gutScore(day([])), null);
});

test('показатель: тип 4 без симптомов — хорошо', () => {
  const s = gutScore(day([g(4)]));
  assert.equal(s.idx, 91);
  assert.equal(toneOf(s.idx), 'calm');
});

test('показатель: симптомы снижают комфорт, «Всё хорошо» не считается', () => {
  assert.deepEqual(symptomsOf(day([g(4, ['Всё хорошо'])])), []);
  const s = gutScore(day([g(2, ['Вздутие', 'Тяжесть'])]));
  assert.equal(s.comfort, 44);
  assert.equal(s.idx, 62); // 0.35·55 + 0.3·90 + 0.35·44
  assert.equal(toneOf(s.idx), 'mild');
  assert.equal(toneOf(61), 'sens');
});

test('показатель: «стула не было»', () => {
  const s = gutScore(day([g(0)]));
  assert.equal(s.n, 0);
  assert.equal(s.had, true);
  assert.equal(s.reg, 50);
});

test('цикл: день и фаза', () => {
  const p = { ...blankProfile(), cycle: true, lastAgo: 0, len: 28 };
  assert.equal(cycleDay(p, '2026-10-18', '2026-10-18'), 1);
  assert.equal(cycleDay(p, '2026-11-15', '2026-10-18'), 29); // через 28 дней месячных нет — 29-й день, не снова 1-й
  assert.equal(cycleDay(p, '2026-10-17', '2026-10-18'), 28); // накануне начала — последний день прошлого цикла
  assert.equal(cyclePhase(3, 28)[0], 'Месячные');
  assert.equal(cyclePhase(25, 28)[0], 'Перед месячными');
  assert.equal(cycleDay({ ...p, cycle: false }, '2026-10-18', '2026-10-18'), 0);
  assert.equal(isPeriodDay(p, day([]), 2), true);
});

test('цикл: отметка месячных сдвигает начало цикла, только если это новый цикл', () => {
  const p = { ...blankProfile(), cycle: true, lastAgo: 20, len: 28 }; // сегодня 21-й день
  assert.equal(newCycleStartAgo(p, '2026-11-14', '2026-11-14', false), 0);      // пришли раньше расчёта — сегодня день 1
  assert.equal(newCycleStartAgo(p, '2026-11-12', '2026-11-14', false), 2);      // отметили позавчера
  assert.equal(newCycleStartAgo(p, '2026-11-14', '2026-11-14', true), null);    // вчера тоже были — это не начало
  assert.equal(newCycleStartAgo({ ...p, lastAgo: 2 }, '2026-11-14', '2026-11-14', false), null); // по расчёту уже день 3
  assert.equal(newCycleStartAgo({ ...p, lastUnknown: true }, '2026-11-14', '2026-11-14', false), 0); // дата не была известна
  assert.equal(newCycleStartAgo({ ...p, pregnant: true }, '2026-11-14', '2026-11-14', false), null);
  assert.equal(newCycleStartAgo(p, '2026-11-15', '2026-11-14', false), null);   // будущий день
});

test('онбординг: шаги по полу', () => {
  assert.deepEqual(onboardingFlow({ sex: 'm' }), ['consent', 'about', 'goals']);
  assert.deepEqual(onboardingFlow({ sex: 'f' }), ['consent', 'about', 'goals', 'cycle']);
});

test('цикл: беременность отключает фазы, на КОК — две фазы', () => {
  const p = { ...blankProfile(), cycle: true, lastAgo: 0, len: 28 };
  assert.equal(cycleDay({ ...p, pregnant: true }, '2026-10-18', '2026-10-18'), 0);
  assert.equal(cyclePhase(3, 28, true)[0], 'Перерыв в таблетках');
  assert.equal(cyclePhase(20, 28, true)[0], 'Приём таблеток');
});

test('контекст для ИИ: подробно — дни с данными за 30 дней, в сводке — всё время', () => {
  const log = { '2026-10-18': day([g(4)]), '2026-10-01': day([g(3)]), '2026-09-01': day([g(2, ['Вздутие'])]), '2026-10-10': day([]) };
  const ctx = buildAiContext({ ...blankProfile(), name: 'А', sex: 'f', goals: ['stool'] }, log, '2026-10-18');
  assert.deepEqual(ctx.days.map((d) => d.date), ['2026-10-01', '2026-10-18']);
  assert.deepEqual(ctx.profile.goals, ['Наладить стул']);
  assert.equal(ctx.summary.days_logged, 3);
  assert.deepEqual(ctx.summary.bristol_type_counts, { 2: 1, 3: 1, 4: 1 });
  assert.deepEqual(ctx.summary.symptom_days, { 'Вздутие': 1 });
  assert.equal(ctx.profile.name, undefined); // имя ИИ не нужно
});

test('блюдо: нормализация ответа ИИ и КБЖУ', async () => {
  const { normalizeMeal, mealStats } = await import('../src/domain/meal.js');
  const m = normalizeMeal({ name: 'Гречка', kcal: '410.6', protein: 15.04, fat: -3, carbs: 70, fiber: 8.25, tone: 'weird', tip: 'ok' });
  assert.equal(m.kcal, 411);
  assert.equal(m.fat, 0);
  assert.equal(m.fiber, 8.3);
  assert.equal(m.tone, 'mild');
  assert.equal(m.verdict, 'Нормально');
  assert.deepEqual(mealStats(m).map((x) => x.label), ['Белки', 'Жиры', 'Углеводы', 'Клетчатка']);
});

import { splitSentences } from '../src/domain/text.js';

test('splitSentences: делит по знакам препинания и не теряет их', () => {
  assert.deepEqual(splitSentences('Всё спокойно. Пейте воду! Как вы? Хорошо…  Дальше'), ['Всё спокойно.', 'Пейте воду!', 'Как вы?', 'Хорошо…', 'Дальше']);
  assert.deepEqual(splitSentences(''), []);
});

// ---------- главная: клетчатка, жидкость, «Что может помочь» ----------
import { fiberOf, waterOf, hasData } from '../src/domain/score.js';
import { suggestionsFor, litres } from '../src/domain/suggestions.js';

const dw = (gut, meals = [], water = 0) => ({ gut, meals, period: false, water });

test('клетчатка и жидкость за день', () => {
  assert.equal(fiberOf(dw([])), null); // блюд нет — «—», а не 0
  assert.equal(fiberOf(dw([], [{ fiber: 5 }, { fiber: 6.4 }])), 11);
  assert.equal(waterOf(dw([], [], 1200)), 1200);
  assert.equal(hasData(dw([], [], 250)), true);
  assert.equal(litres(1200), '1,2');
  assert.equal(litres(2000), '2');
});


// ---------- рост, вес, личные ориентиры, контекст ИИ ----------
import { dailyTargets } from '../src/domain/targets.js';
import { parseBodyInput, validHeight, validWeight, profileTraits } from '../src/domain/profile.js';
import { foodContext, aiContextHash } from '../src/domain/ai-context.js';

test('рост и вес: ввод только цифрами, диапазон проверяется отдельно', () => {
  assert.equal(parseBodyInput('172 см'), 172);
  assert.equal(parseBodyInput('62,5'), 625); // запятую выкидываем: вес — целые кг, 625 потом не пройдёт проверку
  assert.equal(parseBodyInput(''), null);
  assert.equal(parseBodyInput('12345'), 123);
  assert.equal(validHeight(172), 172);
  assert.equal(validHeight(17), null);
  assert.equal(validWeight(62), 62);
  assert.equal(validWeight(625), null);
  const traits = profileTraits({ ...blankProfile(), height: 172, weight: 62 });
  assert.equal(traits.has_height, true);
  assert.equal(traits.has_weight, true);
  assert.equal(traits.weight, undefined); // сам вес в аналитику не уходит
});

test('нормы: клетчатка по ВОЗ, вода по EFSA; вес и рост на нормы не влияют', () => {
  assert.deepEqual(dailyTargets(blankProfile()), { waterMl: 2000, fiberG: 25 });
  assert.deepEqual(dailyTargets({ ...blankProfile(), sex: 'f', weight: 90, height: 190 }), { waterMl: 2000, fiberG: 25 });
  assert.deepEqual(dailyTargets({ ...blankProfile(), sex: 'm', age: 60 }), { waterMl: 2500, fiberG: 25 });
  assert.equal(dailyTargets({ ...blankProfile(), sex: 'f', pregnant: true }).waterMl, 2300);
  assert.equal(dailyTargets({ ...blankProfile(), sex: 'm', pregnant: true }).waterMl, 2500);
});

test('у каждой карточки «?» есть источник со ссылкой', async () => {
  const { SOURCES, infoCards } = await import('../src/domain/sources.js');
  const cards = infoCards(dailyTargets(blankProfile()));
  for (const topic of ['fiber', 'water', 'targets', 'bristol', 'tips']) {
    assert.ok(cards[topic] && cards[topic].length, topic);
    for (const c of cards[topic]) {
      assert.ok(c.title && c.text && c.sources.length, topic);
      for (const id of c.sources) assert.match(SOURCES[id].url, /^https:\/\//, id);
    }
  }
});

test('контекст ИИ: рост, вес, цели, свои слова и ориентиры', () => {
  const p = { ...blankProfile(), sex: 'f', age: 31, height: 168, weight: 60, goals: ['bloat', 'other'], other: 'понять, что с кофе' };
  const ctx = buildAiContext(p, { '2026-10-18': { ...day([g(4)], [{ id: 'm', time: '09:00', name: 'Овсянка', kcal: 300, fiber: 8 }]), water: 750 } }, '2026-10-18');
  assert.equal(ctx.profile.height_cm, 168);
  assert.equal(ctx.profile.weight_kg, 60);
  assert.deepEqual(ctx.profile.goals, ['Избавиться от вздутия', 'Другое', 'понять, что с кофе']);
  assert.equal(ctx.profile.own_goal, 'понять, что с кофе');
  assert.deepEqual(ctx.profile.daily_targets, { water_ml: 2000, fiber_g: 25 });
  assert.equal(ctx.days[0].water_ml, 750);
  assert.equal(ctx.days[0].fiber_g, 8);
  const fc = foodContext(p, { '2026-10-18': { ...day([], [{ id: 'm', time: '09:00', name: 'Овсянка', fiber: 8 }]), water: 750 } }, '2026-10-18');
  assert.deepEqual(fc.today_so_far, { fiber_g: 8, water_ml: 750, meals: ['Овсянка'], symptoms: [] });
});

test('кэш инсайтов сбрасывается, когда меняется профиль', () => {
  const log = { '2026-10-18': day([g(4)]) };
  const a = aiContextHash(buildAiContext({ ...blankProfile(), weight: 60 }, log, '2026-10-18'));
  const b = aiContextHash(buildAiContext({ ...blankProfile(), weight: 80 }, log, '2026-10-18'));
  assert.notEqual(a, b);
});

test('цикл на «Сегодня» — только в окна месячных и овуляции', () => {
  assert.equal(cycleHint(3, 28, false, true)[0], 'Месячные');
  assert.equal(cycleHint(14, 28)[0], 'Овуляция');
  assert.equal(cycleHint(27, 28)[0], 'Скоро месячные');
  assert.equal(cycleHint(8, 28), null);
  assert.equal(cycleHint(20, 28), null);
  assert.equal(cycleHint(14, 28, true), null); // КОК — только кровотечение отмены
  assert.equal(cycleHint(0, 28), null);
});

// ---------- черновик «+» ----------
import { draftForStorage, restoreDraft, isDraftEmpty, draftSections, DRAFT_TTL_MS } from '../src/domain/draft.js';

const blankF = () => ({ section: 'stool', water: 0, stool: '', type: 4, sym: [], color: '', stress: null, period: '', food: 'pick', photo: '', art: '', note: '', result: null, source: '', fixOpen: false, fix: '', fixing: false });

test('черновик: пустая форма не сохраняется', () => {
  assert.equal(isDraftEmpty(blankF()), true);
  assert.equal(draftForStorage(blankF()), null);
});

test('черновик: описание блюда и фото считаются заполненным питанием', () => {
  assert.equal(draftSections({ ...blankF(), note: 'гречка' }).food, true);
  assert.equal(draftSections({ ...blankF(), photo: 'blob:x' }).food, true);
  assert.equal(draftSections({ ...blankF(), note: '   ' }).food, false);
});

test('черновик: сохраняется и восстанавливается, процесс разбора сбрасывается', () => {
  const now = 1_000_000;
  const f = { ...blankF(), stool: 'had', type: 3, sym: ['bloat'], water: 250, food: 'scan', photo: 'blob:abc', note: 'суп', fixing: true, art: 'loading' };
  const saved = draftForStorage(f, now);
  assert.equal(saved.hasPhoto, true);
  assert.equal(saved.photo, undefined); // само фото — в IndexedDB
  assert.equal(saved.food, 'pick');
  const back = restoreDraft(JSON.parse(JSON.stringify(saved)), blankF(), now + 1000);
  assert.equal(back.stool, 'had');
  assert.equal(back.type, 3);
  assert.deepEqual(back.sym, ['bloat']);
  assert.equal(back.water, 250);
  assert.equal(back.note, 'суп');
  assert.equal(back.food, 'pick');
  assert.equal(back.photo, '');
  assert.equal(back.fixing, false);
  assert.equal(back.art, '');
});

test('черновик: разобранное блюдо остаётся разобранным', () => {
  const result = { name: 'Овсянка', kcal: 300 };
  const saved = draftForStorage({ ...blankF(), food: 'done', result, source: 'text', note: 'овсянка' }, 5);
  const back = restoreDraft(saved, blankF(), 10);
  assert.equal(back.food, 'done');
  assert.deepEqual(back.result, result);
});

test('черновик: старый или битый не восстанавливается', () => {
  const saved = draftForStorage({ ...blankF(), water: 500 }, 0);
  assert.equal(restoreDraft(saved, blankF(), DRAFT_TTL_MS + 1), null);
  assert.equal(restoreDraft(null, blankF()), null);
  assert.equal(restoreDraft({ water: 500 }, blankF()), null);
  assert.equal(restoreDraft({ savedAt: 5, food: 'done', result: null, note: '' }, blankF(), 6), null);
});

// ---------- пиксельный процент на «Сегодня» ----------
import { digitsOf, blendGlyph, easeInOut } from '../src/components/score-number.js';

test('процент: разряды выровнены вправо, клетки перетекают', () => {
  assert.deepEqual(digitsOf(7, 2), ['', '7']);
  assert.deepEqual(digitsOf(100, 3), ['1', '0', '0']);
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);
  const half = blendGlyph('1', '7', 0.5).flat();
  assert.ok(half.every((a) => a >= 0 && a <= 1));
  assert.deepEqual(blendGlyph('', '8', 1).flat().filter((a) => a === 1).length, 17);
});

// ---------- «Комфорт за 7 дней» ----------
import { weekComfort } from '../src/domain/score.js';

test('комфорт за 7 дней: среднее по неделе, выбранный день ×2', () => {
  const log = {
    '2026-11-09': dw([g(4, ['Вздутие'])]),   // 68, вес 2
    '2026-11-08': dw([g(4)]),                // 92
    '2026-11-03': dw([g(4, ['Вздутие'])])    // 68 — ещё в окне
  };
  assert.deepEqual(weekComfort(log, '2026-11-09', addDays), { value: Math.round((68 * 2 + 92 + 68) / 4), days: 3, stools: 3 });
});

test('комфорт за 7 дней: утром без записей — по прошлым дням, а не «–»', () => {
  const log = { '2026-11-08': dw([g(4)]) };
  assert.equal(weekComfort(log, '2026-11-09', addDays).value, 92);
  assert.equal(weekComfort({ '2026-11-02': dw([g(4)]) }, '2026-11-09', addDays), null); // вне окна
  assert.equal(weekComfort({}, '2026-11-09', addDays), null);
});

test('комфорт за 7 дней: стула меньше 3 раз при 4+ отмеченных днях — мягко ниже', () => {
  const none = () => dw([{ ...g(0), type: 0 }]);
  const log = { '2026-11-09': none(), '2026-11-08': none(), '2026-11-07': dw([g(4)]), '2026-11-06': none() };
  assert.deepEqual(weekComfort(log, '2026-11-09', addDays), { value: 92 - 8 * 2, days: 4, stools: 1 });
  // мало отмеченных дней — регулярность не учитываем
  assert.equal(weekComfort({ '2026-11-09': none() }, '2026-11-09', addDays).value, 92);
});

test('комфорт за 7 дней: день без стула не поднимает цифру, а симптомы в нём снижают', () => {
  const past = { '2026-11-08': dw([g(2, ['Вздутие', 'Тяжесть'])]), '2026-11-07': dw([g(4)]), '2026-11-06': dw([g(3, ['Вздутие'])]) };
  const T = '2026-11-09', was = weekComfort(past, T, addDays).value;
  const withToday = (d) => weekComfort({ ...past, [T]: dw([d]) }, T, addDays).value;
  assert.equal(was, 68);
  assert.equal(withToday(g(0)), was);
  assert.equal(withToday(g(0, ['Всё хорошо'])), was);
  assert.ok(withToday(g(0, ['Вздутие', 'Боль'])) < was);
  assert.ok(withToday(g(4)) > was);
});

import { aiQuestions } from '../src/domain/ai-questions.js';
import { AI_SUGGESTED_QUESTIONS } from '../src/domain/catalog.js';

test('вопросы ИИ: из записей недели, иначе по целям и общие', () => {
  const T = '2026-11-14';
  const p = { ...blankProfile(), goals: ['bloat'] };
  // нет данных — цель, потом общие
  assert.deepEqual(aiQuestions(p, {}, T, addDays), ['Как мне уменьшить вздутие?', ...AI_SUGGESTED_QUESTIONS.slice(0, 2)]);
  // вздутие два дня, твёрдый стул два раза, стресс два дня
  const g2 = (type, sym, stress) => ({ id: type + sym.join() + stress, time: '09:00', type, sym, stress });
  const log = {
    [T]: { gut: [g2(2, ['Вздутие'], 8)], meals: [], period: false, water: 0 },
    [addDays(T, -1)]: { gut: [g2(1, ['Вздутие'], 9)], meals: [], period: false, water: 0 }
  };
  const q = aiQuestions(p, log, T, addDays);
  assert.equal(q.length, 3);
  assert.deepEqual(q, ['Отчего у меня бывает вздутие?', 'Почему стул бывает твёрдым?', 'Как стресс влияет на мой кишечник?']);
});


test('цикл: задержка, длительность месячных, непредсказуемый цикл', () => {
  const p = { ...blankProfile(), cycle: true, lastAgo: 30, len: 28 }; // сегодня 31-й день
  const today = '2026-12-13';
  assert.equal(cycleDay(p, today, today), 31);
  assert.equal(isLate(p, 31), true);
  assert.equal(isLate({ ...p, irregular: true }, 31), false);
  assert.equal(isLate({ ...p, coc: true }, 31), false);
  assert.equal(cycleHint(31, 28)[0], 'Задержка · 3 дн.');
  assert.equal(cycleHint(14, 28, false, false, true), null); // «Разный» цикл — без прогнозов
  assert.equal(cycleHint(2, 28, false, true, true)[0], 'Месячные');
  assert.equal(cyclePhase(31, 28)[0], 'Задержка');
  // сколько длятся месячные
  assert.equal(isPeriodDay({ ...p, perLen: 3 }, day([]), 4), false);
  assert.equal(isPeriodDay({ ...p, perLen: 7 }, day([]), 6), true);
  assert.equal(isPeriodDay(p, day([]), 5), true); // не знаю — 5 дней
  // отметка на 31-й день — новое начало цикла
  assert.equal(newCycleStartAgo(p, today, today, false), 0);
});

test('цикл: длина по отметкам начала', () => {
  const log = {
    '2026-09-08': day([], [], true), '2026-09-09': day([], [], true),
    '2026-10-06': day([], [], true),
    '2026-11-04': day([], [], true), '2026-11-05': day([], [], true)
  };
  assert.deepEqual(cycleStarts(log), ['2026-09-08', '2026-10-06', '2026-11-04']);
  assert.equal(learnedLength([...cycleStarts(log), '2026-12-04'], 28), 29); // 28, 29, 30 → 29
  assert.equal(learnedLength(['2026-12-04'], 31), 31);                     // промежутков нет — прежняя длина
  assert.equal(learnedLength(['2026-10-01', '2026-10-10', '2026-11-08'], 28), 29); // 9 дней — не цикл, пропускаем
  assert.equal(lenBucket(24), 'до 25');
  assert.equal(lenBucket(28), '26–30');
  assert.equal(lenBucket(33), '31+');
});

// ---------- «Что может помочь»: советы из записей ----------
import { SOURCES as TIP_SOURCES } from '../src/domain/sources.js';
const T = '2026-12-19';
const tg = (type, sym = [], time = '15:00', stress) => ({ id: 'x', time, type, sym, stress });
const tm = (name, time = '13:00') => ({ id: 'm', time, name, fiber: 5 });
const ids = (log, p, k = T) => suggestionsFor(log, k, p).map((x) => x.id);

test('советы: твёрдый стул — идеи про стул, со строкой о записях и источником', () => {
  const list = suggestionsFor({ [T]: dw([tg(2)]) }, T);
  assert.ok(list.length >= 2);
  for (const s of list) {
    assert.ok(['footstool', 'kiwi'].includes(s.id), s.id);
  }
  assert.match(list[0].text, /^Стул сегодня твёрдый/);
  assert.doesNotMatch(list[1].text, /^Стул сегодня/); // про записи говорим один раз
});

test('советы: жидкий стул — жидкость первой, без киви и подставки', () => {
  const list = ids({ [T]: dw([tg(7)], [tm('Суп')]), '2026-12-18': dw([tg(1)]), '2026-12-17': dw([tg(1)]) }, { goals: ['stool'] });
  assert.deepEqual(list, ['sip']);
});

test('советы: боль — первым делом про специалиста, без идей про стул', () => {
  const list = suggestionsFor({ [T]: dw([tg(1, ['Боль'])]) }, T, { goals: ['stool'] });
  assert.equal(list[0].id, 'pain');
  assert.match(list[0].text, /специалист/);
  assert.equal(list.length, 1);
});

test('советы: еда и вздутие — только если совпали не раз и вздутие было после еды', () => {
  const d = (time) => dw([tg(4, ['Вздутие'], time)], [tm('Пицца с грибами')]);
  assert.ok(ids({ [T]: d('15:00'), '2026-12-15': d('16:00') }).includes('food_bloat'));
  assert.ok(!ids({ [T]: d('15:00') }).includes('food_bloat'));
  assert.ok(!ids({ [T]: d('09:00'), '2026-12-15': d('09:00') }).includes('food_bloat'));
});

test('советы: сменяются по дням и не смотрят в будущее', () => {
  const firsts = new Set(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'].map((k) => ids({ [k]: dw([tg(2)]) }, {}, k)[0]));
  assert.ok(firsts.size >= 2);
  assert.deepEqual(ids({ '2026-12-20': dw([tg(2)]) }), []);
});

test('советы: тон, доказательность и источники', () => {
  const all = [];
  const meals = ['Пицца', 'Овсянка', 'Борщ'];
  for (let i = 10; i < 28; i++) for (const type of [0, 1, 4, 7]) for (const sym of [[], ['Вздутие'], ['Боль', 'Тяжесть']]) {
    const log = {};
    for (let j = 0; j < 5; j++) log['2026-12-' + (i - j < 10 ? '0' : '') + (i - j)] = dw([tg(type, sym, j % 2 ? '09:00' : '15:00', j * 2)], [tm(meals[j % 3], '08:00')], 600);
    all.push(...suggestionsFor(log, '2026-12-' + i, { goals: ['stool', 'bloat', 'food', 'weight'] }));
  }
  assert.ok(new Set(all.map((x) => x.id)).size >= 7);
  for (const s of all) {
    const t = s.title + ' ' + s.text;
    assert.ok(s.title.length <= 36, s.title);
    assert.ok(!/(^|[^а-яё])(надо|нужно|должн)/i.test(t), t);
    assert.ok(!/детокс|чистк|голода|пробиот|клизм|калори|похуд|здоровь|врач|диагноз|лечени|симптом/i.test(t), t);
    if (!/^(food_|stress_gut)/.test(s.id)) assert.ok(s.sources.length, s.id);
    for (const id of s.sources) assert.ok(TIP_SOURCES[id], id);
  }
});

test('советы: сегодня пусто — по последней неделе', () => {
  const list = suggestionsFor({ '2026-12-18': dw([tg(2)]), '2026-12-17': dw([tg(1)]) }, T);
  assert.ok(list.length >= 2);
  assert.match(list[0].text, /^На неделе/);
});

test('советы: нет записей — по целям; нет и целей — пусто', () => {
  assert.ok(ids({}, { goals: ['bloat'] }).length >= 2);
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({}, { goals: ['weight'] }), []);
});

import { cupsCount } from '../src/domain/catalog.js';

test('стаканы: после двух литров появляется следующий ряд, максимум 5 л', () => {
  assert.deepEqual([0, 1750, 2000, 3750, 4000, 5000, 6000].map(cupsCount), [8, 8, 16, 16, 20, 20, 24]);
});

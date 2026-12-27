// Личный совет: сверка с прошлыми записями, только проверенные карточки, фильтр текста ИИ
import test from 'node:test';
import assert from 'node:assert/strict';
import { EVIDENCE, evidenceById } from '../src/domain/evidence.js';
import { SOURCES } from '../src/domain/sources.js';
import { addDays } from '../src/domain/dates.js';
import { tipPlan, tipRows, observe, REPEAT_DAYS } from '../src/domain/personal-tip.js';
import { checkTip, phraseOk } from '../api/tip.js';

const T = '2026-12-27';
const g = (type, sym = [], extra = {}) => ({ id: 'g', time: '20:00', type, sym, ...extra });
const d = (o) => ({ gut: [], meals: [], period: false, water: 0, ...o });
const m = (note, fiber = 10) => ({ id: 'm', time: '20:00', name: 'Еда за день', note, fiber });
const Y = addDays(T, -1);

test('карточки: у каждой есть источник, уровень доказательности и спокойный текст', () => {
  for (const c of EVIDENCE) {
    assert.ok(['rct', 'guide'].includes(c.level), c.id);
    assert.ok(c.sources.length && c.sources.every((s) => SOURCES[s]), c.id);
    assert.ok(phraseOk(c.title, 42, c.fact, true) && phraseOk(c.text, 170, c.fact, true), c.id + ': ' + c.title + ' / ' + c.text);
  }
});

test('сверка: стул мягче, живот успокоился, жидкости больше', () => {
  const log = { [T]: d({ gut: [g(4, ['Всё хорошо'])], water: 2000 }), [Y]: d({ gut: [g(1, ['Вздутие'])], water: 1000 }), [addDays(T, -2)]: d({ water: 1000 }) };
  assert.deepEqual(observe(log, T).map((x) => x.id), ['softer', 'gas_gone', 'water_up']);
  assert.deepEqual(observe({ [T]: log[T] }, T), []); // сверять не с чем
});

test('прошлый совет: попробовали киви — говорим, что стало со стулом', () => {
  const log = { [Y]: d({ gut: [g(1)] }), [T]: d({ gut: [g(4)], meals: [m('Овсянка с киви')] }) };
  assert.equal(observe(log, T, [{ day: Y, id: 'kiwi' }])[0].id, 'follow_good');
  assert.equal(observe({ ...log, [T]: d({ gut: [g(1)], meals: [m('Киви')] }) }, T, [{ day: Y, id: 'kiwi' }])[0].id, 'follow_same');
  assert.equal(observe({ ...log, [T]: d({ gut: [g(4)], meals: [m('Суп')] }) }, T, [{ day: Y, id: 'kiwi' }])[0].id, 'softer');
});

test('30 дней подряд — советы не повторяются, пока есть новые', () => {
  const history = [], ids = [];
  for (let i = 0; i < 9; i++) {
    const k = addDays(T, i);
    const id = tipPlan({ [k]: d({ gut: [g(1)] }) }, k, {}, history).candidates[0];
    history.push({ day: k, id }); ids.push(id);
  }
  assert.equal(new Set(ids).size, 9);
  assert.ok(REPEAT_DAYS >= 30);
});

test('кому не предлагаем: беременность и кормление — без воды с магнием и льна; газы — без чернослива и ржаного', () => {
  const log = { [T]: d({ gut: [g(1)] }) };
  for (const p of [{ pregnant: true }, { feeding: true }]) for (let i = 0; i < 20; i++) {
    const k = addDays(T, i), c = tipPlan({ [k]: log[T] }, k, p, []).candidates;
    assert.ok(!c.includes('donat') && !c.includes('flax'));
  }
  const gas = tipPlan({ [T]: d({ gut: [g(1, ['Газы'])] }) }, T, {}, []).candidates;
  assert.ok(gas.length && !gas.some((id) => evidenceById(id).gasRisk));
});

test('боль, жидкий стул, красный цвет — без ИИ, про специалиста', () => {
  for (const e of [g(4, ['Боль']), g(7), g(4, [], { color: 'red' })]) {
    const plan = tipPlan({ [T]: d({ gut: [e] }) }, T, {}, []);
    assert.ok(plan.care && !plan.candidates.length);
    assert.match(tipRows(plan)[0].title + tipRows(plan)[0].text, /специалист/);
  }
});

test('ИИ: выдуманные числа, обещания и чужие карточки не проходят, оговорка остаётся всегда', () => {
  const cards = [evidenceById('donat'), evidenceById('chew')];
  const bad = checkTip({ card_id: 'donat', title: 'Вода с магнием', text: 'Помогает в 95 случаях из 100.', seen_title: '', seen_text: '' }, cards);
  assert.equal(bad.text, evidenceById('donat').text);
  assert.equal(checkTip({ card_id: 'enema', title: 'x', text: 'y' }, cards).card_id, 'donat');
  assert.equal(checkTip({ card_id: 'chew', title: 'Есть медленнее', text: 'Исследования доказали, что это работает.' }, cards).text, evidenceById('chew').text);
  const plan = { care: null, seen: [], candidates: ['donat'] };
  assert.match(tipRows(plan, { card_id: 'donat', title: 'Вода с магнием', text: 'Можно попробовать утром.' })[0].text, /почек и сердца/);
});

test('лён узнаём, цельнозерновой хлеб с ним не путаем', () => {
  const { match } = evidenceById('flax');
  assert.ok(match.test('Овсянка со льном') && match.test('молотый лён') && !match.test('цельнозерновой хлеб') && !match.test('зелень'));
});

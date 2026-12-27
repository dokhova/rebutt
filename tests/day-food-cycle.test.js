// Цикл без бесконечного счёта, еда за весь день одной записью
import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleDay } from '../src/domain/cycle.js';
import { isDayMeal } from '../src/domain/meal.js';
import { suggestionsFor } from '../src/domain/suggestions.js';
import { blankProfile } from '../src/domain/profile.js';

const T = '2026-12-27';

test('цикл: через две недели после обычного срока день не считаем — просим указать начало', () => {
  const p = { ...blankProfile(), cycle: true, len: 28 };
  assert.equal(cycleDay({ ...p, lastAgo: 41 }, T, T), 42);
  assert.equal(cycleDay({ ...p, lastAgo: 42 }, T, T), 0);
  assert.equal(cycleDay({ ...p, lastAgo: 83 }, T, T), 0); // было «84-й день»
  assert.equal(cycleDay({ ...p, lastAgo: 83, coc: true }, T, T), 0);
  assert.equal(cycleDay({ ...p, lastAgo: 50, irregular: true }, T, T), 51);
  assert.equal(cycleDay({ ...p, lastAgo: 60, irregular: true }, T, T), 0);
});

test('еда за день: узнаём по описанию', () => {
  assert.ok(isDayMeal({ note: 'Утром Овсянка с фруктами. В обед суп. Одна шоколадка' }));
  assert.ok(isDayMeal({ note: 'Овсянка\nПоке с лососем\nРыбная котлета' }));
  assert.ok(isDayMeal({ name: 'Еда за день' }));
  assert.ok(!isDayMeal({ name: 'Паста', note: 'На ужин паста' }));
  assert.ok(!isDayMeal({ name: 'Суп', note: null }));
});

test('еда за день: совпадения ищем по продуктам, а не по названию «Еда за день»', () => {
  const day = (sym) => ({ gut: [{ id: 'g', time: '09:00', type: 4, sym }], meals: [{ id: 'm', time: '20:00', name: 'Еда за день', note: 'Утром кофе\nВ обед пицца\nСалат', fiber: 9 }], water: 0 });
  const log = { [T]: day(['Вздутие']), '2026-12-26': day(['Вздутие']) };
  const titles = suggestionsFor(log, T, blankProfile()).map((t) => t.title);
  assert.ok(titles.includes('Пицца и вздутие'), titles.join(' | '));
  assert.ok(!titles.some((t) => t.startsWith('Еда за день')));
});

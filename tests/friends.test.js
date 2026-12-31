// Трекинг с друзьями: серия, новички, пропавшие, подписи (src/domain/friends.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../src/domain/dates.js';
import { friendsPollMs, dayCounts, streakOf, bestStreakOf, weekDays, groupStatus, streakTitle, firstName, namesList, inviteCodeFrom, memberToday } from '../src/domain/friends.js';

const T = '2026-12-06';
/** Участник, который отмечался в дни из списка (смещения от сегодня: 0 — сегодня, 1 — вчера…) */
const mem = (id, joinedAgo, markedAgo, extra = {}) => ({
  id, name: id, joinedDay: addDays(T, -joinedAgo),
  days: Object.fromEntries(markedAgo.map((i) => [addDays(T, -i), { m: true, c: 80 }])),
  ...extra
});
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('друзья: один человек — серии нет', () => {
  assert.equal(streakOf([mem('Я', 30, range(0, 10), { me: true })], T, addDays), 0);
});

test('друзья: оба отмечались 5 дней, сегодня ещё нет — серия 4 и не обрывается', () => {
  const ms = [mem('Я', 30, range(1, 5), { me: true }), mem('Маша', 30, range(1, 5))];
  assert.equal(streakOf(ms, T, addDays), 5);
  assert.equal(dayCounts(ms, T, addDays), false);
});

test('друзья: сегодня отметились все — день добавляется к серии', () => {
  const ms = [mem('Я', 30, range(0, 3), { me: true }), mem('Маша', 30, range(0, 3))];
  assert.equal(streakOf(ms, T, addDays), 4);
});

test('друзья: пропуск одного обрывает серию', () => {
  const ms = [mem('Я', 30, range(1, 6), { me: true }), mem('Маша', 30, [1, 2, 4, 5, 6])];
  assert.equal(streakOf(ms, T, addDays), 2);
  assert.equal(bestStreakOf(ms, T, addDays), 3);
});

test('друзья: новичок не обрывает серию в день прихода', () => {
  const ms = [mem('Я', 30, range(0, 5), { me: true }), mem('Маша', 30, range(0, 5)), mem('Олег', 0, [])];
  assert.equal(streakOf(ms, T, addDays), 6);
  assert.equal(groupStatus(ms, T, addDays).text, 'Олег с вами с сегодня');
});

test('друзья: пропавший 3 дня перестаёт держать серию', () => {
  // Лена не отмечается 4-й день: вчера она ещё в счёте и обрывала серию, сегодня — уже нет
  const ms = [mem('Я', 30, range(0, 8), { me: true }), mem('Маша', 30, range(0, 8)), mem('Лена', 30, range(4, 8))];
  assert.equal(dayCounts(ms, addDays(T, -1), addDays), false);
  assert.equal(dayCounts(ms, T, addDays), true);
  assert.equal(streakOf(ms, T, addDays), 1);
});

test('друзья: неделя — засчитанные дни и будущие', () => {
  const ms = [mem('Я', 30, range(0, 6), { me: true }), mem('Маша', 30, [0, 1, 3, 4, 5, 6])];
  const w = weekDays(ms, '2026-11-30', T, addDays); // пн 30.11 — вс 06.12
  assert.deepEqual(w.map((d) => d.on), [true, true, true, true, false, true, true]);
  const next = weekDays(ms, '2026-12-07', T, addDays);
  assert.ok(next.every((d) => d.future && !d.on));
});

test('друзья: подписи блока', () => {
  const me = mem('Я', 30, [0], { me: true });
  assert.equal(groupStatus([me, mem('Лена', 30, [1])], T, addDays).text, 'Лена ещё нет');
  assert.deepEqual(groupStatus([me, mem('Лена', 30, [1])], T, addDays).waiting, ['Лена']);
  assert.equal(groupStatus([me, mem('Маша', 30, [0])], T, addDays).text, 'Все отметились');
  assert.equal(groupStatus([mem('Я', 30, [1], { me: true }), mem('Маша', 30, [0])], T, addDays).text, 'Отметься, чтобы продолжить серию');
  assert.equal(groupStatus([mem('Я', 30, [1], { me: true }), mem('Лена', 30, [1]), mem('Олег', 30, [1])], T, addDays).text, 'Ты, Лена и Олег ещё нет');
});

test('друзья: имя, списки, склонение, код приглашения', () => {
  assert.equal(firstName('Алиса Дохова'), 'Алиса');
  assert.equal(firstName(''), 'Друг');
  assert.equal(namesList(['Лена', 'Олег', 'Ника']), 'Лена, Олег и Ника');
  assert.deepEqual([1, 2, 5, 11, 21, 22, 14].map(streakTitle), ['1 день подряд', '2 дня подряд', '5 дней подряд', '11 дней подряд', '21 день подряд', '22 дня подряд', '14 дней подряд']);
  assert.equal(inviteCodeFrom('f_7KQ2AB'), '7KQ2AB');
  assert.equal(inviteCodeFrom('promo1'), '');
  assert.equal(memberToday(mem('Маша', 30, [2]), T, addDays).comfort, 80);
});

test('друзья: ждём приглашённого — проверяем чаще, без группы и приглашения — не проверяем', () => {
  assert.equal(friendsPollMs({ waiting: true, inGroup: false }), 5000);
  assert.equal(friendsPollMs({ waiting: false, inGroup: true }), 30000);
  assert.equal(friendsPollMs({ waiting: false, inGroup: false }), null);
});

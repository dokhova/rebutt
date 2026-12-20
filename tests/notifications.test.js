import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignError, dueDay, localClock, missingLine, renderBody, screenFromStart, validTz } from '../src/domain/notifications.js';
import { drainQueue, handleCallback, keyboard, messageText, runRecurring } from '../api/_lib/notify.js';
import { isAdmin, issueToken, readToken } from '../api/_lib/admin-auth.js';
import adminHandler from '../api/admin.js';

// ---------- база в памяти: только те операции Supabase, которые нужны рассылкам ----------
const KEYS = { bot_users: ['tg_id'], campaigns: ['id'], campaign_prefs: ['campaign_id', 'tg_id'], campaign_messages: ['campaign_id', 'tg_id', 'day'], bot_settings: ['key'] };
const DEFAULTS = { campaign_prefs: { sent_count: 0, unanswered: 0, disabled_at: null, send_time: null }, bot_users: { blocked_at: null, user_id: null, tz: null } };
function fakeDb(tables) {
  let nextId = 1;
  const from = (name) => {
    const rows = (tables[name] = tables[name] || []);
    let op = 'select', patch, one = false, range = null;
    const filters = [];
    const same = (a, b) => !a.is_test && !b.is_test && KEYS[name].every((k) => a[k] === b[k]);
    const exec = () => {
      let hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === 'insert' || op === 'upsert') {
        hit = [];
        for (const p of [].concat(patch)) {
          const old = rows.find((r) => same(r, p));
          if (old && op === 'insert') return { data: null, error: { code: '23505', message: 'duplicate' } };
          const row = old || { id: nextId++, ...DEFAULTS[name] };
          Object.assign(row, p); if (!old) rows.push(row);
          hit.push(row);
        }
      } else if (op === 'update') hit.forEach((r) => Object.assign(r, patch));
      if (range) hit = hit.slice(range[0], range[1] + 1);
      hit = hit.map((r) => ({ ...r, ...(name === 'campaign_messages' ? { campaigns: (tables.campaigns || []).find((c) => c.id === r.campaign_id), bot_users: (tables.bot_users || []).find((u) => u.tg_id === r.tg_id) } : {}) }));
      return { data: one ? hit[0] || null : hit, error: null };
    };
    const q = {
      select: () => q, order: () => q,
      limit: (n) => { range = [0, n - 1]; return q; }, range: (a, b) => { range = [a, b]; return q; },
      insert: (p) => { op = 'insert'; patch = p; return q; }, upsert: (p) => { op = 'upsert'; patch = p; return q; }, update: (p) => { op = 'update'; patch = p; return q; },
      eq: (k, v) => { filters.push((r) => r[k] === v); return q; }, in: (k, v) => { filters.push((r) => v.includes(r[k])); return q; },
      gt: (k, v) => { filters.push((r) => r[k] > v); return q; },
      is: (k, v) => { filters.push((r) => (r[k] ?? null) === v); return q; }, not: (k, _op, v) => { filters.push((r) => (r[k] ?? null) !== v); return q; },
      single: () => { one = true; return q; }, maybeSingle: () => { one = true; return q; },
      then: (ok, no) => Promise.resolve().then(exec).then(ok, no)
    };
    return q;
  };
  return { from, tables };
}
async function withTelegram(reply, fn) {
  const calls = [], real = globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  globalThis.fetch = async (url, init) => {
    const call = { method: String(url).split('/').pop(), body: JSON.parse(init.body) };
    calls.push(call);
    return new Response(JSON.stringify(reply(call) || { ok: true, result: {} }));
  };
  try { await fn(calls); } finally { globalThis.fetch = real; delete process.env.TELEGRAM_BOT_TOKEN; }
}

const CID = '11111111-1111-4111-8111-111111111111';
const reminder = (extra) => ({
  id: CID, kind: 'recurring', title: 'Запишем сегодняшний день?', body: '{осталось}', send_time: '20:00', weekdays: [1, 2, 3, 4, 5, 6, 7],
  only_incomplete: true, audience: 'all', recipients: [], button_text: 'Записать', button_target: 'add', active: true, activated_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01', ...extra
});
const at = (hm) => new Date('2026-12-19T' + hm + ':00Z'); // Москва = UTC+3, суббота

test('вторая строка напоминания: только то, чего не хватает', () => {
  assert.equal(missingLine({ food: true }), 'Остались жидкость и стул.');
  assert.equal(missingLine({ food: true, water: true }), 'Остался стул.');
  assert.equal(missingLine({ food: true, stool: true }), 'Осталась жидкость.');
  assert.equal(missingLine({ water: true, stool: true }), 'Осталась еда.');
  assert.equal(missingLine({}), '');
  assert.equal(missingLine({ food: true, water: true, stool: true }), '');
  assert.equal(renderBody('{осталось}', {}), '');
  assert.equal(messageText('A < B', 'x & y'), '<b>A &lt; B</b>\nx &amp; y');
});

test('время считается по часовому поясу человека', () => {
  assert.deepEqual(localClock('Asia/Tokyo', at('16:30')), { day: '2026-12-20', minutes: 90, weekday: 7 });
  assert.equal(validTz('Mars/Base'), null);
  const c = reminder();
  assert.equal(dueDay(c, null, { tz: null }, at('16:59')), null);
  assert.equal(dueDay(c, null, { tz: null }, at('17:00')), '2026-12-19');
  assert.equal(dueDay(c, null, { tz: 'Asia/Tbilisi' }, at('16:00')), '2026-12-19');
  assert.equal(dueDay(c, null, {}, at('19:00')), null, 'опоздали больше чем на 2 часа');
  assert.equal(dueDay(c, { send_time: '21:00' }, {}, at('17:00')), null);
  assert.equal(dueDay(reminder({ weekdays: [1] }), null, {}, at('17:00')), null);
});

test('не отправляем: отключил, заблокировал, 7 без ответа, включили после назначенного часа', () => {
  const c = reminder(), now = at('17:05');
  assert.equal(dueDay(c, { disabled_at: 'x' }, {}, now), null);
  assert.equal(dueDay(c, null, { blocked_at: 'x' }, now), null);
  assert.equal(dueDay(c, { unanswered: 7, last_sent_at: '2026-12-18T17:00:00Z' }, { last_seen_at: '2026-12-10T10:00:00Z' }, now), null);
  assert.ok(dueDay(c, { unanswered: 7, last_sent_at: '2026-12-18T17:00:00Z' }, { last_seen_at: '2026-12-19T10:00:00Z' }, now), 'вернулся — снова пишем');
  assert.equal(dueDay(reminder({ activated_at: '2026-12-19T17:03:00Z' }), null, {}, now), null);
  assert.equal(dueDay(reminder({ active: false }), null, {}, now), null);
});

test('постоянная: первое сообщение с настройкой, следующее — короче; в один день не дважды; записанный день пропускаем', async () => {
  const users = ['a', 'b', 'c', 'd'].map((u, i) => ({ tg_id: i + 1, user_id: u, blocked_at: null, tz: null, last_seen_at: null }));
  const db = fakeDb({
    bot_users: users, campaigns: [reminder()],
    profiles: ['a', 'b', 'c'].map((id) => ({ id, onboarded_at: 'x' })), // d не прошёл онбординг
    meals: [{ user_id: 'a', day: '2026-12-19' }, { user_id: 'b', day: '2026-12-19' }],
    water_days: [{ user_id: 'b', day: '2026-12-19', ml: 500 }, { user_id: 'a', day: '2026-12-19', ml: 0 }],
    gut_entries: [{ user_id: 'b', day: '2026-12-19', stool: 'none' }, { user_id: 'a', day: '2026-12-19', stool: null }]
  });
  await withTelegram((c) => (c.body.chat_id === 3 ? { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } : null), async (calls) => {
    assert.deepEqual(await runRecurring(db, Infinity, at('17:00')), { sent: 1, failed: 1 });
    const a = calls.find((c) => c.body.chat_id === 1).body;
    assert.equal(a.text, '<b>Запишем сегодняшний день?</b>\nОстались жидкость и стул.');
    assert.deepEqual(a.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Записать', 'Изменить время', 'Отключить']);
    assert.ok(!calls.some((c) => c.body.chat_id === 2 || c.body.chat_id === 4));
    assert.ok(db.tables.bot_users[2].blocked_at, 'заблокировавшему больше не пишем');

    const before = calls.length;
    await runRecurring(db, Infinity, at('17:05'));
    assert.equal(calls.length, before, 'второй запуск в тот же день ничего не шлёт');

    await runRecurring(db, Infinity, new Date('2026-12-20T17:00:00Z'));
    const next = calls.filter((c) => c.body.chat_id === 1).pop().body;
    assert.deepEqual(next.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Записать', 'Настроить']);
    assert.equal(db.tables.campaign_prefs.find((p) => p.tg_id === 1).unanswered, 2);
  });
});

test('разовая: каждому один раз, даже если запустить отправку дважды одновременно', async () => {
  const once = { id: CID, kind: 'once', title: 'Новое', body: 'Текст', only_incomplete: false, button_text: 'Открыть rebutt', button_target: 'today' };
  const db = fakeDb({ campaigns: [once], bot_users: [], campaign_messages: Array.from({ length: 45 }, (_, i) => ({ id: i + 1, campaign_id: CID, tg_id: i + 1, day: '2026-12-19', status: 'queued' })) });
  await withTelegram(() => null, async (calls) => {
    await Promise.all([drainQueue(db, Infinity), drainQueue(db, Infinity)]);
    assert.equal(calls.length, 45);
    assert.equal(new Set(calls.map((c) => c.body.chat_id)).size, 45);
    assert.ok(db.tables.campaign_messages.every((m) => m.status === 'sent'));
    assert.deepEqual(calls[0].body.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Открыть rebutt']);
  });
});

test('проба постоянной: уходит себе с кнопками и данными за сегодня и не отменяет настоящую в тот же день', async () => {
  const db = fakeDb({
    campaigns: [reminder()], bot_users: [{ tg_id: 1, user_id: 'a', blocked_at: null }], profiles: [{ id: 'a', onboarded_at: 'x' }],
    meals: [{ user_id: 'a', day: '2026-12-19' }],
    campaign_messages: [{ id: 900, campaign_id: CID, tg_id: 1, day: '2026-12-19', status: 'queued', is_test: true }]
  });
  await withTelegram(() => null, async (calls) => {
    assert.deepEqual(await drainQueue(db, Infinity), { sent: 1, failed: 0 });
    assert.match(calls[0].body.text, /Остались жидкость и стул/);
    assert.equal(calls[0].body.reply_markup.inline_keyboard.flat().length, 3);
    assert.deepEqual(await runRecurring(db, Infinity, at('17:00')), { sent: 1, failed: 0 });
  });
});

test('кнопки: выбор времени, отключить, включить снова', async () => {
  const db = fakeDb({ campaigns: [reminder()], bot_users: [{ tg_id: 1, user_id: 'a' }] });
  const press = (data) => handleCallback(db, { id: 'q', data, from: { id: 1 }, message: { message_id: 5, chat: { id: 1 } } });
  for (const row of keyboard(reminder(), 'times').inline_keyboard) for (const b of row) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
  await withTelegram(() => null, async (calls) => {
    const texts = () => calls.filter((c) => c.method === 'editMessageReplyMarkup').pop().body.reply_markup.inline_keyboard.flat().map((b) => b.text);
    await press('time|' + CID);
    assert.ok(texts().includes('✓ 20:00'));
    await press('at|' + CID + '|21:00');
    assert.equal(db.tables.campaign_prefs[0].send_time, '21:00');
    assert.equal(calls.filter((c) => c.method === 'answerCallbackQuery').pop().body.text, 'Готово, напомним в 21:00');
    await press('off|' + CID);
    assert.ok(db.tables.campaign_prefs[0].disabled_at);
    assert.deepEqual(texts(), ['Записать', 'Включить снова']);
    await press('on|' + CID);
    assert.equal(db.tables.campaign_prefs[0].disabled_at, null);
    assert.equal(db.tables.campaign_prefs[0].send_time, '21:00');
    assert.equal(db.tables.bot_users[0].user_id, 'a');
    await press('at|' + CID + '|99:99');
    assert.equal(db.tables.campaign_prefs[0].send_time, '21:00');
  });
});

test('вход в админку: подпись, срок, вид токена и список администраторов', async () => {
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  try {
    const now = Date.now(), link = issueToken('link', 7, now);
    assert.equal(readToken('link', link, now), 7);
    assert.equal(readToken('link', link, now + 11 * 60000), null);
    assert.equal(readToken('session', link, now), null);
    assert.equal(readToken('link', link.slice(0, -2) + 'xx', now), null);
    const db = fakeDb({});
    assert.equal(await isAdmin(db, { id: 9, username: 'someone' }), false);
    assert.equal(await isAdmin(db, { id: 7, username: 'The_Dokhova' }), true);
    assert.equal(await isAdmin(db, { id: 9, username: 'the_dokhova' }), false, 'дальше важен только id');
    assert.equal(await isAdmin(db, { id: 7 }), true);
  } finally { delete process.env.TELEGRAM_BOT_TOKEN; }
});

test('/api/admin без сессии: 401', async () => {
  Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'test-token', SUPABASE_URL: 'http://db.test', SUPABASE_SECRET_KEY: 'k' });
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  try {
    for (const action of ['state', 'accounts', 'send']) {
      await adminHandler({ method: 'POST', headers: { authorization: 'Bearer fake.token' }, body: { action } }, res);
      assert.equal(res.code, 401);
    }
  } finally { for (const k of ['TELEGRAM_BOT_TOKEN', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[k]; }
});

test('проверка полей рассылки', () => {
  assert.equal(campaignError(reminder()), '');
  assert.ok(campaignError({ kind: 'once', title: ' ' }));
  assert.ok(campaignError({ kind: 'once', title: 'A', body: '{осталось}', button_target: 'none' }));
  assert.ok(campaignError(reminder({ weekdays: [] })));
  assert.ok(campaignError(reminder({ send_time: '25:00' })));
});

test('кнопка: экран приложения, своя ссылка, без кнопки', () => {
  const c = (extra) => ({ id: CID, kind: 'once', title: 'A', button_text: 'Смотреть', button_target: 'insights', ...extra });
  const url = keyboard(c(), 'plain').inline_keyboard[0][0].url;
  assert.equal(url, 'https://t.me/Rebutt_bot?startapp=news_insights&mode=fullscreen');
  assert.equal(screenFromStart(new URL(url).searchParams.get('startapp')), 'insights');
  for (const p of ['', 'menu', 'f_ABC123', 'news_url', 'news_none']) assert.equal(screenFromStart(p), '');
  assert.equal(keyboard(c({ button_target: 'url', button_url: 'https://t.me/x' }), 'plain').inline_keyboard[0][0].url, 'https://t.me/x');
  assert.deepEqual(keyboard(c({ button_target: 'none' }), 'plain').inline_keyboard, []);
  assert.equal(keyboard(reminder({ button_target: 'none' }), 'full').inline_keyboard.length, 1);
  assert.equal(campaignError(c()), '');
  assert.equal(campaignError(c({ button_target: 'none', button_text: '' })), '');
  for (const bad of [{ button_text: ' ' }, { button_target: 'x' }, { button_target: 'url', button_url: 'javascript:alert(1)' }, { button_target: 'url', button_url: 'http://a.b' }]) assert.ok(campaignError(c(bad)));
});

test('постоянная выбранным: уходит только им', async () => {
  const run = async (extra) => {
    const db = fakeDb({ bot_users: [1, 2, 3].map((i) => ({ tg_id: i, user_id: 'u' + i, blocked_at: null })), profiles: [1, 2, 3].map((i) => ({ id: 'u' + i, onboarded_at: 'x' })), campaigns: [reminder(extra)] });
    let ids;
    await withTelegram(() => null, async (calls) => { await runRecurring(db, Infinity, at('17:00')); ids = calls.map((c) => c.body.chat_id); });
    return ids;
  };
  assert.deepEqual(await run({ audience: 'selected', recipients: [2] }), [2]);
  assert.deepEqual(await run({ audience: 'selected', recipients: [] }), []);
  assert.deepEqual(await run({ audience: 'all' }), [1, 2, 3]);
  assert.ok(campaignError(reminder({ audience: 'selected', recipients: [] })));
});

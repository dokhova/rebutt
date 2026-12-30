// Приветствие после прямой ссылки (api/_lib/welcome.js): один раз, при сбое — повтор в следующий раз
import test from 'node:test';
import assert from 'node:assert/strict';
import { welcomeOnce } from '../api/_lib/welcome.js';

function fakeDb(row) {
  return { from: () => ({ update(patch) {
    const run = (onlyNew) => {
      if (onlyNew && row.welcomed_at) return { data: [], error: null };
      Object.assign(row, patch);
      return { data: [{ tg_id: 7 }], error: null };
    };
    return { eq: () => ({ is: () => ({ select: async () => run(true) }), then: (ok) => ok(run(false)) }) };
  } }) };
}
const req = { headers: { host: 'rebutt.app' } };

async function withTelegram(ok, fn) {
  const calls = [], realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split('/').pop();
    calls.push({ method, body: init && typeof init.body === 'string' ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ ok: ok && method !== 'sendAnimation' }), { status: ok && !method.endsWith('.mp4') ? 200 : 403 });
  };
  try { await fn(calls); } finally { globalThis.fetch = realFetch; }
}

test('приветствие уходит один раз и снимает отметку «писать нельзя»', () => withTelegram(true, async (calls) => {
  const row = { welcomed_at: null, blocked_at: 'x' };
  assert.equal(await welcomeOnce(fakeDb(row), 't', req, 7), true);
  assert.ok(row.welcomed_at);
  assert.equal(row.blocked_at, null);
  const photo = calls.find((c) => c.method === 'sendPhoto');
  assert.match(photo.body.reply_markup.inline_keyboard[0][0].url, /startapp=bot_welcome&/);
  const n = calls.length;
  assert.equal(await welcomeOnce(fakeDb(row), 't', req, 7), false);
  assert.equal(calls.length, n);
}));

test('не дошло — отметка снимается, попробуем снова', () => withTelegram(false, async () => {
  const row = { welcomed_at: null, blocked_at: 'x' };
  assert.equal(await welcomeOnce(fakeDb(row), 't', req, 7), false);
  assert.equal(row.welcomed_at, null);
  assert.equal(row.blocked_at, 'x');
}));

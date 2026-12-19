import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/bot.js';
import crypto from 'node:crypto';

test('/start: кнопка меню в этом чате ведёт по ссылке с полным экраном, приветствие уходит даже при её ошибке', async () => {
  const token = 'test-token', calls = [], realFetch = globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN = token;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split('/').pop();
    calls.push({ method, body: init && typeof init.body === 'string' ? JSON.parse(init.body) : null });
    if (method === 'sendPhoto') return new Response('{"ok":true}');
    if (method === 'setChatMenuButton') return new Response('{"ok":false,"description":"нет"}');
    return new Response('{"ok":false}', { status: 404 });
  };
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json() { return this; }, end() { return this; } };
  try {
    await handler({
      method: 'POST',
      headers: { host: 'rebutt.app', 'x-telegram-bot-api-secret-token': crypto.createHmac('sha256', token).update('rebutt-webhook').digest('hex').slice(0, 48) },
      body: { message: { text: '/start', chat: { id: 7 } } }
    }, res);
  } finally { globalThis.fetch = realFetch; delete process.env.TELEGRAM_BOT_TOKEN; }
  const menu = calls.find((c) => c.method === 'setChatMenuButton');
  assert.equal(menu.body.chat_id, 7);
  assert.match(menu.body.menu_button.web_app.url, /^https:\/\/t\.me\/Rebutt_bot\?startapp=menu&mode=fullscreen$/);
  assert.ok(calls.some((c) => c.method === 'sendPhoto'));
  assert.equal(res.code, 200);
});

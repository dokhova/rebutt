import test from 'node:test';
import assert from 'node:assert/strict';
import { initTelegram, isTelegram, telegramAnalyticsProps, openTelegramLink, syncBackButton, setTelegramColors } from '../src/services/telegram.js';

test('Telegram integration keeps browser behavior and restricts user properties', () => {
  const calls = [];
  const original = globalThis.Telegram;
  const originalLocation = globalThis.location;
  try {
    globalThis.Telegram = { WebApp: { platform: 'unknown', initData: '' } };
    assert.equal(isTelegram(), false);
    initTelegram();
    openTelegramLink('/legal/terms.html', { preventDefault: () => calls.push('prevent') });
    assert.deepEqual(calls, []);
    assert.deepEqual(telegramAnalyticsProps(), { platform: 'web' });

    const app = {
      platform: 'android', initData: 'signed-data',
      initDataUnsafe: { user: { id: 123, username: 'private', language_code: 'ru', is_premium: true } },
      isVersionAtLeast: () => true,
      BackButton: Object.fromEntries(['onClick', 'offClick', 'show', 'hide'].map((key) => [key, (...args) => calls.push([key, ...args])]))
    };
    for (const key of ['ready', 'expand', 'disableVerticalSwipes', 'setHeaderColor', 'setBackgroundColor', 'openLink', 'openTelegramLink']) {
      app[key] = (...args) => calls.push([key, ...args]);
    }
    globalThis.Telegram.WebApp = app;
    globalThis.location = { href: 'https://rebutt.example/' };
    initTelegram();
    assert.deepEqual(calls.splice(0), [['ready'], ['expand'], ['disableVerticalSwipes']]);
    // цвета шапки и фона ставит тема (services/theme.js → setTelegramColors)
    setTelegramColors('#F2F1EC', '#ECEBE5');
    assert.deepEqual(calls.splice(0), [['setHeaderColor', '#F2F1EC'], ['setBackgroundColor', '#ECEBE5']]);
    assert.deepEqual(telegramAnalyticsProps(), { platform: 'telegram', tg_language: 'ru', tg_is_premium: true });
    const event = { preventDefault: () => calls.push('prevent') };
    openTelegramLink('/legal/terms.html', event);
    openTelegramLink('https://t.me/support', event, true);
    assert.deepEqual(calls.splice(0), [['openLink', 'https://rebutt.example/legal/terms.html'], 'prevent', ['openTelegramLink', 'https://t.me/support'], 'prevent']);
    const back = () => {};
    syncBackButton(true, back);
    syncBackButton(false, back);
    assert.deepEqual(calls.splice(0), [['onClick', back], ['show'], ['offClick', back], ['hide']]);
    app.isVersionAtLeast = () => false;
    initTelegram();
    assert.deepEqual(calls, [['ready'], ['expand']]);
  } finally {
    if (original === undefined) delete globalThis.Telegram;
    else globalThis.Telegram = original;
    if (originalLocation === undefined) delete globalThis.location;
    else globalThis.location = originalLocation;
  }
});

test('iOS: повторяем запрос полного экрана, пока Telegram его не примет', async () => {
  const original = globalThis.Telegram;
  const handlers = {};
  const calls = [];
  let requests = 0;
  const app = {
    platform: 'ios', initData: 'signed-data', isExpanded: false, isFullscreen: false,
    isVersionAtLeast: () => true,
    ready() {}, disableVerticalSwipes() {},
    expand() { calls.push('expand'); },
    requestFullscreen() {
      calls.push('fullscreen');
      // первый запрос iOS «пропускает», второй принимает
      if (++requests === 2) {
        app.isExpanded = true; app.isFullscreen = true;
        handlers.fullscreenChanged?.();
      }
    },
    onEvent(name, fn) { handlers[name] = fn; },
    offEvent(name) { delete handlers[name]; }
  };
  try {
    globalThis.Telegram = { WebApp: app };
    initTelegram();
    assert.deepEqual(calls.splice(0), ['expand', 'expand', 'fullscreen']);
    handlers.viewportChanged({ isStateStable: true });
    assert.deepEqual(calls.splice(0), ['expand', 'fullscreen']);
    assert.equal(handlers.viewportChanged, undefined, 'после успеха подписки сняты');
    await new Promise((r) => setTimeout(r, 2700));
    assert.deepEqual(calls, [], 'отложенные повторы отменены');
  } finally {
    if (original === undefined) delete globalThis.Telegram;
    else globalThis.Telegram = original;
  }
});

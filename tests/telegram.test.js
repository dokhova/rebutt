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

test('iOS: полный экран — запрос при запуске и два повтора, без реакции на клавиатуру и касания', async () => {
  const original = globalThis.Telegram;
  const handlers = {};
  let requests = 0;
  const app = {
    platform: 'ios', version: '9.1', initData: 'signed-data', isExpanded: true, isFullscreen: false,
    isVersionAtLeast: () => true,
    ready() {}, disableVerticalSwipes() {}, expand() {},
    requestFullscreen() { requests++; },
    onEvent(name, fn) { handlers[name] = fn; }
  };
  try {
    globalThis.Telegram = { WebApp: app };
    let result = null;
    initTelegram((r) => { result = r; });
    assert.equal(requests, 1, 'сразу при запуске');
    assert.equal(handlers.viewportChanged, undefined, 'клавиатура меняет окно — на это не подписываемся');
    await new Promise((r) => setTimeout(r, 1400));
    assert.equal(requests, 3, 'и два повтора в первые секунды');
    handlers.fullscreenFailed({ error: 'UNSUPPORTED' });
    await new Promise((r) => setTimeout(r, 2800));
    assert.equal(requests, 3, 'дальше не повторяем');
    handlers.activated();
    assert.equal(requests, 3, 'возврат в приложение позже 4 с — тоже без запроса');
    assert.deepEqual(result, { platform: 'ios', version: '9.1', fullscreen: false, expanded: true, error: 'UNSUPPORTED', answered: true, host: '' });
  } finally {
    if (original === undefined) delete globalThis.Telegram;
    else globalThis.Telegram = original;
  }
});

test('полный экран без отступов от Telegram: включается запас сверху, пришли отступы — снимается', () => {
  const original = globalThis.Telegram, realDoc = globalThis.document;
  const handlers = {}, dataset = {};
  const app = {
    platform: 'android', version: '9.6', initData: 'signed-data', isFullscreen: true, contentSafeAreaInset: { top: 0 },
    isVersionAtLeast: (v) => v !== '8.0', ready() {}, expand() {}, disableVerticalSwipes() {},
    onEvent(name, fn) { handlers[name] = fn; }
  };
  try {
    globalThis.document = { documentElement: { dataset } };
    globalThis.Telegram = { WebApp: app };
    initTelegram();
    assert.equal(dataset.tgFull, 'blind');
    app.contentSafeAreaInset = { top: 46 };
    handlers.contentSafeAreaChanged();
    assert.equal(dataset.tgFull, undefined);
    app.isFullscreen = false; app.contentSafeAreaInset = { top: 0 };
    handlers.fullscreenChanged();
    assert.equal(dataset.tgFull, undefined);
  } finally {
    if (realDoc === undefined) delete globalThis.document; else globalThis.document = realDoc;
    if (original === undefined) delete globalThis.Telegram; else globalThis.Telegram = original;
  }
});

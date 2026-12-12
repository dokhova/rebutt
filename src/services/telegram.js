// Telegram SDK существует и в браузере: одного window.Telegram недостаточно.
export function getTelegram() {
  const app = globalThis.Telegram?.WebApp;
  return app && (app.initData || (app.platform && app.platform !== 'unknown')) ? app : null;
}

export function isTelegram() { return !!getTelegram(); }

export function initTelegram() {
  const app = getTelegram();
  if (!app) return;
  app.ready();
  // платформа — для поправок в CSS (на Android другой отступ меню снизу)
  if (app.platform && typeof document !== 'undefined') document.documentElement.dataset.platform = app.platform;
  app.expand();
  if (app.isVersionAtLeast('7.7')) app.disableVerticalSwipes();
  // На телефоне — на весь экран (Bot API 8.0). Кнопки Telegram «Закрыть» и «⋯» остаются поверх сверху,
  // отступ под них — --safe-top (tokens.css, переменные --tg-*-safe-area-inset-* ставит сам Telegram).
  // На компьютере полный экран неудобен — там обычное окно.
  if (app.isVersionAtLeast('8.0') && typeof app.requestFullscreen === 'function' && /^(ios|android)/.test(app.platform || '')) {
    ensureFullscreen(app);
  }
  // цвета шапки и фона Telegram ставит services/theme.js (applyTheme) — под выбранную тему
}

const FULLSCREEN_RETRY_MS = [300, 1000, 2500];
const FULLSCREEN_MAX_TRIES = 6;

/**
 * На iOS запрос полного экрана сразу при загрузке Telegram иногда пропускает (окно ещё выезжает шторкой) —
 * тогда приложение остаётся в компактном виде. Повторяем: через паузы, когда Telegram меняет окно
 * (viewportChanged), при возврате в приложение (activated) и на первом касании. Как только экран полный
 * или клиент ответил UNSUPPORTED — перестаём.
 */
function ensureFullscreen(app) {
  let tries = 0;
  let stopped = false;
  const timers = [];
  const isFull = () => !!app.isFullscreen;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    timers.forEach(clearTimeout);
    if (typeof document !== 'undefined') document.removeEventListener('pointerdown', attempt, true);
    if (typeof app.offEvent === 'function') {
      app.offEvent('viewportChanged', onViewport);
      app.offEvent('activated', attempt);
      app.offEvent('fullscreenChanged', onChanged);
      app.offEvent('fullscreenFailed', onFailed);
    }
  };
  function attempt() {
    if (stopped) return;
    if (isFull() || tries >= FULLSCREEN_MAX_TRIES) { stop(); return; }
    tries++;
    try {
      if (!app.isExpanded) app.expand();
      app.requestFullscreen();
    } catch (_) { stop(); }
  }
  function onViewport(e) { if (!e || e.isStateStable !== false) attempt(); }
  function onChanged() { if (isFull()) stop(); }
  function onFailed(e) {
    // уже полный — ок; не поддерживается — дальше не пробуем; иначе ждём следующего повтора
    if (e && (e.error === 'ALREADY_FULLSCREEN' || e.error === 'UNSUPPORTED')) stop();
  }

  if (typeof app.onEvent === 'function') {
    app.onEvent('viewportChanged', onViewport);
    app.onEvent('activated', attempt);
    app.onEvent('fullscreenChanged', onChanged);
    app.onEvent('fullscreenFailed', onFailed);
  }
  if (typeof document !== 'undefined') document.addEventListener('pointerdown', attempt, true);
  attempt();
  FULLSCREEN_RETRY_MS.forEach((ms) => timers.push(setTimeout(attempt, ms)));
}

/** Шапка Telegram — цвет верха фона (--bg-top), фон под приложением — низ (--bg): под меню и при перетягивании */
export function setTelegramColors(header, background) {
  const app = getTelegram();
  if (!app || !app.isVersionAtLeast('6.1')) return;
  try {
    app.setHeaderColor(app.isVersionAtLeast('6.9') ? header : 'bg_color');
    app.setBackgroundColor(background);
    if (app.isVersionAtLeast('7.10') && typeof app.setBottomBarColor === 'function') app.setBottomBarColor(background);
  } catch (_) { /* старый клиент — остаются цвета Telegram */ }
}

/** Лёгкий «щелчок» при выборе (шаг ползунка). Вне Telegram и на старых клиентах — ничего. */
export function hapticSelection() {
  const app = getTelegram();
  if (app && app.isVersionAtLeast('6.1') && app.HapticFeedback) app.HapticFeedback.selectionChanged();
}

/** В браузере сохраняем стандартное поведение ссылки, включая модификаторы клика. */
export function openTelegramLink(url, event, support = false) {
  const app = getTelegram();
  if (!app || !app.isVersionAtLeast('6.1')) return;
  const absoluteUrl = new URL(url, location.href).href;
  if (support) app.openTelegramLink(absoluteUrl);
  else app.openLink(absoluteUrl);
  event?.preventDefault();
}

let backHandler = null;

export function syncBackButton(visible, onBack) {
  const app = getTelegram();
  if (!app || !app.isVersionAtLeast('6.1')) return;
  if (backHandler) app.BackButton.offClick(backHandler);
  backHandler = visible ? onBack : null;
  if (backHandler) {
    app.BackButton.onClick(backHandler);
    app.BackButton.show();
  } else app.BackButton.hide();
}

/** Только разрешённые свойства: Telegram id, имя и username не передаём. */
export function telegramAnalyticsProps() {
  const app = getTelegram();
  const user = app?.initDataUnsafe?.user;
  return {
    platform: app ? 'telegram' : 'web',
    ...(user ? { tg_language: user.language_code || '', tg_is_premium: !!user.is_premium } : {})
  };
}

/** Подписанные данные запуска — отправляем на сервер для входа и запросов к ИИ */
export function telegramInitData() {
  const app = getTelegram();
  return (app && app.initData) || '';
}

/** Метка из ссылки t.me/<бот>?startapp=<метка> (откуда пришёл), иначе '' */
export function telegramStartParam() {
  const app = getTelegram();
  return (app && app.initDataUnsafe && app.initDataUnsafe.start_param) || '';
}

/**
 * Просим разрешение боту писать пользователю (Bot API 6.9) — вместо /start, когда приложение
 * открыли прямой ссылкой. Telegram сам показывает окно; если разрешение уже есть — сразу true без окна.
 * Результат: true / false, null — вне Telegram или старый клиент.
 */
export function requestBotWriteAccess() {
  return new Promise((resolve) => {
    const app = getTelegram();
    if (!app || !app.isVersionAtLeast('6.9') || typeof app.requestWriteAccess !== 'function') { resolve(null); return; }
    try { app.requestWriteAccess((allowed) => resolve(!!allowed)); } catch (_) { resolve(null); }
  });
}

/** Пользователь Telegram: { id, first_name, photo_url, … } или null */
export function telegramUser() {
  const app = getTelegram();
  return (app && app.initDataUnsafe && app.initDataUnsafe.user) || null;
}

// ---------- «На главный экран» (Bot API 8.0) ----------

/** 'ios' | 'android' — только на телефоне ярлык имеет смысл; иначе '' */
export function homeScreenPlatform() {
  const p = (getTelegram() || {}).platform || '';
  return p === 'ios' ? 'ios' : p.startsWith('android') ? 'android' : '';
}

/** Android: в Telegram по платформе мини-аппа, в браузере — по user agent. Камеру из мини-аппа на Android не вызвать — только выбор файла. */
export function isAndroid() {
  const p = (getTelegram() || {}).platform || '';
  if (p) return p.startsWith('android');
  return typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');
}

export function canAddToHomeScreen() {
  const app = getTelegram();
  return !!(app && homeScreenPlatform() && app.isVersionAtLeast('8.0') &&
    typeof app.addToHomeScreen === 'function' && typeof app.checkHomeScreenStatus === 'function');
}

/** 'added' | 'missed' | 'unknown' | 'unsupported'. Не ждём ответа дольше 3 с. */
export function checkHomeScreenStatus() {
  return new Promise((resolve) => {
    if (!canAddToHomeScreen()) { resolve('unsupported'); return; }
    let done = false;
    const finish = (status) => { if (!done) { done = true; clearTimeout(timer); resolve(status || 'unknown'); } };
    const timer = setTimeout(() => finish('unknown'), 3000);
    try { getTelegram().checkHomeScreenStatus(finish); } catch (_) { finish('unsupported'); }
  });
}

/** Android добавляет ярлык сразу, iOS показывает подтверждение Telegram. false — не поддерживается. */
export function addToHomeScreen() {
  if (!canAddToHomeScreen()) return false;
  getTelegram().addToHomeScreen();
  return true;
}

/** Пункт «Настройки» в меню «⋯» Telegram (Bot API 7.0). Вне Telegram — ничего. */
export function showSettingsButton(onClick) {
  const app = getTelegram();
  if (!app || !app.isVersionAtLeast('7.0') || !app.SettingsButton) return;
  try { app.SettingsButton.onClick(onClick); app.SettingsButton.show(); } catch (_) { /* старый клиент */ }
}

/** Telegram сообщает, что ярлык добавлен */
export function onHomeScreenAdded(callback) {
  const app = getTelegram();
  if (app && typeof app.onEvent === 'function') app.onEvent('homeScreenAdded', callback);
}

// Telegram SDK существует и в браузере: одного window.Telegram недостаточно.
export function getTelegram() {
  const app = globalThis.Telegram?.WebApp;
  return app && (app.initData || (app.platform && app.platform !== 'unknown')) ? app : null;
}

export function isTelegram() { return !!getTelegram(); }

/** onViewResult — что вышло с полным экраном (через 4 с после запуска): { platform, version, fullscreen, expanded, error, answered, host } */
export function initTelegram(onViewResult) {
  const app = getTelegram();
  if (!app) return;
  app.ready();
  // платформа — для поправок в CSS (на Android другой отступ меню снизу)
  if (app.platform && typeof document !== 'undefined') document.documentElement.dataset.platform = app.platform;
  watchInsets(app);
  app.expand();
  if (app.isVersionAtLeast('7.7')) app.disableVerticalSwipes();
  // На телефоне — на весь экран (Bot API 8.0). Кнопки Telegram «Закрыть» и «⋯» остаются поверх сверху,
  // отступ под них — --safe-top (tokens.css, переменные --tg-*-safe-area-inset-* ставит сам Telegram).
  // На компьютере полный экран неудобен — там обычное окно.
  if (app.isVersionAtLeast('8.0') && typeof app.requestFullscreen === 'function' && /^(ios|android)/.test(app.platform || '')) {
    ensureFullscreen(app, (r) => onViewResult && onViewResult({ platform: app.platform, version: app.version, ...r }));
  }
  // цвета шапки и фона Telegram ставит services/theme.js (applyTheme) — под выбранную тему
}

/**
 * По ссылке с mode=fullscreen Telegram сразу открывает на весь экран, а отступы под свои кнопки присылает отдельно — и иногда не присылает
 * (новые версии не общаются со страницей, если её адрес не совпал с адресом мини-аппа в BotFather: rebutt.app → www.rebutt.app).
 * Тогда шапка уезжает под кнопки Telegram. data-tg-full="blind" включает запас в tokens.css; пришли отступы — снимаем.
 */
function watchInsets(app) {
  if (typeof document === 'undefined') return;
  const sync = () => {
    const blind = !!app.isFullscreen && !(app.contentSafeAreaInset && app.contentSafeAreaInset.top > 0);
    if (blind) document.documentElement.dataset.tgFull = 'blind';
    else delete document.documentElement.dataset.tgFull;
  };
  if (typeof app.onEvent === 'function') ['fullscreenChanged', 'safeAreaChanged', 'contentSafeAreaChanged'].forEach((e) => app.onEvent(e, sync));
  sync();
}

const FULLSCREEN_RETRY_MS = [400, 1200];
const FULLSCREEN_WINDOW_MS = 4000;

/**
 * Полный экран: просим при запуске и ещё дважды в первые секунды (на iOS первый запрос Telegram иногда пропускает,
 * пока окно выезжает). Только в первые 4 секунды и при возврате в приложение — НЕ на касаниях и НЕ на viewportChanged:
 * клавиатура тоже меняет окно, и повторный запрос на каждом вводе дёргал экран (моргание и прыжки полей).
 * onResult({ fullscreen, expanded, error }) — один раз через 4 с: что получилось (для аналитики).
 */
function ensureFullscreen(app, onResult) {
  let error = '', answered = false; // answered — Telegram вообще отвечает странице
  const startedAt = Date.now();
  const attempt = () => {
    if (app.isFullscreen) return;
    try { app.expand(); app.requestFullscreen(); } catch (e) { error = String(e && e.message || e); }
  };
  if (typeof app.onEvent === 'function') {
    app.onEvent('fullscreenChanged', () => { answered = true; });
    app.onEvent('fullscreenFailed', (e) => { answered = true; error = (e && e.error) || 'failed'; });
    app.onEvent('activated', () => { if (Date.now() - startedAt < FULLSCREEN_WINDOW_MS) attempt(); });
  }
  attempt();
  FULLSCREEN_RETRY_MS.forEach((ms) => setTimeout(attempt, ms));
  // ещё одна попытка — на первом касании (iOS может ждать действия пользователя); один раз, чтобы не дёргать экран
  if (typeof document !== 'undefined') document.addEventListener('pointerdown', attempt, { once: true, capture: true });
  if (onResult) setTimeout(() => onResult({ fullscreen: !!app.isFullscreen, expanded: !!app.isExpanded, error, answered, host: globalThis.location ? globalThis.location.host : '' }), FULLSCREEN_WINDOW_MS);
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

/** Мягкий толчок, когда запись сохранилась */
export function hapticSaved() {
  const app = getTelegram();
  if (app && app.isVersionAtLeast('6.1') && app.HapticFeedback) app.HapticFeedback.impactOccurred('soft');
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

/** Мини-апп снова на экране: вернулись из чата или развернули (Bot API 8.0) */
export function onTelegramActivated(callback) {
  const app = getTelegram();
  if (app && typeof app.onEvent === 'function') app.onEvent('activated', callback);
}

// Корневой компонент: состояние приложения и все действия пользователя.
// Что показывать на экране, считают view-функции из src/views (по одной на экран).
// Каждое действие само отправляет своё событие аналитики (словарь — docs/ANALYTICS.md).

import { Component } from '../core/runtime.js';
import { installSheetDrag, animateSheetClose } from '../core/sheet-drag.js';
import { celebrate, canCelebrate } from '../core/celebrate.js';
import { newId } from '../core/id.js';
import { APP_NAME, SUPPORT_URL, LEGAL_DOCS, LEGAL_VERSION, IS_DEMO, BOT_USERNAME } from '../config.js';
import { keyOf, addDays, diffDays, nowHM, dayMonth } from '../domain/dates.js';
import { AGE_MIN, AGE_MAX, CYCLE_LEN_MIN, CYCLE_LEN_MAX, EXAMPLE_MEALS, SYMPTOM_OK, STRESS_STEPS } from '../domain/catalog.js';
import { gutScore, emptyDay, hasData, weekComfort } from '../domain/score.js';
import { daysFromLog, inviteCodeFrom, firstName, namesList, STREAK_HORIZON, friendsPollMs } from '../domain/friends.js';
import { blankProfile, profileTraits, onboardingFlow, parseBodyInput, validHeight, validWeight } from '../domain/profile.js';
import { buildAiContext, foodContext, aiContextHash } from '../domain/ai-context.js';
import { normalizeMeal } from '../domain/meal.js';
import { splitSentences } from '../domain/text.js';
import { DEMO_TODAY, demoLog, demoProfile, demoFriends, DEMO_ANSWERS, DEMO_ANSWER_DEFAULT } from '../domain/demo.js';
import * as store from '../services/store.js';
import { track, flush, identifyUser, setPersonProps, setScreen, resetAnalytics } from '../services/analytics.js';
import { analyzeFood, askAI, getInsights, getTip, generateMealImage } from '../services/ai.js';
import * as friendsApi from '../services/friends.js';
import { compressImage, photoForStorage } from '../services/image.js';
import { putPhoto, deletePhoto, getPhotos, withPhotos, mealIds } from '../services/photos.js';
import { readDraft, writeDraft, readDraftPhoto, writeDraftPhoto } from '../services/draft.js';
import { draftForStorage, restoreDraft, draftSections, isDraftEmpty } from '../domain/draft.js';
import { exportCSV, openDoctorReport } from '../services/export.js';
import { isTelegram, openTelegramLink, syncBackButton, telegramUser, hapticSelection, hapticSaved, homeScreenPlatform, canAddToHomeScreen, checkHomeScreenStatus, addToHomeScreen, onHomeScreenAdded, onTelegramActivated, telegramStartParam, requestBotWriteAccess, showSettingsButton } from '../services/telegram.js';
import { tipPlan, tipRows } from '../domain/personal-tip.js';
import { readTip, writeTip, tipKey } from '../services/tip.js';
import { homePromptSnoozed } from '../domain/home-prompt.js';
import { newCycleStartAgo, cycleStarts, learnedLength, CYCLE_LEN_BUCKETS } from '../domain/cycle.js';
import { clearStripScroll } from '../views/cycle-form.js';
import { loadLegalHtml, legalIdByHref } from '../services/legal.js';
import { applyTheme, readTheme, saveTheme } from '../services/theme.js';
import { screenFromStart } from '../domain/notifications.js';
import { supabase, signOut, touchTelegram } from '../services/supabase.js';
import { VIEWS, shellView } from '../views/index.js';

const LS_INSIGHTS = 'gt_insights';
/** Версия формата совета ИИ: при смене промпта старый кэш за день пересчитывается */
const INSIGHTS_V = 4; // 3 — два персональных совета tips для главной; 4 — короткие советы без цифр
const LS_HOME_PROMPT = 'gt_home_prompt';
/** Код приглашения, по которому уже входили: повторный запуск по той же ссылке не возвращает в группу, из которой вышли */
const LS_FRIEND_JOIN = 'gt_friend_join';
const LS_BOT_ASKED = 'gt_bot_asked';
const BOT_ASK_EVERY_MS = 3 * 864e5; // отказались — снова спрашиваем не раньше, чем через 3 дня
const LS_FRIENDS = 'gt_friends'; // последнее состояние «с друзьями» — блок на главной показывается сразу, без ожидания сервера
const readFriendsCache = () => { try { const v = JSON.parse(localStorage.getItem(LS_FRIENDS) || 'null'); return v && Array.isArray(v.members) ? v : null; } catch (_) { return null; } };
/** Как часто обновлять друзей с сервера, пока приложение открыто */
const FRIENDS_REFRESH_MS = 5000;
const FRIENDS_TICK_MS = 1000;
const FRIENDS_WAIT_MS = 10 * 60000; // столько после «Позвать» проверяем чаще: друг может войти в любой момент
const TOAST_MS = 3500;
/** Подряд идущие правки записи — один пересчёт совета */
const TIP_DELAY_MS = 500;
const EXAMPLE_SCAN_MS = 1600;
const PROFILE_SAVE_DELAY_MS = 700;
const DRUM_ROW_PX = 40;
/** Сколько ждём ответа сервера, прежде чем показать онбординг человеку без профиля на устройстве.
 *  Дольше не держим «Загружаем…»: если сервер ответит позже и профиль там есть — переключим на главную
 *  (пока человек не отметил согласие на первом экране). */
const BOOT_TIMEOUT_MS = 1500;
const SENTENCE_DELAY_MS = 900;
const WATER_MAX_ML = 20000;
const WATER_CUP_ML = 250;
/** Уровни стресса на экране «Запись» → значение шкалы 0–10 */

/** Имена экранов в аналитике */
const SCREEN_EVENT_NAME = { today: 'today', add: 'add_entry', insights: 'insights', profile: 'profile' };

const blankForm = () => ({
  section: 'stool',   // раздел экрана «+»: 'stool' | 'food' | 'water'
  water: 0,           // сколько жидкости добавить к дню, мл
  stool: '',          // '' | 'had' | 'none'
  type: 4,            // тип по Бристольской шкале
  sym: [],            // симптомы
  color: '',          // цвет стула (id из STOOL_COLORS), только если стул был
  stress: null,       // стресс 0–10; null — не отмечали
  period: '',         // '' | 'yes' | 'no'
  food: 'pick',       // 'pick' — фото и/или описание, 'scan' — ИИ разбирает, 'done' — результат
  photo: '',          // фото блюда: blob-ссылка (своё фото) или data URL (картинка ИИ, восстановленный черновик); при сохранении уменьшается и уходит в IndexedDB + Storage
  art: '',            // '' | 'loading' — ИИ рисует картинку к блюду, описанному словами
  note: '',           // комментарий к блюду: что на тарелке, порция
  result: null,       // разбор блюда (src/domain/meal.js)
  source: '',         // 'photo' | 'text'
  fixOpen: false,     // открыто поле «Уточнить»
  fix: '',            // текст уточнения
  fixing: false       // идёт пересчёт
});

/** Понятный текст ошибки ИИ вместо технического («Failed to fetch», «Сервер ответил 502» и т.п.) */
function friendlyAiError(e, what = 'разобрать блюдо') {
  const msg = String((e && e.message) || e || '');
  if (/Не похоже на еду|Добавьте фото|Слишком много запросов|Фото слишком большое|Нужно фото|не ответил за/.test(msg)) return msg;
  if (/Нет авторизации|Сессия недействительна|401/.test(msg)) return 'Не получилось ' + what + ': перезапустите приложение из Telegram-бота';
  if (/fetch|network|Load failed|NetworkError/i.test(msg)) return 'Не получилось ' + what + ': нет связи с сервером. Проверьте интернет и попробуйте ещё раз';
  return 'Не получилось ' + what + '. Попробуйте ещё раз через минуту';
}

/** Текущее значение поля из DOM: onChange срабатывает только при потере фокуса, а нажать «Сохранить» можно раньше */
function liveValue(id, fallback) {
  const el = typeof document !== 'undefined' && document.getElementById(id);
  return el ? el.value : fallback;
}

const isTextField = (el) => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type === 'text'));

function readHomePrompt() {
  try { return JSON.parse(localStorage.getItem(LS_HOME_PROMPT) || 'null'); } catch (_) { return null; }
}

function writeHomePrompt(state) {
  try { localStorage.setItem(LS_HOME_PROMPT, JSON.stringify({ state, at: Date.now() })); } catch (_) { /* приватный режим */ }
}

/** В демо (?demo#a2hs) показываем модалку под платформу браузера */
const demoHomePlatform = () => (/android/i.test(navigator.userAgent) ? 'android' : 'ios');

function readInsightsCache() {
  try { return JSON.parse(localStorage.getItem(LS_INSIGHTS) || 'null'); } catch (_) { return null; }
}

export default class App extends Component {
  constructor(props) {
    super(props);
    let screen = 'onboarding', profile = blankProfile(), log = {};

    if (IS_DEMO) {
      // /?demo#today и т.п. открывает нужный экран с тестовым профилем, /?demo — онбординг
      log = demoLog();
      const raw = location.hash.slice(1);
      const hash = raw === 'home' || raw === 'a2hs' ? 'today' : raw;
      const target = hash === 'solo' ? 'today' : hash;
      if (['today', 'add', 'insights', 'profile'].includes(target)) { screen = target === 'add' ? 'today' : target; profile = demoProfile(); }
    } else {
      const local = store.loadLocal();
      if (local && local.profile) {
        profile = { ...blankProfile(), ...local.profile };
        log = local.log || {};
        if (profile.onboardedAt) screen = 'today';
      }
    }

    // Черновик «+» с прошлого запуска: человек начал заполнять, вышел и вернулся (фото подгрузится в componentDidMount)
    const draft = profile.onboardedAt ? restoreDraft(readDraft(), blankForm()) : null;

    // В Telegram подставляем имя из аккаунта; аватар берём оттуда же (не сохраняем)
    const tg = telegramUser();
    if (tg && !profile.name && tg.first_name) profile = { ...profile, name: tg.first_name };

    this.state = {
      screen,
      // Пока проверяем, есть ли профиль на сервере, — показываем загрузку, а не онбординг
      booting: !IS_DEMO && !!supabase && !profile.onboardedAt,
      onbStep: 'consent', consent: false,
      onbPeriodPicked: false, // в онбординге выбрали день начала месячных
      onbPerLenPicked: false, // в онбординге ответили «сколько длятся»
      onbCycleLenPicked: false, // в онбординге выбрали длину цикла
      cycleCal: false,        // в профиле раскрыт календарь «Когда начались месячные»
      cyclePage: false,       // профиль: открыт экран «Твой цикл»
      cycleEdit: false,       // запись: раскрыта лента дней под карандашом
      docsOpen: false,        // в профиле раскрыт список документов
      goalsOpen: false,       // в профиле раскрыты цели
      legal: null,        // открытый документ: { id, title, html, error }
      assistant: false,   // открыта панель ИИ-помощника
      // модалка «На главный экран»: null | 'ios' | 'android' (как рисовать иконки)
      homePrompt: IS_DEMO && location.hash === '#a2hs' ? demoHomePlatform() : null,
      info: null,         // открытая карточка «?» — откуда норма или совет: id из domain/sources.js → infoCards
      // «+» поверх экрана: null | 'all' — экран «Запись» со всеми блоками (кнопка «+» в меню)
      // | 'stool' | 'food' | 'water' — модалка по центру с одним действием («+» в плитке на главной)
      addSheet: IS_DEMO && location.hash === '#add' ? 'all' : null,
      sheetFull: false,   // шторка ИИ раскрыта на весь экран; открывается до середины (core/sheet-drag.js)
      chat: [],           // диалог: [{ role: 'user' | 'ai', text, shown?, image? }]; shown — сколько текста уже показано
      chatLoading: false,
      chatImage: '',      // фото, приложенное к следующему вопросу (blob-ссылка)
      theme: readTheme(), // 'light' | 'dark' — тема оформления, хранится на устройстве (services/theme.js)
      entryEdit: null,    // правка записи о стуле: { day, id, draft }
      mealEdit: null,     // открытое сохранённое блюдо: { day, id, fix, fixing }
      waterEdit: null,    // правка жидкости за день: { day, ml }
      keyboard: false,    // в фокусе текстовое поле — прячем нижнее меню
      avatarUrl: (tg && tg.photo_url) || '',
      profile, log,
      selected: this.today(),
      form: draft || blankForm(),
      askText: '',
      insights: readInsightsCache(), insightsLoading: false,
      // личный совет: tip — { key, day, rows }, tipHistory — что уже показывали: [{ day, id }]
      ...(IS_DEMO ? { tip: null, tipHistory: [] } : readTip()), tipLoading: false,
      toast: '',
      exampleN: 0,
      // трекинг с друзьями (views/friends.js): null — ещё не загружали; { group: null | { code }, me, members }
      friends: IS_DEMO ? (location.hash === '#solo' ? { group: null, me: 'me', members: [] } : demoFriends(DEMO_TODAY, addDays)) : readFriendsCache(),
      friendsModal: null,   // null | { kind: 'info' } | { kind: 'invite', code } | { kind: 'member', id }
      friendsConfirm: false, // в карточке друга нажали «Убрать» / «Выйти» один раз — ждём подтверждения
      friendsWeek: 0,       // неделя в блоке друзей в Инсайтах: 0 — текущая, -1 — прошлая…
      insWeek: 0            // неделя графика в Инсайтах: 0 — последние 7 дней, -1 — 7 дней до них…
    };
    this.onboardingStartedAt = Date.now();
    this.draftRestored = !!draft;
    this.draftPhotoPending = false;  // фото черновика с прошлого запуска ещё читается из IndexedDB
    this.draftPhoto = '';            // фото, которое уже лежит в IndexedDB как фото черновика
    this.draftPhotoQueue = Promise.resolve(); // запись фото черновика — строго по очереди, чтобы старое не перезаписало новое
    this.mealSaves = {};  // id блюда → промис записи в Supabase (путь к фото дописываем после неё)
    this.artJob = null;   // картинка ИИ в работе: { id, day, mealId } — day/mealId появляются, если блюдо уже сохранили
    this.handleBack = () => this.back();

    // ref-колбэки для шаблона
    this.setScrollEl = (el) => { this.scrollEl = el; };
    this.setAgeDrum = (el) => {
      if (el && el !== this.ageDrum) el.scrollTop = (this.state.profile.age - AGE_MIN) * DRUM_ROW_PX;
      this.ageDrum = el;
    };
  }

  // ================= жизненный цикл =================

  async componentDidMount() {
    // Клавиатура на телефоне: пока печатают, нижнее меню не должно перекрывать поле ввода
    document.addEventListener('focusin', (e) => { if (isTextField(e.target)) this.setState({ keyboard: true }); });
    document.addEventListener('focusout', (e) => {
      if (isTextField(e.target)) setTimeout(() => { if (!isTextField(document.activeElement)) this.setState({ keyboard: false }); }, 50);
    });

    onHomeScreenAdded(() => this.homeScreenAdded());
    // «Настройки» в меню «⋯» Telegram — ведут в профиль (там и ярлык на экран «Домой»)
    showSettingsButton(() => { if (this.state.profile.onboardedAt) { track('settings_button_clicked'); this.navigate('profile'); } });
    installSheetDrag({
      onSnap: (kind, full) => this.snapSheet(kind, full),
      onClose: () => this.setState({ assistant: false })
    });
    this.watchFriends();
    if (!this.state.booting) this.onScreenShown();
    const bootTimer = setTimeout(() => this.finishBoot({}), BOOT_TIMEOUT_MS);
    this.hydratePhotos();
    this.restoreDraftPhoto();
    await identifyUser();
    track('app_opened', { is_returning: !!this.state.profile.onboardedAt, local_days: Object.keys(this.state.log).length, start_param: telegramStartParam() });
    if (this.draftRestored) {
      const sec = draftSections(this.state.form);
      track('add_draft_restored', { has_stool: sec.stool, has_food: sec.food, has_water: sec.water, food_state: this.state.form.food });
    }
    if (IS_DEMO) return;

    // приглашение от друга не ждёт загрузки записей
    if (this.state.profile.onboardedAt) this.maybeJoinFromLink();
    const remote = await store.loadRemote(this.today());
    clearTimeout(bootTimer);
    if (!remote) { this.finishBoot({}); return; }
    const s = this.state;
    const patch = { log: store.mergeLogs(s.log, remote.log) };
    if (remote.profile && remote.profile.onboardedAt) {
      // Профиль уже есть на сервере — онбординг не нужен (если человек ещё не начал его заполнять)
      patch.profile = { ...s.profile, ...remote.profile };
      if (s.screen === 'onboarding' && s.onbStep === 'consent' && !s.consent) patch.screen = 'today';
    } else if (s.profile.onboardedAt) {
      store.saveProfile(s.profile, this.today()); // профиль был только на устройстве — догружаем на сервер
    }
    this.finishBoot(patch);
    this.hydratePhotos();
    const p = patch.profile || s.profile;
    if (p.onboardedAt) setPersonProps(profileTraits(p));
    this.maybeJoinFromLink();
    if (!p.onboardedAt || !this.askBotAccessAgain()) touchTelegram();
    if (p.onboardedAt) this.openFromBot();
  }

  /** Кнопка под рассылкой бота (startapp=news_insights) — сразу открываем нужный экран, если человек ещё никуда не ушёл */
  openFromBot() {
    const target = screenFromStart(telegramStartParam()), s = this.state;
    if (!target || s.screen !== 'today' || s.addSheet || s.assistant) return;
    if (target === 'assistant') this.openAssistant('bot');
    else this.navigate(target, 'bot');
  }

  /** Фото блюд с устройства (IndexedDB) — в записи; на сервере они тоже есть, но так быстрее и работает без сети */
  async hydratePhotos() {
    if (IS_DEMO) return;
    const map = await getPhotos(mealIds(this.state.log));
    const log = withPhotos(this.state.log, map);
    if (log !== this.state.log) this.setState({ log });
  }

  /** Снимает экран загрузки и применяет данные с сервера */
  finishBoot(patch) {
    const wasBooting = this.state.booting;
    if (!wasBooting && !Object.keys(patch).length) return;
    this.setState({ ...patch, booting: false });
    if (wasBooting && (patch.screen || this.state.screen) === 'onboarding') track('onboarding_started');
  }

  componentDidUpdate(prev) {
    const s = this.state;
    const overlay = (x) => (x.mealEdit ? 'meal' : x.entryEdit ? 'entry' : x.waterEdit ? 'water' : '');
    if (prev.screen !== s.screen || prev.onbStep !== s.onbStep || prev.booting !== s.booting || !!prev.legal !== !!s.legal) {
      if (this.scrollEl) this.scrollEl.scrollTop = 0;
      this.onScreenShown();
    } else if (overlay(prev) !== overlay(s)) {
      // запись, блюдо и жидкость правятся в модалке поверх экрана — экран под ней не прокручиваем
      if (overlay(s)) this.onScreenShown();
      else { syncBackButton(this.canGoBack(), this.handleBack); setScreen(SCREEN_EVENT_NAME[s.screen]); }
    } else if (prev.assistant !== s.assistant || prev.addSheet !== s.addSheet || prev.info !== s.info || prev.homePrompt !== s.homePrompt || !!prev.friendsModal !== !!s.friendsModal) {
      // панель ИИ и шторка «+» открываются поверх — экран под ними не прокручиваем
      syncBackButton(this.canGoBack(), this.handleBack);
      if (s.assistant) setScreen('assistant');
      else if (s.addSheet && !prev.addSheet) setScreen('add_entry');
    }
    if ((prev.log !== s.log || prev.profile !== s.profile) && s.profile.onboardedAt) store.saveLocal(s.profile, s.log);
    if (prev.form !== s.form) this.saveDraft(prev.form);
    // каждая новая или исправленная запись — новая сверка
    if ((prev.log !== s.log || prev.profile !== s.profile || prev.booting !== s.booting) && s.profile.onboardedAt) this.scheduleTip();
  }

  // ---------- черновик «+» на устройстве: переживает закрытие шторки и перезапуск приложения ----------

  /** Поля — в localStorage при каждом изменении формы, фото — в IndexedDB, только когда оно поменялось */
  saveDraft(prevForm) {
    if (IS_DEMO) return;
    const f = this.state.form, data = draftForStorage(f);
    if (this.draftPhotoPending) {
      // фото с прошлого запуска ещё читается из IndexedDB — не теряем отметку о нём
      if (data) data.hasPhoto = true;
      else return;
    }
    writeDraft(data);
    if (prevForm.photo !== f.photo && f.photo !== this.draftPhoto) {
      const src = f.photo;
      this.draftPhotoQueue = this.draftPhotoQueue.then(async () => {
        if (this.state.form.photo !== src) return; // пока ждали очереди, фото уже сменили — запишет следующий шаг
        this.draftPhoto = await writeDraftPhoto(src);
      });
    }
  }

  /** Фото черновика с прошлого запуска (blob-ссылки после перезапуска не работают — храним сам JPEG) */
  async restoreDraftPhoto() {
    if (IS_DEMO) return;
    const saved = readDraft();
    if (!this.draftRestored || !saved || !saved.hasPhoto) {
      // черновика нет — убираем осиротевшее фото, если осталось
      this.draftPhotoQueue = this.draftPhotoQueue.then(() => (this.state.form.photo ? null : writeDraftPhoto('')));
      return;
    }
    this.draftPhotoPending = true;
    const photo = await readDraftPhoto();
    const stillWanted = this.draftPhotoPending;
    this.draftPhotoPending = false;
    // пока читали, человек мог убрать блюдо, очистить черновик или выбрать другое фото
    if (!photo || !stillWanted || this.state.form.photo) return;
    this.draftPhoto = photo;
    this.setForm({ photo });
  }

  onScreenShown() {
    const s = this.state;
    if (s.booting) return;
    syncBackButton(this.canGoBack(), this.handleBack);
    if (s.legal) { setScreen('legal_' + s.legal.id); return; }
    if (s.assistant) { setScreen('assistant'); return; }
    if (s.mealEdit) { setScreen('meal'); return; }
    if (s.entryEdit) { setScreen('entry'); return; }
    if (s.waterEdit) { setScreen('water_edit'); return; }
    if (s.screen === 'onboarding') {
      setScreen('onboarding_' + s.onbStep);
      track('onboarding_step_viewed', { step: s.onbStep, step_index: this.onboardingFlow().indexOf(s.onbStep) + 1 });
      return;
    }
    setScreen(SCREEN_EVENT_NAME[s.screen]);
    track('screen_viewed', { screen_name: SCREEN_EVENT_NAME[s.screen] });
    if (s.screen === 'today' || s.screen === 'insights') { this.refreshInsights(); this.scheduleTip(); this.loadFriends(); }
    if (s.screen === 'today') this.maybeShowHomePrompt();
  }

  view() {
    const s = this.state;
    // Поверх экранов: загрузка → документ. Блюдо, запись о стуле и жидкость — модалки поверх экрана.
    // ИИ-помощник — выезжающая панель поверх всего.
    const screen = s.booting ? 'booting' : s.legal ? 'legal' : s.screen;
    const edit = s.booting || s.legal ? null : s.mealEdit ? 'meal' : s.entryEdit ? 'entry' : s.waterEdit ? 'water' : null;
    return {
      ...shellView(this, screen, edit),
      ...(VIEWS[screen] ? VIEWS[screen](this) : {}),
      ...(edit ? VIEWS[edit](this) : {}),
      ...(s.addSheet ? VIEWS.add(this) : {}),
      ...(s.assistant ? VIEWS.assistant(this) : {})
    };
  }

  // ================= данные =================

  today() { return IS_DEMO ? DEMO_TODAY : keyOf(new Date()); }

  /** День, в который пишет «+»: выбранный в календаре на главной (можно дописать забытый день), по умолчанию — сегодня */
  entryDay() {
    const k = this.state.selected, todayK = this.today();
    return k && k <= todayK ? k : todayK;
  }

  /** Запись дня (всегда с полями gut / meals / period) */
  day(k) { return { ...emptyDay(), ...(this.state.log[k] || {}) }; }

  /** Запись дня с учётом заполненной формы «+». Возвращает { day, gut, meal } — добавленные записи. */
  draftDay(base) {
    const f = this.state.form, time = IS_DEMO ? '14:46' : nowHM();
    const day = {
      gut: [...base.gut], meals: [...base.meals],
      period: f.period ? f.period === 'yes' : base.period,
      water: Math.max(0, (base.water || 0) + (f.water || 0))
    };
    let gut = null, meal = null;
    if (f.stool || f.sym.length || f.stress != null) {
      gut = this.gutFromDraft(f, { id: newId(), time });
      day.gut.push(gut);
    }
    if (f.food === 'done' && f.result) {
      meal = { id: newId(), time, ...f.result, note: f.note.trim(), photo: f.photo, source: f.source };
      day.meals.push(meal);
    }
    return { day, gut, meal };
  }

  onboardingFlow() { return onboardingFlow(this.state.profile); }

  // ================= общее =================

  /** Тост сверху. action — что сделать по нажатию на тост (например, открыть «Твой цикл») */
  showToast(message, action = null) {
    clearTimeout(this.toastTimer);
    this.toastAction = action;
    this.setState({ toast: message });
    this.toastTimer = setTimeout(() => this.setState({ toast: '' }), TOAST_MS);
  }

  tapToast() {
    const action = this.toastAction;
    clearTimeout(this.toastTimer);
    this.toastAction = null;
    this.setState({ toast: '' });
    if (action) action();
  }

  navigate(screen, source = 'tab') {
    if (screen === 'add') { this.openAddSheet(source); return; } // «+» — шторка поверх, не отдельный экран
    if (this.state.screen === screen) return;
    track('nav_clicked', { to: SCREEN_EVENT_NAME[screen], from: SCREEN_EVENT_NAME[this.state.screen], source });
    this.setState({ screen, cyclePage: false });
  }

  /** Профиль → «Твой цикл» (из записи — по нажатию на тост) */
  openCyclePage(source = 'profile') {
    if (this.state.addSheet) this.closeAddSheet();
    this.setState({ screen: 'profile', cyclePage: true, cycleEdit: false });
    track('cycle_page_opened', { source });
  }

  closeCyclePage() { this.setState({ cyclePage: false }); }

  /** Стрелки «‹ Сегодня ›»: на день назад или вперёд в пределах [начало использования, сегодня] */
  shiftDay(delta) {
    const k = addDays(this.state.selected, delta), since = (this.state.profile.since || '').slice(0, 10);
    if (k > this.today() || (since && k < since)) return;
    this.setState({ selected: k });
    track('day_selected', { days_ago: Math.round((new Date(this.today()) - new Date(k)) / 864e5), direction: delta > 0 ? 'next' : 'prev' });
  }

  /** Календарь в шапке «Сегодня»: любой день в пределах [начало использования или 90 дней назад, сегодня] */
  pickDay(k) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k || '') || k > this.today() || k === this.state.selected) return;
    this.setState({ selected: k });
    track('day_selected', { days_ago: Math.round((new Date(this.today()) - new Date(k)) / 864e5), direction: 'calendar', has_data: hasData(this.state.log[k]) });
  }

  selectDay(k, daysAgo, withData) {
    if (k === this.state.selected) return;
    this.setState({ selected: k });
    track('day_selected', { days_ago: daysAgo, has_data: withData });
  }

  /** Есть ли куда вернуться: документ, профиль, не первый шаг онбординга */
  canGoBack() {
    const s = this.state;
    if (s.friendsModal || s.homePrompt || s.info || s.legal || s.mealEdit || s.entryEdit || s.waterEdit || s.assistant || s.addSheet || s.screen === 'profile') return true;
    return s.screen === 'onboarding' && this.onboardingFlow().indexOf(s.onbStep) > 0;
  }

  /** «Назад» — и кнопка в интерфейсе, и нативная кнопка Telegram */
  back() {
    const s = this.state;
    if (s.friendsModal) this.closeFriendsModal();
    else if (s.homePrompt) this.dismissHomePrompt('back');
    else if (s.info) this.closeInfo();
    else if (s.addSheet) this.closeAddSheet();
    else if (s.assistant) this.closeAssistant();
    else if (s.legal) this.closeLegalDoc();
    else if (s.mealEdit) this.closeMeal();
    else if (s.entryEdit) this.closeEntry();
    else if (s.waterEdit) this.closeWater();
    else if (s.screen === 'profile' && s.cyclePage) this.closeCyclePage();
    else if (s.screen === 'profile') this.navigate('today', 'back');
    else if (s.screen === 'onboarding') this.onboardingBack();
  }

  /** Документ открывается внутри приложения поверх текущего экрана */
  async openLegalDoc(doc, source, event) {
    if (event) event.preventDefault();
    track('legal_doc_opened', { doc, source });
    this.setState({ legal: { id: doc, title: LEGAL_DOCS[doc].title, html: '', error: '' } });
    try {
      const html = await loadLegalHtml(doc);
      if (this.state.legal && this.state.legal.id === doc) this.setState({ legal: { ...this.state.legal, html } });
    } catch (e) {
      if (this.state.legal) this.setState({ legal: { ...this.state.legal, error: 'Не получилось загрузить документ' } });
    }
  }

  closeLegalDoc() { this.setState({ legal: null }); }

  /** Клик по ссылке внутри документа: другие документы — в приложении, остальное — наружу */
  onLegalLinkClick(event) {
    const a = event.target.closest && event.target.closest('a[href]');
    if (!a) return;
    const id = legalIdByHref(a.getAttribute('href'));
    if (id) { this.openLegalDoc(id, 'legal_link', event); return; }
    if (isTelegram()) openTelegramLink(a.href, event, a.href.startsWith('https://t.me/'));
    else { event.preventDefault(); window.open(a.href, '_blank', 'noopener'); }
  }
  openSupport(event) {
    track('support_clicked', { source: 'profile' });
    openTelegramLink(SUPPORT_URL, event, true);
  }

  // ================= онбординг =================

  onboardingBack() {
    const flow = this.onboardingFlow(), i = flow.indexOf(this.state.onbStep);
    if (i <= 0) return;
    track('onboarding_back', { step: this.state.onbStep });
    this.setState({ onbStep: flow[i - 1] });
  }

  toggleConsent() {
    const checked = !this.state.consent;
    this.setState({ consent: checked });
    track('consent_checkbox_toggled', { checked });
  }

  /** «Дальше». На шаге цикла: cycleAnswer — «Да, учитывать» (true) или «Не сейчас» (false). */
  onboardingNext(cycleAnswer) {
    const s = this.state, p = s.profile, step = s.onbStep;
    const flow = this.onboardingFlow(), i = flow.indexOf(step);

    if (step === 'consent') {
      if (!s.consent) { this.showToast('Отметьте согласие, чтобы продолжить'); track('consent_blocked'); return; }
      track('consent_accepted', { version: LEGAL_VERSION, documents: Object.keys(LEGAL_DOCS) });
      if (!IS_DEMO) store.saveConsents(Object.keys(LEGAL_DOCS), LEGAL_VERSION);
    }
    if (step === 'about' && (!p.name.trim() || !p.sex)) {
      this.showToast('Напишите имя и выберите пол');
      track('onboarding_validation_error', { step, missing: [!p.name.trim() && 'name', !p.sex && 'sex'].filter(Boolean) });
      return;
    }

    const props = { step };
    if (step === 'about') Object.assign(props, { sex: p.sex, age: p.age, has_height: validHeight(p.height) != null, has_weight: validWeight(p.weight) != null });
    if (step === 'goals') Object.assign(props, { goals: p.goals, goals_count: p.goals.length, has_custom_goal: !!p.other.trim() });
    // цикл учитываем, а день не выбрали — дата начала неизвестна (а не «11 дней назад» по умолчанию)
    if (step === 'cycle' && cycleAnswer && !s.onbPeriodPicked && !p.lastUnknown) this.setLastPeriod(null);
    if (step === 'cycle') Object.assign(props, { cycle_enabled: cycleAnswer, last_period: p.lastUnknown || !s.onbPeriodPicked ? 'unknown' : p.lastAgo, pregnant: !!p.pregnant, coc: !!p.coc });
    track('onboarding_step_completed', props);

    if (i < flow.length - 1) this.setState({ onbStep: flow[i + 1] });
    else this.finishOnboarding({ cycle: step === 'cycle' ? cycleAnswer : false });
  }

  finishOnboarding(extra) {
    const s = this.state, todayK = this.today();
    const profile = { ...s.profile, ...extra, onboardedAt: new Date().toISOString(), since: s.profile.since || todayK };
    this.setState({ profile, screen: 'today', onbStep: 'consent', selected: todayK });
    if (!IS_DEMO) store.saveProfile(profile, todayK);
    identifyUser(profileTraits(profile));
    track('onboarding_completed', {
      ...profileTraits(profile),
      duration_sec: Math.round((Date.now() - this.onboardingStartedAt) / 1000)
    });
    flush();
    // Открыли прямой ссылкой (без /start) — бот не может писать. Просим разрешение сразу после «Начать».
    this.askBotAccess('onboarding');
    // пришли по приглашению друга — входим в группу сразу после онбординга
    this.maybeJoinFromLink();
  }

  /** Просит разрешение боту писать. Разрешили — сервер присылает приветствие, и у человека появляется чат с ботом */
  askBotAccess(source) {
    if (IS_DEMO) return;
    try { localStorage.setItem(LS_BOT_ASKED, String(Date.now())); } catch (_) { /* приватный режим */ }
    requestBotWriteAccess().then((allowed) => {
      if (allowed != null) track('bot_write_access', { allowed, source });
      touchTelegram({ welcome: allowed === true });
    });
  }

  /** Разрешения всё ещё нет (отказались или закрыли приложение, не ответив) — спрашиваем при следующем заходе */
  askBotAccessAgain() {
    const user = telegramUser();
    if (!user || user.allows_write_to_pm) return false;
    let asked = 0;
    try { asked = Number(localStorage.getItem(LS_BOT_ASKED)) || 0; } catch (_) { return false; }
    if (Date.now() - asked < BOT_ASK_EVERY_MS) return false;
    this.askBotAccess('return');
    return true;
  }

  // ================= профиль =================

  /** Меняет профиль. В онбординге только в памяти; после — с отложенным сохранением в Supabase. */
  updateProfile(patch, field) {
    this.setState({ profile: { ...this.state.profile, ...patch } });
    if (this.state.screen === 'onboarding' || IS_DEMO) return;
    this.dirtyFields = this.dirtyFields || new Set();
    if (field) this.dirtyFields.add(field);
    clearTimeout(this.profileSaveTimer);
    this.profileSaveTimer = setTimeout(() => {
      const fields = [...this.dirtyFields];
      this.dirtyFields.clear();
      const p = this.state.profile;
      store.saveProfile(p, this.today());
      setPersonProps(profileTraits(p));
      track('profile_updated', { fields });
    }, PROFILE_SAVE_DELAY_MS);
  }

  setName(raw) {
    const v = raw.replace(/^\s+/, '');
    this.updateProfile({ name: v.charAt(0).toUpperCase() + v.slice(1) }, 'name');
  }

  setAge(age) {
    age = Math.min(AGE_MAX, Math.max(AGE_MIN, age));
    if (age !== this.state.profile.age) this.updateProfile({ age }, 'age');
  }

  onAgeDrumScroll(scrollTop) { this.setAge(AGE_MIN + Math.round(scrollTop / DRUM_ROW_PX)); }
  scrollAgeDrumTo(age) { if (this.ageDrum) this.ageDrum.scrollTo({ top: (age - AGE_MIN) * DRUM_ROW_PX, behavior: 'smooth' }); }

  /** Рост и вес: только цифры; в аналитику уходит лишь факт, что поле заполнено */
  setHeight(raw) { this.updateProfile({ height: parseBodyInput(raw) }, 'height'); }
  setWeight(raw) { this.updateProfile({ weight: parseBodyInput(raw) }, 'weight'); }

  setSex(sex) { this.updateProfile(sex === 'm' ? { sex, cycle: false } : { sex }, 'sex'); }

  toggleGoal(id) {
    const goals = this.state.profile.goals;
    this.updateProfile({ goals: goals.includes(id) ? goals.filter((g) => g !== id) : [...goals, id] }, 'goals');
  }

  /** daysAgo = null — «не помню» */
  /** approx — выбрали примерно («2–3 недели назад»): день цикла тогда не показываем числом, уточнится по первой отметке месячных */
  setLastPeriod(daysAgo, approx = false) {
    this.updateProfile(daysAgo == null ? { lastUnknown: true, lastApprox: false } : { lastUnknown: false, lastApprox: !!approx, lastAgo: Math.min(60, Math.max(0, daysAgo)) }, 'cycle_last');
  }

  /** Календарь «Когда начались месячные» (онбординг и профиль): ago — дней назад, null — «не помню» */
  pickPeriodStart(ago, approx = false) {
    this.setState({ onbPeriodPicked: true });
    this.setLastPeriod(ago, approx);
    track('period_start_picked', { days_ago: ago, screen: this.state.screen });
  }

  toggleCycleCalendar() { this.setState({ cycleCal: !this.state.cycleCal }); }

  /**
   * Начало последних месячных — из записи (карандаш) или с экрана «Твой цикл». ago — дней назад.
   * День начала отмечается в журнале как день месячных; по промежуткам между началами уточняется длина цикла.
   * Если прежнее начало было меньше чем за 15 дней — это исправление той же даты: прежнюю одиночную отметку убираем.
   */
  setPeriodStart(ago, source) {
    const s = this.state, p = s.profile, todayK = this.today();
    const startK = addDays(todayK, -ago);
    const log = { ...s.log };
    const prevK = !p.lastUnknown ? addDays(todayK, -p.lastAgo) : null;
    const correction = prevK && prevK !== startK && Math.abs(diffDays(prevK, startK)) < 15;
    if (correction && log[prevK] && log[prevK].period && !(log[addDays(prevK, -1)] || {}).period && !(log[addDays(prevK, 1)] || {}).period) {
      log[prevK] = { ...log[prevK], period: false };
      if (!IS_DEMO) store.setPeriodDay(prevK, false);
    }
    if (!(log[startK] || {}).period) {
      log[startK] = { ...(log[startK] || emptyDay()), period: true };
      if (!IS_DEMO) store.setPeriodDay(startK, true);
    }
    const starts = cycleStarts(log).filter((k) => k <= startK);
    if (prevK && !p.lastApprox && !correction && prevK < startK && !starts.includes(prevK)) starts.push(prevK);
    starts.sort();
    const len = Math.min(CYCLE_LEN_MAX, Math.max(CYCLE_LEN_MIN, learnedLength(starts, p.len)));
    this.setState({ log, cycleEdit: false });
    const patch = { lastUnknown: false, lastApprox: false, lastAgo: Math.min(60, Math.max(0, ago)) };
    if (len !== p.len && !p.irregular) patch.len = len;
    this.updateProfile(patch, 'cycle_last');
    track('period_start_set', { days_ago: ago, source, correction: !!correction, cycle_length: patch.len || p.len, length_learned: !!patch.len });
  }

  /** Запись: карандаш у строки цикла — раскрыть/свернуть ленту дней */
  toggleCycleEdit() {
    const open = !this.state.cycleEdit;
    clearStripScroll('add'); // открыли заново — лента встаёт на выбранный день
    this.setState({ cycleEdit: open });
    if (open) track('cycle_edit_opened', { where: 'add' });
  }

  /** Запись: выбрали день начала в ленте под карандашом */
  pickPeriodStartFromEntry(ago) {
    this.setPeriodStart(ago, 'add');
    this.showToast('Сохранили. Поменять — в профиле', () => this.openCyclePage('toast'));
  }

  /** Сколько длятся месячные: 3…7 или null («не знаю» — считаем 5) */
  setPeriodLength(n) {
    if (this.state.screen === 'onboarding') this.setState({ onbPerLenPicked: true });
    this.updateProfile({ perLen: n }, 'period_length');
    track('period_length_set', { value: n || 'unknown', screen: this.state.screen });
  }

  /** «Длина цикла»: короче (до 25) / около месяца (26–30) / длиннее (31+) — длина цикла; «Разный» — без прогнозов */
  setCycleBucket(label) {
    if (label === 'Разный') this.updateProfile({ irregular: !this.state.profile.irregular }, 'cycle_irregular');
    else {
      const len = (CYCLE_LEN_BUCKETS.find(([l]) => l === label) || [])[1];
      if (len && this.state.screen === 'onboarding') this.setState({ onbCycleLenPicked: true });
      if (len) this.updateProfile({ len, irregular: false }, 'cycle_length');
    }
    track('cycle_bucket_set', { value: label, screen: this.state.screen });
  }

  toggleDocs() { this.setState({ docsOpen: !this.state.docsOpen }); }

  toggleGoals() { this.setState({ goalsOpen: !this.state.goalsOpen }); }

  setCycleLength(len) { this.updateProfile({ len: Math.min(CYCLE_LEN_MAX, Math.max(CYCLE_LEN_MIN, len)) }, 'cycle_length'); }

  toggleCycle() {
    const enabled = !this.state.profile.cycle;
    this.updateProfile({ cycle: enabled, lastUnknown: false }, 'cycle');
    track('cycle_toggled', { enabled });
  }

  /** Беременность, кормление грудью, приём КОК или менопауза (option: 'pregnant' | 'feeding' | 'coc' | 'menopause').
   *  Менопауза не сочетается с остальными — включение одного снимает другое. */
  toggleCycleOption(option) {
    const enabled = !this.state.profile[option];
    const patch = { [option]: enabled };
    if (enabled && option === 'menopause') Object.assign(patch, { pregnant: false, coc: false, feeding: false });
    if (enabled && option !== 'menopause') patch.menopause = false;
    this.updateProfile(patch, option);
    track('cycle_option_toggled', { option, enabled });
  }

  /** Тема оформления: светлая или тёмная. Хранится на устройстве, не в профиле */
  setTheme(theme, source = 'home') {
    if (theme === this.state.theme) return;
    const applied = applyTheme(theme);
    saveTheme(applied);
    this.setState({ theme: applied });
    track('theme_changed', { theme: applied, source });
  }

  toggleReminder(slot) {
    const key = slot === 'morning' ? 'am' : 'pm', enabled = !this.state.profile[key];
    this.updateProfile({ [key]: enabled }, 'reminder_' + key);
    track('reminder_toggled', { slot, enabled });
  }

  exportCsv() {
    if (isTelegram()) {
      track('export_clicked', { format: 'csv' });
      this.showToast('Откройте приложение в браузере, чтобы скачать файл');
      return;
    }
    const rows = exportCSV(this.state.log);
    this.showToast('Файл CSV скачан');
    track('export_clicked', { format: 'csv', rows });
  }

  exportDoctorReport() {
    if (isTelegram()) this.showToast('Откройте приложение в браузере, чтобы скачать файл');
    else openDoctorReport(this.state.profile, this.state.log, APP_NAME);
    track('export_clicked', { format: 'pdf_report', days: Object.keys(this.state.log).length });
  }

  async deleteAllData() {
    if (!window.confirm('Удалить все данные? Записи, профиль и история будут удалены без возможности восстановления.')) {
      track('data_delete_cancelled');
      return;
    }
    track('data_deleted');
    await flush();
    // из группы друзей выходим до удаления: после выхода из аккаунта сервер нас уже не узнает
    if (!IS_DEMO && supabase && this.state.friends && this.state.friends.group) await friendsApi.leaveFriends(this.today()).catch(() => null);
    const ok = IS_DEMO ? true : await store.wipeAll();
    try { localStorage.removeItem(LS_FRIENDS); } catch (_) { /* приватный режим */ }
    resetAnalytics();
    if (!IS_DEMO) await signOut();
    this.onboardingStartedAt = Date.now();
    this.draftPhotoPending = false;
    this.setState({
      onbPeriodPicked: false, onbPerLenPicked: false, onbCycleLenPicked: false,
      screen: 'onboarding', onbStep: 'consent', consent: false, legal: null, assistant: false, mealEdit: null, entryEdit: null, waterEdit: null, chat: [],
      profile: blankProfile(), log: {}, form: blankForm(), insights: null, tip: null, tipHistory: [], tipLoading: false, friends: null, friendsModal: null
    });
    this.showToast(ok ? 'Данные удалены' : 'Удалено на устройстве, сервер не ответил');
  }

  // ================= запись дня (экран «+») =================

  setForm(patch) { this.setState({ form: { ...this.state.form, ...patch } }); }

  // ---------- шторка «+»: выбор из трёх карточек → форма раздела. Черновик живёт, пока его не сохранили. ----------

  openAddSheet(from = 'tab') {
    if (this.state.addSheet) return;
    this.setState({ addSheet: 'all', form: { ...this.state.form, section: 'all' }, assistant: false });
    track('nav_clicked', { to: 'add_entry', from: SCREEN_EVENT_NAME[this.state.screen], source: from });
  }

  /** Карточка в слайдере: стул, питание или жидкости */
  pickAddSection(section) {
    this.setState({ addSheet: section, form: { ...this.state.form, section } });
    track('add_section_opened', { section });
  }


  /** Шторку потянули: на весь экран или обратно до середины */
  snapSheet(kind, full) {
    if (this.state.sheetFull === full) return;
    this.setState({ sheetFull: full });
    track('sheet_resized', { sheet: kind, to: full ? 'full' : 'half' });
  }

  /** Лёгкая отдача при каждом шаге ползунка (в Telegram) */
  hapticTick() { hapticSelection(); }

  // ---------- «?»: откуда норма или совет ----------

  openInfo(topic) {
    this.setState({ info: topic });
    track('info_opened', { topic, screen: SCREEN_EVENT_NAME[this.state.screen] || this.state.screen });
  }

  closeInfo() { this.setState({ info: null }); }

  // ---------- «На главный экран» ----------

  /** Один раз за запуск, на «Сегодня»: в Telegram на телефоне, после первой записи, ярлыка ещё нет и не откладывали */
  async maybeShowHomePrompt() {
    if (IS_DEMO || this.homePromptChecked) return;
    const s = this.state;
    if (!s.profile.onboardedAt || !Object.values(s.log).some(hasData) || !canAddToHomeScreen()) return;
    this.homePromptChecked = true;
    if (homePromptSnoozed(readHomePrompt())) return;
    const status = await checkHomeScreenStatus();
    if (status === 'added') { writeHomePrompt('added'); return; }
    if (status === 'unsupported') return;
    // пока ждали ответа, человек мог уйти с «Сегодня» или открыть что-то поверх — тогда не мешаем
    const t = this.state;
    if (t.screen !== 'today' || t.booting || t.friendsModal || t.addSheet || t.assistant || t.info || t.legal || t.mealEdit || t.entryEdit || t.waterEdit) return;
    const platform = homeScreenPlatform();
    this.setState({ homePrompt: platform });
    track('home_prompt_shown', { os: platform, status });
  }

  addToHomeScreen() {
    const os = this.state.homePrompt;
    track('home_prompt_add_clicked', { os });
    if (IS_DEMO) { this.homeScreenAdded(); return; }
    writeHomePrompt('later'); // если на iOS передумают в окне Telegram — спросим через 3 дня
    this.setState({ homePrompt: null });
    if (!addToHomeScreen()) this.showToast('Обновите Telegram, чтобы добавить ярлык');
  }

  /** «На экран „Домой“» в профиле — в любой момент, а не только из модалки на главной */
  async addToHomeFromProfile() {
    track('home_screen_profile_clicked', { os: homeScreenPlatform() || 'web' });
    if (IS_DEMO) { this.showToast('В демо ярлык не добавляется'); return; }
    if (!canAddToHomeScreen()) { this.showToast('Обновите Telegram, чтобы добавить ярлык'); return; }
    const status = await checkHomeScreenStatus();
    if (status === 'added') { writeHomePrompt('added'); this.showToast(APP_NAME + ' уже на экране «Домой»'); return; }
    if (status === 'unsupported') {
      this.showToast('Откройте ' + APP_NAME + ' кнопкой «Открыть» в профиле бота и попробуйте ещё раз');
      return;
    }
    addToHomeScreen();
  }

  /** Событие Telegram homeScreenAdded (и «Добавить» в демо) */
  homeScreenAdded() {
    if (!IS_DEMO) writeHomePrompt('added');
    track('home_prompt_added');
    this.setState({ homePrompt: null });
    this.showToast(APP_NAME + ' теперь на экране «Домой»');
  }

  /** how: 'later' — «Напомнить позже», 'close' — крестик или затемнение, 'back' — «Назад» */
  dismissHomePrompt(how) {
    if (!IS_DEMO) writeHomePrompt(how === 'later' ? 'later' : 'close');
    track('home_prompt_dismissed', { how });
    this.setState({ homePrompt: null });
  }

  /** Ссылка на источник: в Telegram — через openLink, в браузере — обычная ссылка в новой вкладке */
  openSource(id, url, event) {
    track('source_opened', { source: id, topic: this.state.info });
    openTelegramLink(url, event);
  }

  /**
   * Закрыли шторку без сохранения — черновик остаётся: при следующем «+» всё заполненное на месте
   * (и после перезапуска приложения — см. saveDraft). Если ИИ ещё разбирает блюдо, результат допишется в черновик.
   */
  closeAddSheet() {
    this.setState({ addSheet: null, keyboard: false });
    track('add_sheet_closed', { has_draft: !isDraftEmpty(this.state.form) });
  }

  /** «Очистить» на карточках «+»: начать запись заново */
  discardDraft() {
    if (!window.confirm('Очистить всё, что заполнено, и начать заново?')) return;
    clearTimeout(this.exampleTimer);
    this.scanId = null;
    this.cancelMealArt();
    this.draftPhotoPending = false;
    const sec = draftSections(this.state.form);
    this.setState({ form: blankForm() });
    track('add_draft_discarded', { has_stool: sec.stool, has_food: sec.food, has_water: sec.water });
  }

  /** Жидкость: +ml или −ml к черновику. Минус может убрать и уже сохранённое за сегодня (исправить ошибку), но не ниже 0 за день. */
  /** Стаканы: тап по стакану n — за день выпито n × 250 мл; тап по последнему заполненному — на стакан меньше */
  setWaterCups(n) {
    const saved = this.day(this.entryDay()).water || 0, total = saved + (this.state.form.water || 0);
    let target = n * WATER_CUP_ML;
    if (target === total) target -= WATER_CUP_ML;
    this.addWater(Math.max(0, target) - total);
  }

  /** Свайп по карусели типов стула: следующий / предыдущий тип, стул отмечается как «был» */
  stepBristolType(delta, target = 'form') {
    const d = this.gutDraft(target), cur = d.stool === 'had' ? d.type : 4;
    this.pickBristolType(Math.max(1, Math.min(7, cur + delta)), target);
  }

  addWater(ml) {
    const saved = this.day(this.entryDay()).water || 0;
    const water = Math.max(-saved, Math.min(WATER_MAX_ML - saved, (this.state.form.water || 0) + ml));
    if (water === this.state.form.water) return;
    this.setForm({ water });
    track('water_changed', { step_ml: ml, draft_ml: water });
  }

  // ---------- стул и самочувствие: одна логика для новой записи (target 'form') и правки ('edit') ----------

  gutDraft(target) { return target === 'edit' ? this.state.entryEdit.draft : this.state.form; }

  setGutDraft(target, patch) {
    if (target === 'edit') this.setState({ entryEdit: { ...this.state.entryEdit, draft: { ...this.state.entryEdit.draft, ...patch } } });
    else this.setForm(patch);
  }

  /** «Был» / «Не было»; повторное нажатие снимает выбор */
  setStool(value, target = 'form') {
    const v = this.gutDraft(target).stool === value ? '' : value;
    this.setGutDraft(target, { stool: v });
    track('stool_status_selected', { value: v || 'cleared', where: target });
  }

  /** Тип и цвет видны сразу — выбор любого из них значит «стул был» */
  pickBristolType(n, target = 'form') {
    this.setGutDraft(target, { type: n, stool: 'had' });
    track('bristol_type_selected', { bristol_type: n, where: target });
  }

  pickStoolColor(id, target = 'form') {
    const v = this.gutDraft(target).color === id ? '' : id;
    this.setGutDraft(target, v ? { color: v, stool: 'had' } : { color: v });
    track('stool_color_selected', { color: v || 'cleared', where: target });
  }

  /** Стресс: событие шлём один раз после того, как ползунок отпустили */
  /** Стресс ползунком: шаг 0…4 → STRESS_STEPS */
  setStressStep(step, target = 'form') {
    const i = Math.min(STRESS_STEPS.length - 1, Math.max(0, Math.round(Number(step) || 0)));
    if (this.gutDraft(target).stress === STRESS_STEPS[i]) return;
    hapticSelection();
    this.setStress(STRESS_STEPS[i], target);
  }

  setStress(value, target = 'form') {
    this.setGutDraft(target, { stress: Math.min(10, Math.max(0, Number(value) || 0)) });
    clearTimeout(this.stressTimer);
    this.stressTimer = setTimeout(() => track('stress_set', { stress: this.gutDraft(target).stress, where: target }), 800);
  }

  toggleSymptom(label, target = 'form') {
    const sym = this.gutDraft(target).sym, on = sym.includes(label);
    const next = on ? sym.filter((x) => x !== label) : [...sym.filter((x) => x !== SYMPTOM_OK), label];
    this.setGutDraft(target, { sym: next });
    track('symptom_toggled', { symptom: label, selected: !on, where: target });
  }

  /** Запись о стуле из черновика формы */
  gutFromDraft(d, base) {
    const had = d.stool === 'had';
    return {
      ...base,
      type: had ? d.type : d.stool === 'none' ? 0 : -1,
      sym: [...d.sym],
      color: had ? d.color : '',
      stress: d.stress
    };
  }

  // ---------- правка сохранённой записи о стуле / самочувствии ----------

  openEntry(dayK, id) {
    const g = this.day(dayK).gut.find((x) => x.id === id);
    if (!g) return;
    const draft = {
      stool: g.type > 0 ? 'had' : g.type === 0 ? 'none' : '',
      type: g.type > 0 ? g.type : 4,
      sym: [...g.sym], color: g.color || '', stress: g.stress == null ? null : g.stress
    };
    this.setState({ entryEdit: { day: dayK, id, time: g.time, draft } });
    track('entry_opened');
  }

  closeEntry() { this.setState({ entryEdit: null }); }

  saveEntryEdit() {
    const e = this.state.entryEdit, d = e.draft;
    if (!d.stool && !d.sym.length && d.stress == null) { this.showToast('Отметьте хотя бы что-то одно'); return; }
    const day = this.day(e.day);
    const old = day.gut.find((x) => x.id === e.id);
    const updated = this.gutFromDraft(d, old);
    const gut = day.gut.map((x) => (x.id === e.id ? updated : x));
    this.setState({ log: { ...this.state.log, [e.day]: { ...day, gut } }, entryEdit: null });
    if (!IS_DEMO) store.updateGutEntry(updated);
    this.showToast('Сохранено');
    track('entry_updated', { stool_status: d.stool || 'not_set', bristol_type: d.stool === 'had' ? d.type : null, has_color: !!updated.color, stress: d.stress });
  }

  deleteEntry() {
    const e = this.state.entryEdit;
    if (!window.confirm('Удалить эту запись?')) return;
    const day = this.day(e.day);
    this.setState({ log: { ...this.state.log, [e.day]: { ...day, gut: day.gut.filter((x) => x.id !== e.id) } }, entryEdit: null });
    if (!IS_DEMO) store.deleteGutEntry(e.id);
    this.showToast('Удалено');
    track('entry_deleted');
  }

  // ---------- жидкость за любой день: поправить или удалить ----------

  openWater(dayK) {
    this.setState({ waterEdit: { day: dayK, ml: this.day(dayK).water || 0 } });
    track('water_opened', { is_today: dayK === this.today() });
  }

  closeWater() { this.setState({ waterEdit: null }); }

  /** Правка жидкости стаканами: тап по стакану n — за день n × 250 мл, по последнему заполненному — на стакан меньше */
  setWaterEditCups(n) {
    const w = this.state.waterEdit;
    let ml = n * WATER_CUP_ML;
    if (ml === w.ml) ml -= WATER_CUP_ML;
    this.setState({ waterEdit: { ...w, ml: Math.max(0, ml) } });
  }

  stepWaterEdit(ml) {
    const w = this.state.waterEdit, next = Math.max(0, Math.min(WATER_MAX_ML, w.ml + ml));
    if (next !== w.ml) this.setState({ waterEdit: { ...w, ml: next } });
  }

  /** Ввод числа вручную, в мл */
  setWaterEditMl(raw) {
    const n = parseInt(String(raw).replace(/\D/g, ''), 10);
    this.setState({ waterEdit: { ...this.state.waterEdit, ml: Number.isFinite(n) ? Math.min(WATER_MAX_ML, n) : 0 } });
  }

  writeWater(dayK, ml) {
    const day = this.day(dayK), before = day.water || 0;
    this.setState({ log: { ...this.state.log, [dayK]: { ...day, water: ml } }, waterEdit: null });
    if (!IS_DEMO) store.setWaterDay(dayK, ml);
    return before;
  }

  saveWaterEdit() {
    const w = this.state.waterEdit, before = this.writeWater(w.day, w.ml);
    this.showToast(w.ml ? 'Сохранено' : 'Удалено');
    track('water_updated', { ml_before: before, ml_after: w.ml, is_today: w.day === this.today() });
  }

  deleteWater() {
    const w = this.state.waterEdit;
    if (!window.confirm('Удалить запись о жидкости за этот день?')) return;
    this.writeWater(w.day, 0);
    this.showToast('Удалено');
    track('water_deleted', { is_today: w.day === this.today() });
  }

  /** Отметка «Месячные» в записях дня: удалить */
  deletePeriod(dayK) {
    if (!window.confirm('Убрать отметку о месячных за этот день?')) return;
    const day = this.day(dayK);
    this.setState({ log: { ...this.state.log, [dayK]: { ...day, period: false } } });
    if (!IS_DEMO) store.setPeriodDay(dayK, false);
    this.showToast('Удалено');
    track('period_deleted');
  }

  /** Отметили месячные: если это начало нового цикла — считаем этот день днём 1 (domain/cycle.js newCycleStartAgo) */
  maybeRestartCycle(dayK) {
    const ago = newCycleStartAgo(this.state.profile, dayK, this.today(), !!this.day(addDays(dayK, -1)).period);
    if (ago == null) return;
    this.setLastPeriod(ago);
    this.showToast('Сохранено. ' + (ago === 0 ? 'Сегодня' : dayMonth(dayK)) + ' — 1-й день цикла');
    track('cycle_restarted_by_mark', { days_ago: ago });
  }

  // ---------- еда ----------

  /** Запрос к ИИ про блюдо. photo — blob-ссылка (если фото ещё в памяти), previous — прошлый разбор при уточнении */
  async requestMeal({ photo, note, previous }) {
    let image;
    if (photo) image = await compressImage(await (await fetch(photo)).blob());
    const s = this.state, k = this.entryDay(), d = this.day(k);
    // жидкость из этой же несохранённой записи тоже считается — иначе ИИ пишет «воды пока 0»
    const log = { ...s.log, [k]: { ...d, water: Math.max(0, (d.water || 0) + (s.form.water || 0)) } };
    const r = await analyzeFood({ image, note, previous, context: foodContext(s.profile, log, k) });
    if (r.is_food === false) throw new Error('Не похоже на еду — попробуйте другое фото или опишите блюдо словами');
    return normalizeMeal(r);
  }

  pickFoodPhoto(file) {
    let photo = '';
    try { photo = URL.createObjectURL(file); } catch (_) { /* без превью */ }
    this.setForm({ photo });
    track('food_photo_added', { source: 'photo', file_type: file.type, size_kb: Math.round(file.size / 1024) });
  }

  removeFoodPhoto() {
    this.draftPhotoPending = false;
    this.setForm({ photo: '' });
    track('food_photo_removed');
  }

  /** «Разобрать»: фото и/или описание → ИИ */
  async analyzeFoodDraft() {
    const typed = liveValue('foodNote', this.state.form.note);
    if (typed !== this.state.form.note) this.setForm({ note: typed });
    const f = this.state.form, note = typed.trim();
    if (!f.photo && !note) { this.showToast('Добавьте фото или опишите блюдо'); return; }
    if (IS_DEMO) { this.tryExampleMeal(f.photo ? 'photo' : 'text'); return; }
    const source = f.photo ? 'photo' : 'text';
    const scanId = (this.scanId = newId());
    this.setForm({ food: 'scan', source });
    track('food_analysis_requested', { has_photo: !!f.photo, has_note: !!note });
    const startedAt = Date.now();
    try {
      const result = await this.requestMeal({ photo: f.photo, note });
      if (this.scanId !== scanId) return; // блюдо уже убрали
      this.setForm({ food: 'done', result });
      track('food_analysis_completed', { source, has_note: !!note, tone: result.tone, kcal: result.kcal, fiber: result.fiber, latency_ms: Date.now() - startedAt });
    } catch (e) {
      if (this.scanId !== scanId) return;
      this.setForm({ food: 'pick' });
      this.showToast(friendlyAiError(e));
      track('food_analysis_failed', { source, reason: String(e.message || e).slice(0, 120), latency_ms: Date.now() - startedAt });
    }
  }

  /** Разбор блюда в демо-режиме: готовое блюдо без запроса к ИИ */
  tryExampleMeal(source) {
    const n = this.state.exampleN, result = normalizeMeal(EXAMPLE_MEALS[n % EXAMPLE_MEALS.length]);
    this.setState({ form: { ...this.state.form, food: 'scan', result: null, source }, exampleN: n + 1 });
    clearTimeout(this.exampleTimer);
    this.exampleTimer = setTimeout(() => {
      this.setForm({ food: 'done', result });
      track('food_analysis_completed', { source, tone: result.tone, kcal: result.kcal, fiber: result.fiber, latency_ms: EXAMPLE_SCAN_MS });
    }, EXAMPLE_SCAN_MS);
  }

  removeFood() {
    clearTimeout(this.exampleTimer);
    this.draftPhotoPending = false;
    this.scanId = null;
    this.cancelMealArt();
    const f = blankForm();
    this.setForm({ art: '', food: f.food, photo: f.photo, note: f.note, result: f.result, source: f.source, fixOpen: false, fix: '', fixing: false });
    track('food_removed');
  }

  /** Уточнение разбора до сохранения */
  async applyFoodFix() {
    const f = this.state.form, fix = f.fix.trim();
    if (!fix || f.fixing) return;
    if (IS_DEMO) { this.setForm({ fixOpen: false, fix: '' }); this.showToast('В демо уточнение не пересчитывается'); return; }
    this.setForm({ fixing: true });
    try {
      // картинку ИИ в разбор не отправляем — это иллюстрация, а не фото тарелки
      const result = await this.requestMeal({ photo: f.source === 'photo' ? f.photo : '', note: fix, previous: f.result });
      this.setForm({ result, fixing: false, fixOpen: false, fix: '', note: [f.note.trim(), fix].filter(Boolean).join('; ') });
      track('food_reanalyzed', { where: 'draft', kcal: result.kcal });
    } catch (e) {
      this.setForm({ fixing: false });
      this.showToast(friendlyAiError(e, 'пересчитать блюдо'));
      track('food_reanalyze_failed', { where: 'draft', reason: String(e.message || e).slice(0, 120) });
    }
  }

  // ---------- сохранённое блюдо: уточнить или удалить ----------

  findMeal(dayK, id) { return this.day(dayK).meals.find((m) => m.id === id) || null; }

  openMeal(dayK, id) {
    this.setState({ mealEdit: { day: dayK, id, fix: '', fixing: false } });
    track('meal_opened');
  }

  closeMeal() { this.setState({ mealEdit: null }); }

  setMealFix(text) { this.setState({ mealEdit: { ...this.state.mealEdit, fix: text } }); }

  replaceMeal(dayK, id, patch) {
    const d = this.day(dayK);
    const meals = patch ? d.meals.map((m) => (m.id === id ? { ...m, ...patch } : m)) : d.meals.filter((m) => m.id !== id);
    this.setState({ log: { ...this.state.log, [dayK]: { ...d, meals } } });
  }

  async applyMealFix() {
    const me = this.state.mealEdit, fix = me.fix.trim(), meal = this.findMeal(me.day, me.id);
    if (!fix || me.fixing || !meal) return;
    if (IS_DEMO) { this.showToast('В демо уточнение не пересчитывается'); return; }
    this.setState({ mealEdit: { ...me, fixing: true } });
    try {
      const result = await this.requestMeal({ photo: meal.source === 'photo' ? meal.photo : '', note: fix, previous: meal });
      const updated = { ...meal, ...result, note: [meal.note, fix].filter(Boolean).join('; ') };
      this.replaceMeal(me.day, me.id, updated);
      store.updateMeal(updated);
      this.setState({ mealEdit: { ...this.state.mealEdit, fix: '', fixing: false } });
      this.showToast('Пересчитали');
      track('food_reanalyzed', { where: 'saved', kcal: result.kcal });
    } catch (e) {
      this.setState({ mealEdit: { ...this.state.mealEdit, fixing: false } });
      this.showToast(friendlyAiError(e, 'пересчитать блюдо'));
      track('food_reanalyze_failed', { where: 'saved', reason: String(e.message || e).slice(0, 120) });
    }
  }

  deleteMeal() {
    const me = this.state.mealEdit, meal = this.findMeal(me.day, me.id);
    if (!window.confirm('Удалить это блюдо из записей?')) return;
    this.replaceMeal(me.day, me.id, null);
    if (!IS_DEMO) { store.deleteMeal(me.id, meal && meal.photoPath); deletePhoto(me.id); }
    this.setState({ mealEdit: null });
    this.showToast('Удалено');
    track('meal_deleted');
  }

  // ---------- фото блюда: хранение и картинка ИИ ----------

  /** Меняет поля блюда в записях, если оно ещё есть (его могли удалить, пока шла загрузка) */
  patchMeal(dayK, id, patch) {
    if (this.findMeal(dayK, id)) this.replaceMeal(dayK, id, patch);
  }

  /** Новое блюдо: фото уменьшаем → IndexedDB → Supabase Storage, затем запись в таблицу (уже с путём к фото) */
  async persistNewMeal(k, meal) {
    if (IS_DEMO) return;
    let photo = meal.photo, photoPath = '';
    if (photo) {
      try { photo = await photoForStorage(photo); } catch (_) { photo = ''; }
      if (photo) {
        putPhoto(meal.id, photo);
        this.patchMeal(k, meal.id, { photo }); // blob-ссылка живёт только до перезапуска
        photoPath = await store.uploadMealPhoto(meal.id, photo);
        if (photoPath) this.patchMeal(k, meal.id, { photoPath });
      }
    }
    this.mealSaves[meal.id] = store.addMeal(k, { ...meal, photoPath });
  }

  /** Блюдо описали словами — просим ИИ нарисовать картинку. Пока рисует, вместо фото — заглушка. */
  async startMealArt(name, note) {
    if (IS_DEMO) return;
    const job = (this.artJob = { id: newId(), day: null, mealId: null });
    this.setForm({ art: 'loading' });
    track('food_art_requested');
    const startedAt = Date.now();
    try {
      const r = await generateMealImage({ name, note });
      if (this.artJob !== job) return; // блюдо убрали или шторку закрыли без сохранения
      const photo = await photoForStorage(r.image);
      this.artJob = null;
      track('food_art_completed', { latency_ms: Date.now() - startedAt, saved_before: !!job.mealId });
      if (job.mealId) { this.attachArtToSaved(job.day, job.mealId, photo); return; }
      this.setForm({ photo, art: '' });
    } catch (e) {
      if (this.artJob !== job) return;
      this.artJob = null;
      if (!job.mealId) this.setForm({ art: '' });
      // причину показываем как есть — так видно, что не так с ключом или моделью OpenAI
      this.showToast('Картинку нарисовать не вышло: ' + String(e.message || e).slice(0, 160));
      track('food_art_failed', { reason: String(e.message || e).slice(0, 120), latency_ms: Date.now() - startedAt });
    }
  }

  cancelMealArt() {
    if (this.artJob && !this.artJob.mealId) this.artJob = null;
  }

  async attachArtToSaved(dayK, id, photo) {
    if (!this.findMeal(dayK, id)) return;
    this.patchMeal(dayK, id, { photo });
    putPhoto(id, photo);
    const path = await store.uploadMealPhoto(id, photo);
    if (!path) return;
    this.patchMeal(dayK, id, { photoPath: path });
    await this.mealSaves[id];
    store.setMealPhotoPath(id, path);
  }

  saveEntry() {
    // Описание блюда набрано (или фото добавлено), но «Разобрать с ИИ» не нажали — разбираем сами,
    // показываем результат, сохранить можно следующим нажатием
    const typed = liveValue('foodNote', this.state.form.note);
    if (typed !== this.state.form.note) this.setForm({ note: typed });
    const draft = this.state.form;
    if (draft.food === 'scan' || draft.fixing) { this.showToast('ИИ ещё разбирает блюдо — подождите пару секунд'); return; }
    if (draft.food === 'pick' && (draft.photo || typed.trim())) {
      track('food_autoanalyze_on_save', { has_photo: !!draft.photo });
      if (this.state.addSheet !== 'food' && this.state.addSheet !== 'all') this.setState({ addSheet: 'food', form: { ...this.state.form, section: 'food' } });
      this.showToast('Разбираем блюдо — проверьте результат и нажмите «Сохранить»');
      this.analyzeFoodDraft();
      return;
    }
    const f = this.state.form, k = this.entryDay();
    if (!f.stool && !f.sym.length && f.stress == null && f.food !== 'done' && !f.period && !f.water) {
      this.showToast('Отметьте хотя бы что-то одно');
      track('entry_save_blocked', { reason: 'empty' });
      return;
    }
    const before = this.day(k), scoreBefore = gutScore(before);
    const { day, gut, meal } = this.draftDay(before);
    const scoreAfter = gutScore(day);
    const isFirstEntry = !Object.values(this.state.log).some(hasData);
    const logWas = this.state.log, log = { ...logWas, [k]: day };

    this.draftPhotoPending = false;
    this.setState({ log, form: blankForm(), screen: 'today', selected: k, addSheet: null });
    if (canCelebrate()) {
      const was = weekComfort(logWas, k, addDays), now = weekComfort(log, k, addDays);
      const show = { type: f.stool === 'had' ? f.type : 0, from: was ? was.value : 0, to: now ? now.value : 0 };
      requestAnimationFrame(() => { if (this.state.screen === 'today') celebrate(show); });
      setTimeout(hapticSaved, show.type ? 1085 : 520); // в момент, когда форма села на место
    } else this.showToast('Сохранено');

    // картинка ИИ ещё рисуется — допишем её к уже сохранённому блюду, когда придёт
    if (meal && this.artJob && f.art === 'loading') Object.assign(this.artJob, { day: k, mealId: meal.id });
    if (meal) this.persistNewMeal(k, meal);

    if (!IS_DEMO) {
      if (gut) store.addGutEntry(k, gut);
      if (f.period) store.setPeriodDay(k, f.period === 'yes');
      if (f.water) store.setWaterDay(k, day.water);
    }

    const props = {
      stool_status: f.stool || 'not_set',
      bristol_type: f.stool === 'had' ? f.type : null,
      symptoms: f.sym,
      symptoms_count: f.sym.filter((x) => x !== SYMPTOM_OK).length,
      stool_color: f.stool === 'had' ? f.color || null : null,
      stress: f.stress,
      has_food: !!meal,
      food_source: meal ? meal.source : null,
      food_tone: meal ? meal.tone : null,
      period_mark: f.period || null,
      water_ml_added: f.water || 0,
      water_ml_day: day.water || 0,
      gut_score: scoreAfter ? scoreAfter.idx : null,
      score_before: scoreBefore ? scoreBefore.idx : null,
      score_delta: scoreAfter && scoreBefore ? scoreAfter.idx - scoreBefore.idx : null,
      days_logged_last7: [0, 1, 2, 3, 4, 5, 6].filter((i) => hasData(log[addDays(k, -i)])).length,
      is_today: k === this.today(),
      days_ago: Math.round((new Date(this.today()) - new Date(k)) / 864e5),
      food_has_photo: meal ? !!meal.photo : null,
      hour: new Date().getHours()
    };
    track('entry_saved', props);
    if (isFirstEntry) track('first_entry_saved', props);
    if (f.period === 'yes') this.maybeRestartCycle(k);
    flush();
  }

  // ================= друзья =================
  // Блок на главной и в Инсайтах — views/friends.js, логика серии — domain/friends.js, сервер — api/friends.js

  friendsEnabled() { return IS_DEMO || !!supabase; }

  /** Мои дни { m, c } — из записей на устройстве: после «Сохранить» кружок обновляется сразу, без сервера */
  myFriendDays() {
    const todayK = this.today();
    return daysFromLog(this.state.log, addDays(todayK, -STREAK_HORIZON - 7), todayK, { hasData, weekComfort, addDays });
  }

  /** Участники группы; мои дни — с устройства */
  friendsMembers() {
    const f = this.state.friends;
    if (!f || !f.group) return [];
    const mine = this.myFriendDays();
    return f.members.map((m) => (m.me ? { ...m, days: mine } : m));
  }

  /** Новый состав группы — на экран и в копию на устройстве. Ничего не поменялось — не перерисовываем */
  applyFriends(friends) {
    this.friendsSeq = (this.friendsSeq || 0) + 1; // ответы на запросы, отправленные раньше, уже устарели
    if (JSON.stringify(friends) === JSON.stringify(this.state.friends)) return;
    this.setState({ friends });
    try { localStorage.setItem(LS_FRIENDS, JSON.stringify(friends)); } catch (_) { /* приватный режим */ }
  }

  /** Друг вошёл или отметился, пока приложение открыто: перечитываем при возврате и по таймеру */
  watchFriends() {
    if (IS_DEMO || !supabase) return;
    const visible = () => !document.hidden && !this.state.booting && (this.state.screen === 'today' || this.state.screen === 'insights');
    const back = () => { if (visible()) this.loadFriends(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    onTelegramActivated(back);
    setInterval(() => {
      const f = this.state.friends;
      const every = friendsPollMs({ waiting: Date.now() < (this.friendsWaitUntil || 0), inGroup: !!(f && f.group) });
      if (every && visible() && Date.now() - (this.friendsAt || 0) >= every) this.loadFriends(true);
    }, FRIENDS_TICK_MS);
  }

  async loadFriends(force = false) {
    if (IS_DEMO || !supabase || !this.state.profile.onboardedAt || this.joining) return;
    if (!force && this.friendsAt && Date.now() - this.friendsAt < FRIENDS_REFRESH_MS) return;
    this.friendsAt = Date.now();
    const seq = this.friendsSeq = (this.friendsSeq || 0) + 1;
    try {
      const friends = await friendsApi.loadFriends(this.today());
      if (seq === this.friendsSeq) this.applyFriends(friends);
    } catch (e) {
      console.warn('[friends]', e.message);
      if (!this.state.friends) this.setState({ friends: { group: null, me: '', members: [] } });
    }
  }

  /** Открыли по ссылке t.me/<бот>?startapp=f_<код> — входим в группу друга (после онбординга) */
  async maybeJoinFromLink() {
    const code = inviteCodeFrom(telegramStartParam());
    let used = '';
    try { used = localStorage.getItem(LS_FRIEND_JOIN) || ''; } catch (_) { /* приватный режим */ }
    if (!code || code === used || IS_DEMO || !supabase || !this.state.profile.onboardedAt || this.joining || this.joinTried === code) { this.loadFriends(); return; }
    this.joining = true;
    this.joinTried = code; // за один запуск — одна попытка
    try {
      const data = await friendsApi.joinFriends(this.today(), code);
      try { localStorage.setItem(LS_FRIEND_JOIN, code); } catch (_) { /* приватный режим */ }
      this.friendsAt = Date.now();
      this.applyFriends(data);
      const others = data.members.filter((m) => !m.me).map((m) => firstName(m.name));
      track('friends_joined', { members: data.members.length });
      if (others.length) this.showToast('Теперь ты трекаешь вместе с ' + namesList(others));
    } catch (e) {
      track('friends_join_failed', { reason: String(e.message || '').slice(0, 80) });
      this.showToast(e.message || 'Не получилось войти по приглашению');
      this.joining = false;
      this.loadFriends(true);
    } finally {
      this.joining = false;
    }
  }

  async inviteFriends(source) {
    const f = this.state.friends;
    track('friends_invite_clicked', { source, members: f && f.members ? f.members.length : 0 });
    if (IS_DEMO) { this.setState({ friendsModal: { kind: 'invite', code: 'DEMO42' } }); return; }
    this.friendsWaitUntil = Date.now() + FRIENDS_WAIT_MS;
    const known = f && f.group && f.group.code;
    // ссылка показывается сразу: код придумываем на устройстве, сервер регистрирует его в фоне
    // (если группа уже есть или код занят — вернёт свой, и ссылка в окне обновится)
    const proposed = known || friendsApi.newInviteCode();
    this.setState({ friendsModal: { kind: 'invite', code: proposed } });
    if (known) return;
    try {
      const { code } = await friendsApi.inviteCode(this.today(), proposed);
      const md = this.state.friendsModal;
      if (md && md.kind === 'invite' && code !== md.code) this.setState({ friendsModal: { ...md, code } });
      this.loadFriends(true);
    } catch (e) {
      this.setState({ friendsModal: null });
      this.showToast('Не получилось создать ссылку. Попробуйте ещё раз');
    }
  }

  inviteUrl() {
    const md = this.state.friendsModal;
    return md && md.code ? friendsApi.inviteLink(md.code) : '';
  }

  /** «Отправить в Telegram» — стандартное окно «Поделиться» */
  shareInvite() {
    const link = this.inviteUrl();
    if (!link) return;
    const text = 'Давай трекать кишечник вместе в rebutt: каждый день отмечаемся, видно только отметку и комфорт в %';
    const url = 'https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + encodeURIComponent(text);
    track('friends_invite_shared', { via: 'telegram' });
    if (isTelegram()) openTelegramLink(url, null, true);
    else window.open(url, '_blank', 'noopener');
  }

  copyInvite() {
    const link = this.inviteUrl();
    if (!link) return;
    track('friends_invite_shared', { via: 'copy' });
    const done = () => this.showToast('Ссылка скопирована');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, () => this.showToast(link));
    else this.showToast(link);
  }

  openFriend(id, source) {
    const m = this.friendsMembers().find((x) => x.id === id);
    if (!m) return;
    this.setState({ friendsModal: { kind: 'member', id }, friendsConfirm: false });
    track('friends_member_opened', { source, is_me: !!m.me });
  }

  openFriendsInfo(source) {
    this.setState({ friendsModal: { kind: 'info' } });
    track('friends_info_opened', { source });
  }

  closeFriendsModal() { this.setState({ friendsModal: null, friendsConfirm: false }); }

  async remindFriends(ids, source) {
    if (!ids || !ids.length) return;
    track('friends_remind_clicked', { source, count: ids.length });
    if (IS_DEMO) { this.showToast('Напомнили — бот написал в Telegram'); return; }
    try {
      const r = await friendsApi.remindFriends(this.today(), ids);
      this.showToast(r.sent ? 'Напомнили — бот написал в Telegram' : r.already ? 'Сегодня уже напоминали' : 'Бот пока не может написать — пусть друг откроет @' + BOT_USERNAME);
    } catch (e) {
      this.showToast('Не получилось напомнить. Попробуйте ещё раз');
    }
  }

  /** Убрать друга — со второго нажатия (первое просит подтвердить) */
  async removeFriendFromGroup(id) {
    if (!this.state.friendsConfirm) { this.setState({ friendsConfirm: true }); return; }
    track('friends_removed');
    this.closeFriendsModal();
    if (IS_DEMO) {
      const f = this.state.friends;
      this.setState({ friends: { ...f, members: f.members.filter((m) => m.id !== id) } });
      return;
    }
    try { this.applyFriends(await friendsApi.removeFriend(this.today(), id)); this.showToast('Убрали из трекинга'); }
    catch (e) { this.showToast('Не получилось убрать. Попробуйте ещё раз'); }
  }

  async leaveFriends() {
    if (!this.state.friendsConfirm) { this.setState({ friendsConfirm: true }); return; }
    track('friends_left');
    this.closeFriendsModal();
    if (IS_DEMO) { this.setState({ friends: { group: null, me: 'me', members: [] } }); return; }
    try { this.friendsWaitUntil = 0; this.applyFriends(await friendsApi.leaveFriends(this.today())); this.showToast('Вы вышли из группы'); }
    catch (e) { this.showToast('Не получилось выйти. Попробуйте ещё раз'); }
  }

  /** ‹ › в блоке друзей в Инсайтах: до 8 недель назад */
  shiftFriendsWeek(delta) {
    const w = this.state.friendsWeek + delta;
    if (w > 0 || w < -8) return;
    this.setState({ friendsWeek: w });
    track('friends_week_switched', { offset: w });
  }

  /** ‹ › в графике Инсайтов: по 7 дней, до 12 недель назад и не раньше начала дневника */
  shiftInsightsWeek(delta) {
    const w = this.state.insWeek + delta;
    if (w > 0 || w < -12) return;
    const since = (this.state.profile.since || '').slice(0, 10);
    if (delta < 0 && since && addDays(this.today(), 7 * w) < since) return;
    this.setState({ insWeek: w });
    track('insights_week_switched', { offset: w });
  }

  // ================= ИИ =================

  openAssistant(from) {
    this.setState({ assistant: true, sheetFull: false });
    track('assistant_opened', { from });
  }

  /** Крестик, тап по фону, «назад»: шторка уезжает вниз, потом убираем её из состояния */
  closeAssistant() {
    if (typeof document === 'undefined') { this.setState({ assistant: false }); return; }
    animateSheetClose(document.querySelector('.sheet[data-sheet="assistant"]'), () => this.setState({ assistant: false }));
  }

  attachChatImage(file) {
    let url = '';
    try { url = URL.createObjectURL(file); } catch (_) { return; }
    this.setState({ chatImage: url });
    track('assistant_image_attached', { file_type: file.type, size_kb: Math.round(file.size / 1024) });
  }

  removeChatImage() { this.setState({ chatImage: '' }); }

  /** Вопрос помощнику (можно с фото). Диалог сохраняется, пока открыто приложение. */
  async ask(question, source) {
    const s = this.state, image = s.chatImage;
    if ((!question && !image) || s.chatLoading) return;
    const history = s.chat.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    const chat = [...s.chat, { role: 'user', text: question, image }];
    this.setState({ chat, chatLoading: true, askText: '', chatImage: '' });
    track('ai_question_asked', { source, turn: chat.length, length: question.length, has_image: !!image });

    if (IS_DEMO) {
      const hit = Object.keys(DEMO_ANSWERS).find((k) => question.toLowerCase().includes(k));
      setTimeout(() => this.revealAnswer(hit ? DEMO_ANSWERS[hit] : DEMO_ANSWER_DEFAULT), 700);
      return;
    }
    const startedAt = Date.now();
    try {
      const img = image ? await compressImage(await (await fetch(image)).blob()) : undefined;
      const r = await askAI({ question, image: img, history, context: buildAiContext(s.profile, s.log, this.today()) });
      this.revealAnswer(r.answer || '');
      track('ai_answer_received', { source, latency_ms: Date.now() - startedAt, answer_length: (r.answer || '').length });
    } catch (e) {
      this.revealAnswer('Не получилось ответить: ' + String(e.message || e).slice(0, 160) + '. Попробуйте ещё раз чуть позже.');
      track('ai_answer_failed', { source, error: String(e.message || e).slice(0, 120) });
    }
  }

  /** Ответ появляется по предложению — чтобы было спокойно читать */
  revealAnswer(text) {
    const sentences = splitSentences(text);
    const msg = { role: 'ai', text, shown: sentences[0] || '' };
    this.setState({ chat: [...this.state.chat, msg], chatLoading: false });
    let i = 1;
    clearInterval(this.revealTimer);
    this.revealTimer = setInterval(() => {
      if (i >= sentences.length) { clearInterval(this.revealTimer); return; }
      i++;
      const chat = [...this.state.chat], last = chat[chat.length - 1];
      if (!last || last.text !== text) { clearInterval(this.revealTimer); return; }
      chat[chat.length - 1] = { ...last, shown: sentences.slice(0, i).join(' ') };
      this.setState({ chat });
    }, SENTENCE_DELAY_MS);
  }

  /** «Совет на сегодня» и «ИИ заметил». Кэшируется до изменения данных или до следующего дня. */
  scheduleTip() {
    if (IS_DEMO) return;
    clearTimeout(this.tipTimer);
    this.tipTimer = setTimeout(() => this.refreshTip(), TIP_DELAY_MS);
  }

  /**
   * Личный совет: сверяем последнюю запись с прошлыми (domain/personal-tip.js), ИИ пишет текст по проверенной карточке.
   * Данные не менялись — остаётся прежний. ИИ не ответил — показываем готовый текст той же карточки.
   */
  async refreshTip() {
    const s = this.state, k = this.today();
    if (s.booting || !s.profile.onboardedAt) return;
    const plan = tipPlan(s.log, k, s.profile, s.tipHistory);
    if (!plan.care && !plan.candidates.length) { this.tipRun = null; if (s.tip || s.tipLoading) this.setState({ tip: null, tipLoading: false }); return; }
    const key = tipKey(k, s.log, s.profile);
    if (this.tipRun === key || (s.tip && s.tip.key === key)) return;
    this.tipRun = key;
    const startedAt = Date.now();
    let ai = null;
    if (!plan.care) {
      this.setState({ tipLoading: true });
      try { ai = await getTip({ seen: plan.seen, candidates: plan.candidates, context: buildAiContext(s.profile, s.log, k) }); }
      catch (e) { track('tip_failed', { error: String(e.message || e).slice(0, 120) }); }
      if (this.tipRun !== key) return; // пока ждали, появилась новая запись
    }
    this.tipRun = null;
    const rows = tipRows(plan, ai), id = rows[rows.length - 1].id;
    // за день в истории один совет — последний: правки одной записи не расходуют запас
    const tipHistory = [...this.state.tipHistory.filter((h) => h.day !== k), { day: k, id }].slice(-60);
    const tip = { key, day: k, rows };
    writeTip({ tip, tipHistory });
    this.setState({ tip, tipHistory, tipLoading: false });
    track('tip_shown', { card: id, seen: plan.seen[0] ? plan.seen[0].id : null, by_ai: !!ai, care: !!plan.care, latency_ms: Date.now() - startedAt });
  }

  async refreshInsights() {
    const s = this.state;
    if (IS_DEMO || s.insightsLoading || !s.profile.onboardedAt) return;
    const ctx = buildAiContext(s.profile, s.log, this.today());
    if (!ctx.days.length) return;
    const hash = aiContextHash(ctx);
    if (s.insights && s.insights.hash === hash && s.insights.v === INSIGHTS_V) return;

    this.setState({ insightsLoading: true });
    const startedAt = Date.now();
    try {
      const r = await getInsights(ctx);
      const insights = { v: INSIGHTS_V, hash, date: ctx.today, tipTitle: r.tip_title, tipText: r.tip_text, tips: Array.isArray(r.tips) ? r.tips.filter(Boolean).slice(0, 2) : [], noticed: r.noticed };
      try { localStorage.setItem(LS_INSIGHTS, JSON.stringify(insights)); } catch (_) { /* кэш не обязателен */ }
      this.setState({ insights, insightsLoading: false });
      track('ai_insights_generated', { latency_ms: Date.now() - startedAt, days_count: ctx.days.length });
    } catch (e) {
      this.setState({ insightsLoading: false });
      track('ai_insights_failed', { error: String(e.message || e).slice(0, 120) });
    }
  }
}

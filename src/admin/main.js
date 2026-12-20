// Админка рассылок: /admin. Отдельная страница, с приложением общие только токены стилей и domain/notifications.js.
// Данные — POST /api/admin (api/admin.js). Экран целиком строится из state функцией render().
import '@fontsource/manrope/700.css';
import '@fontsource/onest/400.css';
import '@fontsource/onest/500.css';
import '@fontsource/onest/600.css';
import '../styles/tokens.css';
import './admin.css';
import { BODY_MAX, BUTTON_MAX, BUTTON_TARGETS, MISSING_TOKEN, TITLE_MAX, campaignError, renderBody } from '../domain/notifications.js';
import { BOT_USERNAME } from '../config.js';

const LS_SESSION = 'rebutt_admin_session';
const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const root = document.getElementById('admin');

let session = '';
try { session = localStorage.getItem(LS_SESSION) || ''; } catch (_) { /* хранилище недоступно — войти придётся заново */ }
const saveSession = (value) => {
  session = value;
  try { if (value) localStorage.setItem(LS_SESSION, value); else localStorage.removeItem(LS_SESSION); } catch (_) { /* то же */ }
};

const state = {
  screen: 'loading', // loading | login | campaigns | editor | accounts | broken
  loginError: '', loadError: '', campaigns: [], audience: 0, busy: '',
  draft: null, error: '', confirm: '',
  q: '', accounts: [], total: 0, searching: false, searchError: ''
};

// ---------- DOM ----------

/** h('button', { class, onclick }, дети…) — текст всегда через textContent, поэтому имена и ники безопасны */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}
const btn = (text, onclick, cls = '', props = {}) => h('button', { type: 'button', class: 'btn ' + cls, onclick, disabled: !!state.busy, ...props }, text);

let toastTimer;
function toast(text) {
  document.querySelector('.toast')?.remove();
  document.body.append(h('div', { class: 'toast', role: 'status' }, text));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => document.querySelector('.toast')?.remove(), 3500);
}

const plural = (n, one, few, many) => {
  const a = n % 10, b = n % 100;
  return n + ' ' + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many);
};
const people = (n) => plural(n, 'человеку', 'людям', 'людям');
const dateText = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

// ---------- сервер ----------

async function api(action, body) {
  let r, data;
  try {
    r = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: 'Bearer ' + session } : {}) },
      body: JSON.stringify({ action, ...body })
    });
    data = await r.json();
  } catch (_) { throw new Error('Нет связи с сервером. Попробуйте ещё раз'); }
  if (r.status === 401) { saveSession(''); Object.assign(state, { screen: 'login', loginError: data.error || '' }); render(); throw Object.assign(new Error(data.error), { handled: true }); }
  if (!r.ok) throw new Error(data.error || 'Ошибка сервера');
  return data;
}

async function loadCampaigns() {
  Object.assign(state, await api('state'));
}

/** Действие с блокировкой кнопок; ошибка — под формой или во всплывающей строке */
async function run(name, fn) {
  if (state.busy) return;
  state.busy = name; state.error = ''; render();
  let message = '';
  try { message = await fn(); } catch (e) {
    if (!e.handled) { if (state.screen === 'editor') state.error = e.message; else toast(e.message); }
  }
  state.busy = ''; render();
  if (message) toast(message);
}

async function start() {
  const link = location.hash.slice(1);
  if (link) history.replaceState(null, '', location.pathname + location.search); // токен не остаётся в адресе
  try {
    if (link) saveSession((await api('login', { token: link })).session);
    if (!session) { state.screen = 'login'; render(); return; }
    await loadCampaigns();
    state.screen = 'campaigns';
  } catch (e) {
    if (e.handled) return;
    Object.assign(state, { screen: 'broken', loadError: e.message });
  }
  render();
}

// ---------- рассылки ----------

const newDraft = (kind) => ({
  kind, id: kind === 'once' ? crypto.randomUUID() : '', title: '', body: '', send_time: '20:00', weekdays: [1, 2, 3, 4, 5, 6, 7], only_incomplete: false,
  button_text: 'Открыть rebutt', button_target: 'today', button_url: '',
  audience: 'all', picked: new Map()
});
function openEditor(draft) { Object.assign(state, { screen: 'editor', draft, error: '', confirm: '', q: '' }); render(); window.scrollTo(0, 0); search(); }
async function backToList() { Object.assign(state, { screen: 'campaigns', draft: null, error: '', confirm: '' }); render(); }

const daysText = (d) => (d.length === 7 ? 'Каждый день' : d.map((n) => DAYS[n - 1]).join(', '));

function campaignsView() {
  const recurring = state.campaigns.filter((c) => c.kind === 'recurring'), once = state.campaigns.filter((c) => c.kind === 'once');
  const toggle = (c) => run('toggle', async () => {
    await api('toggle', { id: c.id, active: !c.active });
    await loadCampaigns();
    return c.active ? 'Рассылка выключена' : 'Рассылка включена';
  });
  return [
    h('section', { class: 'section' },
      h('div', { class: 'head' }, h('h2', {}, 'Постоянные'), btn('Добавить', () => openEditor(newDraft('recurring')))),
      h('div', { class: 'list' }, recurring.length ? recurring.map((c) => h('div', { class: 'row' },
        h('button', { type: 'button', class: 'row-main', onclick: () => openEditor({ ...newDraft('recurring'), ...c, picked: new Map((c.recipients || []).map((id) => [id, null])) }) },
          h('div', { class: 'row-title' }, c.title),
          h('div', { class: 'muted' }, daysText(c.weekdays) + ' в ' + c.send_time + (c.audience === 'selected' ? ' · только выбранным, ' + c.recipients.length : '') + (c.sent ? ' · отправлено ' + c.sent : '') + (c.off ? ' · отключили ' + c.off : '') + (c.failed ? ' · не дошло ' + c.failed : ''))),
        h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(c.active), 'aria-label': 'Рассылка «' + c.title + '»', disabled: !!state.busy, onclick: () => toggle(c) }, h('i'))
      )) : h('div', { class: 'empty' }, 'Постоянных рассылок пока нет'))),
    h('section', { class: 'section' },
      h('div', { class: 'head' }, h('h2', {}, 'Разовые'), btn('Новая рассылка', () => openEditor(newDraft('once')), 'main')),
      h('div', { class: 'list' }, once.length ? once.map((c) => h('div', { class: 'row' },
        h('div', { class: 'row-main' },
          h('div', { class: 'row-title' }, c.title),
          h('div', { class: 'muted' }, dateText(c.created_at) + ' · ' + (c.audience === 'all' ? 'всем' : 'выбранным') + (c.failed ? ' · не дошло ' + c.failed : ''))),
        h('div', { class: 'state' }, c.queued ? 'Отправляется: ' + c.sent + ' из ' + (c.sent + c.queued + c.failed) : 'Отправлено ' + c.sent)
      )) : h('div', { class: 'empty' }, 'Вы ещё ничего не отправляли')))
  ];
}

function preview(d) {
  const key = (text, wide) => h('div', { class: 'key' + (wide ? ' wide' : '') }, text);
  const body = renderBody(d.body, { food: true });
  return h('aside', { class: 'preview', id: 'preview' },
    h('p', { class: 'muted' }, d.kind === 'recurring' ? 'Первое сообщение человеку' : 'Так увидит человек'),
    h('div', { class: 'bubble' }, h('b', {}, d.title.trim() || 'Заголовок'), body),
    h('div', { class: 'keys' },
      d.button_target !== 'none' && key(d.button_text.trim() || 'Кнопка', true),
      d.kind === 'recurring' && [key('Изменить время'), key('Отключить')]));
}
/** Печать не перерисовывает форму (иначе теряется курсор) — только предпросмотр */
const updatePreview = () => { document.getElementById('preview')?.replaceWith(preview(state.draft)); };

function editorView() {
  const d = state.draft, recurring = d.kind === 'recurring';
  const text = (key) => (e) => { d[key] = e.target.value; state.confirm = ''; updatePreview(); };
  const set = (patch) => { Object.assign(d, patch); state.confirm = ''; render(); };
  const button = () => ({ button_text: d.button_text, button_target: d.button_target, button_url: (d.button_url || '').trim() });
  const pickTarget = (e) => {
    const of = (id) => BUTTON_TARGETS.find((t) => t.id === id).text;
    const untouched = !d.button_text.trim() || BUTTON_TARGETS.some((t) => t.text === d.button_text); // свою подпись не трогаем
    set({ button_target: e.target.value, ...(untouched ? { button_text: of(e.target.value) } : {}) });
  };
  const payload = () => ({ id: d.id || undefined, kind: d.kind, title: d.title, body: d.body, send_time: d.send_time, weekdays: d.weekdays, only_incomplete: d.only_incomplete, audience: d.audience, recipients: [...d.picked.keys()], ...button() });
  const invalid = () => { state.error = campaignError({ ...payload(), title: d.title.trim() }); if (state.error) render(); return !!state.error; };

  const test = () => { if (!invalid()) run('test', async () => { await api('test', { campaign: payload() }); return 'Отправили вам в Telegram'; }); };
  const save = () => { if (!invalid()) run('save', async () => {
    await api('save', { campaign: payload() }); await loadCampaigns(); state.screen = 'campaigns'; state.draft = null;
    return 'Сохранено';
  }); };
  const ask = (what) => { if (what === 'remove' || !invalid()) {
    if (what === 'send' && d.audience === 'selected' && !d.picked.size) state.error = 'Выберите, кому отправить';
    else state.confirm = what;
    render();
  } };
  const send = () => run('send', async () => {
    await api('send', { id: d.id, title: d.title, body: d.body, ...button(), ...(d.audience === 'selected' ? { tgIds: [...d.picked.keys()] } : {}) });
    await loadCampaigns(); Object.assign(state, { screen: 'campaigns', draft: null, confirm: '' });
    return 'Рассылка отправлена';
  });
  const remove = () => run('remove', async () => {
    await api('remove', { id: d.id }); await loadCampaigns(); Object.assign(state, { screen: 'campaigns', draft: null, confirm: '' });
    return 'Рассылка удалена';
  });
  const count = d.audience === 'all' ? state.audience : d.picked.size;

  return [
    btn('← Все рассылки', backToList, 'text'),
    h('div', { class: 'head' }, h('h1', {}, recurring ? (d.id ? 'Постоянная рассылка' : 'Новая постоянная') : 'Разовая рассылка')),
    h('div', { class: 'editor' },
      h('div', { class: 'form' },
        h('div', { class: 'field' }, h('label', { for: 'title' }, 'Заголовок'),
          h('input', { id: 'title', class: 'input', value: d.title, maxlength: TITLE_MAX, oninput: text('title'), autocomplete: 'off' })),
        h('div', { class: 'field' }, h('label', { for: 'body' }, 'Подзаголовок'),
          h('textarea', { id: 'body', class: 'input', value: d.body, maxlength: BODY_MAX, oninput: text('body') }),
          recurring && h('p', { class: 'muted' }, MISSING_TOKEN + ' заменится на «Остались жидкость и стул.»')),
        h('div', { class: 'field' }, h('label', { for: 'target' }, 'Куда ведёт кнопка'),
          h('select', { id: 'target', class: 'input', onchange: pickTarget }, BUTTON_TARGETS.map((t) => h('option', { value: t.id, selected: t.id === d.button_target }, t.title)))),
        d.button_target === 'url' && h('div', { class: 'field' }, h('label', { for: 'url' }, 'Ссылка'),
          h('input', { id: 'url', type: 'url', class: 'input', value: d.button_url || '', placeholder: 'https://', maxlength: 500, oninput: text('button_url'), autocomplete: 'off' })),
        d.button_target !== 'none' && h('div', { class: 'field' }, h('label', { for: 'btnText' }, 'Текст кнопки'),
          h('input', { id: 'btnText', class: 'input', value: d.button_text, maxlength: BUTTON_MAX, oninput: text('button_text'), autocomplete: 'off' })),
        recurring && h('div', { class: 'field' }, h('label', { for: 'time' }, 'Время'),
          h('input', { id: 'time', type: 'time', class: 'input', value: d.send_time, oninput: text('send_time') }),
          h('p', { class: 'muted' }, 'По часовому поясу человека. Он может выбрать своё')),
        recurring && h('div', { class: 'field', role: 'group', 'aria-label': 'Дни' }, h('div', { class: 'legend' }, 'Дни'),
          h('div', { class: 'chips' }, DAYS.map((name, i) => {
            const n = i + 1, on = d.weekdays.includes(n);
            return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), onclick: () => set({ weekdays: on ? d.weekdays.filter((x) => x !== n) : [...d.weekdays, n].sort() }) }, name);
          }))),
        recurring && h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.only_incomplete, onchange: (e) => set({ only_incomplete: e.target.checked }) }), 'Не отправлять, если день уже записан'),
        h('div', { class: 'field', role: 'group', 'aria-label': 'Кому' }, h('div', { class: 'legend' }, 'Кому'),
          h('div', { class: 'chips' },
            h('button', { type: 'button', class: 'chip', 'aria-pressed': String(d.audience === 'all'), onclick: () => set({ audience: 'all' }) }, recurring ? 'Всем' : 'Всем, ' + state.audience),
            h('button', { type: 'button', class: 'chip', 'aria-pressed': String(d.audience === 'selected'), onclick: () => set({ audience: 'selected' }) }, d.picked.size ? 'Выбранным, ' + d.picked.size : 'Выбрать аккаунты')),
          !recurring && d.audience === 'all' && h('p', { class: 'muted' }, 'Кроме тех, кто отключил уведомления или заблокировал бота')),
        d.audience === 'selected' && h('div', { class: 'field' }, searchInput(), h('div', { id: 'results', class: 'list pick' }, pickRows())),
        state.error && h('p', { class: 'error', role: 'alert' }, state.error),
        state.confirm
          ? h('div', { class: 'actions' },
            state.confirm === 'send'
              ? btn(state.busy === 'send' ? 'Отправляем…' : 'Да, отправить ' + people(count), send, 'main')
              : btn('Да, удалить', remove, 'danger'),
            btn('Отмена', () => { state.confirm = ''; render(); }, 'text'))
          : h('div', { class: 'actions' },
            recurring ? btn(state.busy === 'save' ? 'Сохраняем…' : 'Сохранить', save, 'main') : btn('Отправить', () => ask('send'), 'main'),
            btn(state.busy === 'test' ? 'Отправляем…' : 'Прислать себе', test),
            recurring && d.id && btn('Удалить', () => ask('remove'), 'text danger'))),
      preview(d))
  ];
}

// ---------- аккаунты ----------

let searchTimer, searchNo = 0;
async function search() {
  const no = ++searchNo;
  state.searching = true; state.searchError = ''; renderResults();
  try {
    const data = await api('accounts', { q: state.q });
    if (no !== searchNo) return; // уже ищем другое
    Object.assign(state, data);
  } catch (e) { if (no !== searchNo) return; state.searchError = e.message; }
  state.searching = false; renderResults();
}
const searchInput = () => h('input', {
  class: 'input', type: 'search', placeholder: 'Telegram id или ник', 'aria-label': 'Поиск по Telegram id или нику', value: state.q, autocomplete: 'off',
  oninput: (e) => { state.q = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(search, 300); }
});
const nameOf = (a) => (a.username ? '@' + a.username : a.first_name || 'Без ника');
const infoOf = (a) => [a.username && a.first_name, 'id ' + a.tg_id].filter(Boolean).join(' · ');
const statusOf = (a) => (a.blocked_at ? 'Бот не может писать' : a.muted ? 'Уведомления отключены' : !a.user_id ? 'Не открывал приложение' : !a.onboarded ? 'Не закончил онбординг' : a.last_seen_at ? 'Последний вход ' + new Date(a.last_seen_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '');

const noRows = () => {
  if (state.searchError) return h('div', { class: 'empty' }, state.searchError);
  if (!state.accounts.length) return h('div', { class: 'empty' }, state.searching ? 'Ищем…' : 'Никого не нашли');
  return null;
};
const pickRows = () => noRows() || state.accounts.map((a) => h('label', { class: 'row' },
  h('input', { type: 'checkbox', checked: state.draft.picked.has(a.tg_id), disabled: !!a.blocked_at, onchange: (e) => {
    if (e.target.checked) state.draft.picked.set(a.tg_id, a); else state.draft.picked.delete(a.tg_id);
    state.confirm = ''; render();
  } }),
  h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, nameOf(a)), h('div', { class: 'muted' }, infoOf(a) + (a.blocked_at ? ' · бот не может писать' : '')))));
const accountRows = () => noRows() || state.accounts.map((a) => h('div', { class: 'row' },
  h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, nameOf(a)), h('div', { class: 'muted' }, infoOf(a))),
  h('div', { class: 'state' }, statusOf(a)),
  !a.blocked_at && btn('Написать', () => openEditor({ ...newDraft('once'), audience: 'selected', picked: new Map([[a.tg_id, a]]) }))));

/** Только список: поле поиска не трогаем, чтобы не терялся курсор */
function renderResults() {
  const el = document.getElementById('results');
  if (el) el.replaceChildren(...[state.screen === 'editor' ? pickRows() : accountRows()].flat());
  const count = document.getElementById('count');
  if (count) count.textContent = countText();
}
const countText = () => (state.total > state.accounts.length ? 'Показаны ' + state.accounts.length + ' из ' + state.total : state.total ? 'Всего ' + state.total : '');

const accountsView = () => h('section', { class: 'section accounts' },
  h('div', { class: 'head' }, h('h2', {}, 'Аккаунты'), h('p', { class: 'muted', id: 'count' }, countText())),
  h('div', { class: 'field' }, searchInput(), h('div', { id: 'results', class: 'list' }, accountRows())));

// ---------- экран ----------

function openTab(screen) {
  if (state.busy) return;
  Object.assign(state, { screen, draft: null, error: '', confirm: '', q: '' }); render();
  if (screen === 'accounts') search();
}

function render() {
  const focusId = document.activeElement && document.activeElement.id;
  if (state.screen === 'loading') { root.replaceChildren(); return; }
  if (state.screen === 'login' || state.screen === 'broken') {
    const broken = state.screen === 'broken';
    root.replaceChildren(h('main', { class: 'login' },
      h('img', { class: 'logo', src: '/brand/wordmark.svg', alt: 'rebutt' }),
      h('h1', {}, broken ? 'Не получилось загрузить' : 'Вход в админку'),
      h('p', {}, broken ? state.loadError : 'Напишите боту /admin. Он пришлёт ссылку для входа.'),
      !broken && state.loginError && h('p', { class: 'error' }, state.loginError),
      broken ? btn('Попробовать снова', start, 'main') : h('a', { class: 'btn main', href: 'https://t.me/' + BOT_USERNAME, target: '_blank', rel: 'noreferrer' }, 'Открыть бота')));
    return;
  }
  const tab = (name, text, on) => h('button', { type: 'button', class: 'tab', 'aria-current': on ? 'page' : null, onclick: () => openTab(name) }, text);
  root.replaceChildren(h('div', { class: 'wrap' },
    h('header', { class: 'top' },
      h('img', { class: 'logo', src: '/brand/wordmark.svg', alt: 'rebutt' }),
      h('nav', { class: 'tabs' }, tab('campaigns', 'Рассылки', state.screen !== 'accounts'), tab('accounts', 'Аккаунты', state.screen === 'accounts')),
      btn('Выйти', () => { saveSession(''); Object.assign(state, { screen: 'login', loginError: '' }); render(); }, 'text exit')),
    h('main', {}, state.screen === 'campaigns' ? campaignsView() : state.screen === 'accounts' ? accountsView() : editorView())));
  if (focusId) document.getElementById(focusId)?.focus();
}

start();

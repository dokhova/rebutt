// Отправка рассылок бота: кнопки, постоянные напоминания, очередь разовых. Вызывают api/notify.js (по расписанию), api/admin.js и api/bot.js.
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { dueDay, isDayComplete, isTime, renderBody, startParamOf, TIME_CHOICES, unansweredOf } from '../../src/domain/notifications.js';

const env = (k) => process.env[k] || process.env['VITE_' + k] || '';
const BOT_USERNAME = process.env.BOT_USERNAME || 'Rebutt_bot';
const PAGE = 1000;       // столько строк Supabase отдаёт за запрос
const IN_CHUNK = 100;    // id в одном фильтре — чтобы адрес запроса не стал слишком длинным
const BATCH = 20;        // сообщений в секунду (лимит Telegram — около 30)
export const ALLOWED_UPDATES = ['message', 'callback_query', 'my_chat_member'];

export const adminDb = () => (env('SUPABASE_URL') && process.env.SUPABASE_SECRET_KEY
  ? createClient(env('SUPABASE_URL'), process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null);

export async function tg(method, body) {
  try {
    const r = await fetch('https://api.telegram.org/bot' + process.env.TELEGRAM_BOT_TOKEN + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000)
    });
    return await r.json();
  } catch (e) { return { ok: false, description: String(e && e.message || e) }; }
}

/** Результат запроса Supabase или исключение: молча потерянная ошибка здесь — это лишние или пропавшие сообщения */
export const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Все строки запроса, страницами. make() строит запрос заново, порядок должен быть задан внутри */
export async function allRows(make) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = must(await make().range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
const rowsIn = async (ids, make) => (await Promise.all(chunks(ids, IN_CHUNK).map((part) => allRows(() => make(part))))).flat();

// ---------- сообщение ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const messageText = (title, body) => '<b>' + esc(title) + '</b>' + (body ? '\n' + esc(body) : '');

const openButton = (c) => ({
  text: c.button_text,
  url: c.button_target === 'url' ? c.button_url : 'https://t.me/' + BOT_USERNAME + '?startapp=' + startParamOf(c) + '&mode=fullscreen'
});
const cb = (text, action, id, arg) => ({ text, callback_data: [action, id, arg].filter(Boolean).join('|') });

/** view: plain — разовая; full — «Изменить время» и «Отключить»; short — «Настроить»; times — выбор времени; off — выключено */
export function keyboard(c, view, current) {
  const open = c.button_target === 'none' ? [] : [openButton(c)];
  const rows = {
    plain: [open],
    full: [open, [cb('Изменить время', 'time', c.id), cb('Отключить', 'off', c.id)]],
    short: [open, [cb('Настроить', 'set', c.id)]],
    times: [...chunks(TIME_CHOICES, 3).map((row) => row.map((t) => cb(t === current ? '✓ ' + t : t, 'at', c.id, t))), [cb('Назад', 'set', c.id)]],
    off: [open, [cb('Включить снова', 'on', c.id)]]
  }[view];
  return { inline_keyboard: rows.filter((row) => row.length) };
}

async function send(db, campaign, tgId, body, view) {
  const payload = { chat_id: tgId, text: messageText(campaign.title, body), parse_mode: 'HTML', reply_markup: keyboard(campaign, view) };
  let r = await tg('sendMessage', payload);
  const wait = r.parameters && r.parameters.retry_after;
  if (!r.ok && wait && wait <= 5) { await sleep(wait * 1000); r = await tg('sendMessage', payload); }
  if (!r.ok && (r.error_code === 403 || /chat not found/i.test(r.description || ''))) {
    await db.from('bot_users').update({ blocked_at: new Date().toISOString() }).eq('tg_id', tgId);
  }
  return r;
}

const finish = async (db, id, r) => must(await db.from('campaign_messages').update(r.ok
  ? { status: 'sent', sent_at: new Date().toISOString() }
  : { status: 'failed', error: String(r.description || 'ошибка').slice(0, 300) }).eq('id', id));

/** Проба себе: без журнала и счётчиков */
export const sendTest = (db, campaign, tgId) => send(db, campaign, tgId,
  renderBody(campaign.body, { food: true }), campaign.kind === 'once' || !campaign.id ? 'plain' : 'full');

/** Секрет вебхука — из токена бота, отдельная переменная не нужна */
export const webhookSecret = (token = process.env.TELEGRAM_BOT_TOKEN) => crypto.createHmac('sha256', token).update('rebutt-webhook').digest('hex').slice(0, 48);

/** Ник приходит при входе в приложение; у тех, кто давно не заходил, спрашиваем Telegram — по одному разу */
export async function fillUsernames(db) {
  const rows = must(await db.from('bot_users').select('tg_id').is('username_checked_at', null).limit(20));
  await Promise.all(rows.map(async ({ tg_id }) => {
    const r = await tg('getChat', { chat_id: tg_id });
    if (!r.ok && r.error_code !== 400 && r.error_code !== 403) return; // сбой связи — попробуем в следующий раз
    await db.from('bot_users').update({
      username_checked_at: new Date().toISOString(),
      ...(r.ok ? { username: r.result.username || null, first_name: r.result.first_name || null } : {})
    }).eq('tg_id', tg_id);
  }));
}

/** Включает приём нажатий на кнопки (раньше вебхук слал только сообщения). Адрес вебхука не меняется */
export async function ensureWebhook() {
  const info = await tg('getWebhookInfo', {});
  const url = info.ok && info.result.url;
  if (!url) return false;
  const have = info.result.allowed_updates || [];
  if (ALLOWED_UPDATES.every((u) => have.includes(u))) return true;
  return !!(await tg('setWebhook', { url, secret_token: webhookSecret(), allowed_updates: ALLOWED_UPDATES })).ok;
}

// ---------- разовые: очередь ----------

/** Отправляет очередь до deadline (мс). Что не успели — продолжит следующий запуск по расписанию */
export async function drainQueue(db, deadline) {
  let sent = 0, failed = 0;
  while (Date.now() < deadline) {
    const startedAt = Date.now();
    const next = must(await db.from('campaign_messages').select('id').eq('status', 'queued').order('id').limit(BATCH));
    if (!next.length) break;
    // забираем строки себе: два параллельных запуска не отправят одно и то же
    const mine = must(await db.from('campaign_messages').update({ status: 'sending' })
      .in('id', next.map((m) => m.id)).eq('status', 'queued').select('id, tg_id, day, campaigns(*), bot_users(user_id)'));
    const results = await Promise.all(mine.map(async (m) => {
      // постоянная попадает в очередь только как проба: показываем её как первое сообщение, с данными за сегодня
      const recurring = m.campaigns.kind === 'recurring', userId = m.bot_users && m.bot_users.user_id;
      const done = recurring && userId ? (await loggedDays(db, [{ user: { user_id: userId }, day: m.day }])).get(userId + '|' + m.day) : {};
      const r = await send(db, m.campaigns, m.tg_id, recurring ? renderBody(m.campaigns.body, done) : m.campaigns.body, recurring ? 'full' : 'plain');
      await finish(db, m.id, r);
      return r.ok;
    }));
    sent += results.filter(Boolean).length; failed += results.filter((x) => !x).length;
    if (next.length === BATCH) await sleep(Math.max(0, 1000 - (Date.now() - startedAt)));
  }
  return { sent, failed };
}

// ---------- постоянные ----------

/** Что отмечено за день: Map 'user_id|day' → { food, water, stool } */
async function loggedDays(db, due) {
  const out = new Map(due.map((d) => [d.user.user_id + '|' + d.day, { food: false, water: false, stool: false }]));
  const days = [...new Set(due.map((d) => d.day))];
  const ids = due.map((d) => d.user.user_id);
  const mark = (rows, key) => rows.forEach((r) => { const x = out.get(r.user_id + '|' + r.day); if (x) x[key] = true; });
  const [meals, water, gut] = await Promise.all([
    rowsIn(ids, (p) => db.from('meals').select('user_id, day').in('user_id', p).in('day', days).order('id')),
    rowsIn(ids, (p) => db.from('water_days').select('user_id, day').in('user_id', p).in('day', days).gt('ml', 0).order('user_id').order('day')),
    rowsIn(ids, (p) => db.from('gut_entries').select('user_id, day').in('user_id', p).in('day', days).not('stool', 'is', null).order('id'))
  ]);
  mark(meals, 'food'); mark(water, 'water'); mark(gut, 'stool');
  return out;
}

async function sendRecurring(db, campaign, { user, pref, day, done }) {
  // строка на (рассылка, человек, день) уникальна — она же защита от повторной отправки
  const { data: row, error } = await db.from('campaign_messages')
    .insert({ campaign_id: campaign.id, tg_id: user.tg_id, day, status: 'sending' }).select('id').single();
  if (error) { if (error.code === '23505') return null; throw new Error(error.message); }
  const first = !pref || !pref.sent_count;
  const r = await send(db, campaign, user.tg_id, renderBody(campaign.body, done), first ? 'full' : 'short');
  await finish(db, row.id, r);
  if (r.ok) {
    must(await db.from('campaign_prefs').upsert({
      campaign_id: campaign.id, tg_id: user.tg_id,
      sent_count: ((pref && pref.sent_count) || 0) + 1,
      unanswered: unansweredOf(pref, user) + 1,
      last_sent_at: new Date().toISOString()
    }));
  }
  return r.ok;
}

export async function runRecurring(db, deadline, now = new Date()) {
  const campaigns = must(await db.from('campaigns').select('*').eq('kind', 'recurring').eq('active', true).order('created_at'));
  const total = { sent: 0, failed: 0 };
  if (!campaigns.length) return total;
  const [users, onboarded] = await Promise.all([
    allRows(() => db.from('bot_users').select('*').is('blocked_at', null).not('user_id', 'is', null).order('tg_id')),
    allRows(() => db.from('profiles').select('id').not('onboarded_at', 'is', null).order('id'))
  ]);
  const ready = new Set(onboarded.map((p) => p.id));
  for (const campaign of campaigns) {
    const prefs = new Map((await allRows(() => db.from('campaign_prefs').select('*').eq('campaign_id', campaign.id).order('tg_id'))).map((p) => [p.tg_id, p]));
    // выбранным — только по списку; любое другое значение, кроме 'all', не отправляем никому
    const picked = new Set(campaign.audience === 'selected' ? campaign.recipients : []);
    let due = users.filter((u) => ready.has(u.user_id) && (campaign.audience === 'all' || picked.has(u.tg_id)))
      .map((user) => ({ user, pref: prefs.get(user.tg_id), day: dueDay(campaign, prefs.get(user.tg_id), user, now) }))
      .filter((d) => d.day);
    if (!due.length) continue;
    const logged = await loggedDays(db, due);
    due = due.map((d) => ({ ...d, done: logged.get(d.user.user_id + '|' + d.day) }))
      .filter((d) => !(campaign.only_incomplete && isDayComplete(d.done)));
    // уже отправленные сегодня отсеет уникальность строки в журнале
    for (const part of chunks(due, BATCH)) {
      if (Date.now() >= deadline) return total;
      const startedAt = Date.now();
      const results = await Promise.all(part.map((d) => sendRecurring(db, campaign, d)));
      total.sent += results.filter((x) => x === true).length;
      total.failed += results.filter((x) => x === false).length;
      if (part.length === BATCH && results.some((x) => x !== null)) await sleep(Math.max(0, 1000 - (Date.now() - startedAt)));
    }
  }
  return total;
}

// ---------- кнопки под сообщением ----------

export async function handleCallback(db, query) {
  const [action, id, arg] = String(query.data || '').split('|');
  const chat = query.message && query.message.chat;
  const answer = (text) => tg('answerCallbackQuery', { callback_query_id: query.id, ...(text ? { text } : {}) });
  if (!chat || !/^[0-9a-f-]{36}$/.test(id || '')) return answer();
  const tgId = query.from.id;
  const campaign = must(await db.from('campaigns').select('*').eq('id', id).maybeSingle());
  if (!campaign) return answer('Эта рассылка больше не приходит');
  const now = new Date().toISOString();
  const save = async (patch) => {
    must(await db.from('bot_users').upsert({ tg_id: tgId, last_seen_at: now, blocked_at: null }));
    must(await db.from('campaign_prefs').upsert({ campaign_id: id, tg_id: tgId, ...patch }));
  };
  const show = (view, current) => tg('editMessageReplyMarkup', { chat_id: chat.id, message_id: query.message.message_id, reply_markup: keyboard(campaign, view, current) });

  if (action === 'time') {
    const pref = must(await db.from('campaign_prefs').select('send_time').eq('campaign_id', id).eq('tg_id', tgId).maybeSingle());
    await show('times', (pref && pref.send_time) || campaign.send_time);
    return answer();
  }
  if (action === 'at' && isTime(arg)) {
    await save({ send_time: arg, time_changed_at: now, disabled_at: null });
    await show('full');
    return answer('Готово, напомним в ' + arg);
  }
  if (action === 'off') { await save({ disabled_at: now }); await show('off'); return answer('Уведомления отключены'); }
  if (action === 'on') { await save({ disabled_at: null, time_changed_at: now }); await show('full'); return answer('Уведомления включены'); }
  if (action === 'set') { await show('full'); return answer(); }
  return answer();
}

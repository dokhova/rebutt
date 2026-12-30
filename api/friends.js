// POST /api/friends { action, today, tz, ... } — трекинг с друзьями.
//   state                 → { group: null } | { group: { code }, me, members: [{ id, name, joinedDay, days }] }
//   invite                → { code }  — группа создаётся при первом «Позвать»
//   join   { code }       → state     — по ссылке t.me/<бот>?startapp=f_<code>; бот пишет остальным «… с вами»
//   remind { ids }        → { sent }  — бот пишет друзьям «отметься»; одному человеку — не чаще раза в день
//   remove { userId }     → state     — убрать друга из трекинга
//   leave                 → state     — выйти самому
//
// Друзья не видят записей друг друга: сервер читает записи участников (secret key) и отдаёт только
// «отметился ли за день» и комфорт кишечника за 7 дней (domain/score.js → weekComfort).
// Таблицы — supabase/migrations/20261206120000_friends.sql. Логика серии — src/domain/friends.js (считает клиент).
//
// Нужны: VITE_SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN (для сообщений бота).
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { addDays, keyOf } from '../src/domain/dates.js';
import { hasData, weekComfort } from '../src/domain/score.js';
import { FRIENDS_MAX, STREAK_HORIZON, daysFromLog, firstName } from '../src/domain/friends.js';

export const config = { maxDuration: 30 };

const env = (k) => process.env[k] || process.env['VITE_' + k] || '';
/** Сколько дней записей читаем: серия до STREAK_HORIZON дней + неделя для комфорта */
const HISTORY = STREAK_HORIZON + 10;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const fail = (status, message) => Object.assign(new Error(message), { status });

const newCode = () => Array.from(crypto.randomBytes(6), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

/** Ключ дня в часовом поясе пользователя: tz — смещение в минутах (-new Date().getTimezoneOffset()) */
const localKey = (iso, tz) => keyOf(new Date(new Date(iso).getTime() + (Number(tz) || 0) * 60000 + new Date().getTimezoneOffset() * 60000));

async function tg(method, body) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false };
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }).catch(() => null);
  return r ? r.json().catch(() => ({ ok: false })) : { ok: false };
}

const appUrl = (req) => (process.env.MINIAPP_URL || ('https://' + (req.headers['x-forwarded-host'] || req.headers.host))).replace(/\/+$/, '') + '/';

/** Сообщение от бота с кнопкой, открывающей приложение. Бот может писать только тем, кто нажимал /start или дал разрешение. */
// кнопка — прямая ссылка t.me/<бот>?startapp: так мини-апп открывается сразу на всю высоту, а не шторкой
const BOT_USERNAME = process.env.BOT_USERNAME || 'Rebutt_bot';
const openButton = (req) => (BOT_USERNAME
  ? { text: 'Открыть rebutt', url: 'https://t.me/' + BOT_USERNAME + '?startapp=bot_friends&mode=fullscreen' }
  : { text: 'Открыть rebutt', web_app: { url: appUrl(req) } });
const botMessage = (req, chatId, text) => (chatId
  ? tg('sendMessage', { chat_id: chatId, text, reply_markup: { inline_keyboard: [[openButton(req)]] } })
  : Promise.resolve({ ok: false }));

/** Пользователь по JWT Supabase (в Telegram его выдаёт /api/auth/telegram) */
async function currentUser(admin, req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) throw fail(401, 'Нет авторизации: откройте приложение через Telegram-бота');
  const { data, error } = await admin.auth.getUser(auth.slice(7));
  if (error || !data || !data.user) throw fail(401, 'Сессия недействительна, перезапустите приложение');
  return data.user;
}

async function myName(admin, user) {
  const { data } = await admin.from('profiles').select('name').eq('id', user.id).maybeSingle();
  const meta = user.user_metadata || {};
  return firstName((data && data.name) || meta.first_name || '');
}

const tgIdOf = (user) => {
  const meta = user.user_metadata || {};
  if (meta.telegram_id) return Number(meta.telegram_id);
  const m = /^tg(\d+)@/.exec(user.email || '');
  return m ? Number(m[1]) : null;
};

async function membership(admin, userId) {
  const { data } = await admin.from('friend_members').select('group_id').eq('user_id', userId).maybeSingle();
  return data ? data.group_id : null;
}

async function membersOf(admin, groupId) {
  const { data, error } = await admin.from('friend_members').select('user_id, name, tg_id, joined_at').eq('group_id', groupId).order('joined_at');
  if (error) throw fail(500, error.message);
  return data || [];
}

/** Убирает человека из группы; пустую группу удаляет */
async function removeMember(admin, userId) {
  const groupId = await membership(admin, userId);
  if (!groupId) return;
  await admin.from('friend_members').delete().eq('user_id', userId);
  const rest = await membersOf(admin, groupId);
  if (!rest.length) await admin.from('friend_groups').delete().eq('id', groupId);
}

/** Записи участников → дни { m, c } (без самих записей) */
async function daysOf(admin, ids, todayK) {
  const from = addDays(todayK, -HISTORY);
  const [gut, meals, water] = await Promise.all([
    admin.from('gut_entries').select('user_id, day, stool, bristol_type, symptoms').in('user_id', ids).gte('day', from),
    admin.from('meals').select('user_id, day').in('user_id', ids).gte('day', from),
    admin.from('water_days').select('user_id, day, ml').in('user_id', ids).gte('day', from)
  ]);
  const logs = Object.fromEntries(ids.map((id) => [id, {}]));
  const day = (u, k) => (logs[u][k] = logs[u][k] || { gut: [], meals: [], period: false, water: 0 });
  for (const g of gut.data || []) {
    day(g.user_id, g.day).gut.push({ type: g.stool === 'had' ? (g.bristol_type || 4) : g.stool === 'none' ? 0 : -1, sym: g.symptoms || [] });
  }
  for (const m of meals.data || []) day(m.user_id, m.day).meals.push({});
  for (const w of water.data || []) day(w.user_id, w.day).water = w.ml || 0;
  const fromK = addDays(todayK, -STREAK_HORIZON - 7);
  return Object.fromEntries(ids.map((id) => [id, daysFromLog(logs[id], fromK, todayK, { hasData, weekComfort, addDays })]));
}

async function state(admin, user, todayK, tz) {
  const groupId = await membership(admin, user.id);
  if (!groupId) return { group: null, me: user.id, members: [] };
  const [{ data: group }, rows] = await Promise.all([
    admin.from('friend_groups').select('code').eq('id', groupId).maybeSingle(),
    membersOf(admin, groupId)
  ]);
  const days = await daysOf(admin, rows.map((r) => r.user_id), todayK);
  return {
    group: { code: group ? group.code : '' },
    me: user.id,
    members: rows.map((r) => ({ id: r.user_id, name: firstName(r.name), me: r.user_id === user.id, joinedDay: localKey(r.joined_at, tz), days: days[r.user_id] || {} }))
  };
}

/** Своя группа: есть — её код, нет — создаём, человек становится первым участником */
/** Код, предложенный приложением (чтобы ссылка показалась сразу): 6 символов из CODE_ALPHABET */
const validCode = (c) => typeof c === 'string' && c.length === 6 && [...c].every((ch) => CODE_ALPHABET.includes(ch));

async function invite(admin, user, proposed) {
  const groupId = await membership(admin, user.id);
  if (groupId) {
    const { data } = await admin.from('friend_groups').select('code').eq('id', groupId).maybeSingle();
    if (data) return { code: data.code };
  }
  for (let i = 0; i < 5; i++) {
    const code = i === 0 && validCode(proposed) ? proposed : newCode();
    const { data, error } = await admin.from('friend_groups').insert({ code, created_by: user.id }).select('id').single();
    if (error) { if (/duplicate|unique/i.test(error.message)) continue; throw fail(500, error.message); }
    const ins = await admin.from('friend_members').insert({ user_id: user.id, group_id: data.id, name: await myName(admin, user), tg_id: tgIdOf(user) });
    if (ins.error) throw fail(500, ins.error.message);
    return { code };
  }
  throw fail(500, 'Не получилось создать приглашение');
}

/** → рассылка бота (Promise) — ждём её вместе с ответом, а не до него; null — уже в группе */
async function join(admin, req, user, code) {
  const { data: group } = await admin.from('friend_groups').select('id').eq('code', String(code || '').toUpperCase()).maybeSingle();
  if (!group) throw fail(404, 'Приглашение не найдено — попросите прислать новую ссылку');
  const current = await membership(admin, user.id);
  if (current === group.id) return { notify: null };
  const rows = await membersOf(admin, group.id);
  if (rows.length >= FRIENDS_MAX + 1) throw fail(409, 'В этой группе уже 5 человек — больше не помещается');
  if (current) await removeMember(admin, user.id); // была своя группа — переходим в новую
  const name = await myName(admin, user);
  const ins = await admin.from('friend_members').insert({ user_id: user.id, group_id: group.id, name, tg_id: tgIdOf(user) });
  if (ins.error) throw fail(500, ins.error.message);
  // остальным — «Олег теперь с вами», новичку — с кем он
  const messages = rows.map((r) => botMessage(req, r.tg_id, name + ' теперь трекает с вами в rebutt. Отмечайтесь каждый день — серия растёт, когда отметились все.'));
  const names = rows.map((r) => firstName(r.name));
  messages.push(botMessage(req, tgIdOf(user), 'Ты трекаешь вместе с ' + names.join(', ') + '. Друзья видят только, отметился ли ты за день, и комфорт кишечника в процентах.'));
  return { notify: Promise.all(messages) };
}

async function remind(admin, req, user, ids, todayK) {
  const groupId = await membership(admin, user.id);
  if (!groupId) throw fail(400, 'Вы ещё не трекаете с друзьями');
  const rows = await membersOf(admin, groupId);
  const name = await myName(admin, user);
  let sent = 0, already = 0;
  for (const r of rows) {
    if (r.user_id === user.id || !(ids || []).includes(r.user_id)) continue;
    const { error } = await admin.from('friend_nudges').insert({ from_user: user.id, to_user: r.user_id, day: todayK });
    if (error) { already++; continue; } // уже напоминали сегодня
    const res = await botMessage(req, r.tg_id, name + ' напоминает: отметься сегодня в rebutt — серия идёт, пока отмечаются все.');
    if (res.ok) sent++;
  }
  return { sent, already };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const url = env('SUPABASE_URL'), secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return res.status(500).json({ error: 'Друзья не настроены: нужен SUPABASE_SECRET_KEY' });
  try {
    const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const user = await currentUser(admin, req);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const todayK = /^\d{4}-\d{2}-\d{2}$/.test(body.today || '') ? body.today : keyOf(new Date());
    const tz = Number(body.tz) || 0;
    let out;
    switch (body.action) {
      case 'state': out = await state(admin, user, todayK, tz); break;
      case 'invite': out = await invite(admin, user, body.code); break;
      case 'join': {
        const { notify } = await join(admin, req, user, body.code);
        [out] = await Promise.all([state(admin, user, todayK, tz), notify]); break;
      }
      case 'remind': out = await remind(admin, req, user, body.ids, todayK); break;
      case 'remove': {
        const mine = await membership(admin, user.id), theirs = await membership(admin, body.userId);
        if (!mine || mine !== theirs || body.userId === user.id) throw fail(400, 'Этого человека нет в вашей группе');
        await removeMember(admin, body.userId);
        out = await state(admin, user, todayK, tz); break;
      }
      case 'leave': await removeMember(admin, user.id); out = await state(admin, user, todayK, tz); break;
      default: throw fail(400, 'Неизвестное действие');
    }
    res.status(200).json(out);
  } catch (e) {
    console.error('[friends]', e.message);
    res.status(e.status || 500).json({ error: e.message || 'Ошибка сервера' });
  }
}

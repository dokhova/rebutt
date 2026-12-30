// Приветствие бота: видео, текст и кнопка «Старт». Отправляют api/bot.js (на /start) и api/auth/telegram.js
// (открыли приложение прямой ссылкой, без /start, и разрешили боту писать — иначе чата с ботом у человека не будет).
import { createClient } from '@supabase/supabase-js';

const WELCOME = [
  '<b>Добро пожаловать в rebutt!</b>',
  '',
  'О кишечнике принято молчать. Мы предпочитаем его понимать.',
  'Ведь он влияет на энергию, кожу, настроение и лёгкость каждый день. Пора узнать его лучше.',
  '',
  'За 14 дней ты увидишь, как твой организм реагирует на питание, стресс и цикл. Без догадок и общих советов, только твои данные.'
].join('\n');

const START_BUTTON = 'Старт';
const MENU_BUTTON = 'Открыть';
const WELCOME_VIDEO = '/bot/welcome-loop.mp4';
const WELCOME_PHOTO = '/bot/welcome-3.jpg';
/** Ключ в bot_settings: file_id привязан к файлу — поменяли файл, меняем и ключ */
const VIDEO_KEY = 'welcome_animation:' + WELCOME_VIDEO;

// ---------- file_id видео: по нему Telegram показывает его сразу, по ссылке — каждый раз скачивает ----------
// Храним в памяти функции (пока она «тёплая») и в Supabase (таблица bot_settings), чтобы переживать перезапуски.
let videoId = '';
const env = (k) => process.env[k] || process.env['VITE_' + k] || '';
const db = () => (env('SUPABASE_URL') && process.env.SUPABASE_SECRET_KEY
  ? createClient(env('SUPABASE_URL'), process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null);

async function readVideoId() {
  if (videoId) return videoId;
  try {
    const c = db(); if (!c) return '';
    const { data } = await c.from('bot_settings').select('value').eq('key', VIDEO_KEY).maybeSingle();
    videoId = (data && data.value) || '';
  } catch (_) { /* таблицы нет — отправим по ссылке */ }
  return videoId;
}

async function saveVideoId(id) {
  videoId = id;
  try { const c = db(); if (c) {
    const { error } = await c.from('bot_settings').upsert({ key: VIDEO_KEY, value: id, updated_at: new Date().toISOString() });
    if (error) console.error('bot: file_id не сохранён', error.message);
  } } catch (e) { console.error('bot: file_id не сохранён', e); }
}

/** Адрес мини-аппа для кнопки «Старт». MINIAPP_URL — если приложение открывают с другого адреса,
 *  например с *.vercel.app (свой домен на Vercel из России часто не грузится без VPN). Иначе — домен этой функции. */
const miniAppUrl = (req) => (process.env.MINIAPP_URL || origin(req)).replace(/\/+$/, '') + '/';
/**
 * «Старт» ведёт по прямой ссылке t.me/<бот>?startapp — так Telegram открывает главное мини-приложение сразу
 * на всю высоту. Кнопка web_app внутри сообщения открывает его шторкой на полэкрана (на iOS — не всегда раскрывается).
 */
const BOT_USERNAME = process.env.BOT_USERNAME || 'Rebutt_bot';
const appLink = (from) => 'https://t.me/' + BOT_USERNAME + '?startapp=' + from + '&mode=fullscreen';
const startButton = (req, from) => (BOT_USERNAME
  ? { text: START_BUTTON, url: appLink(from) }
  : { text: START_BUTTON, web_app: { url: miniAppUrl(req) } });

/**
 * Кнопка меню слева от поля ввода. Из BotFather она открывает адрес приложения напрямую — без режима, шторкой.
 * Bot API разрешает вместо адреса ссылку t.me на мини-апп бота: тогда Telegram открывает его как по этой ссылке,
 * то есть с mode=fullscreen. Ставим для чата, где нажали /start; общая кнопка в BotFather не меняется.
 */
export const menuButton = () => ({ type: 'web_app', text: MENU_BUTTON, web_app: { url: appLink('menu') } });

/** https://www.rebutt.app — адрес, на котором открыли функцию */
export function origin(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return 'https://' + host;
}

export async function tg(token, method, body) {
  const r = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return r.json().catch(() => ({ ok: false, description: 'HTTP ' + r.status }));
}

/** Загружает видео в Telegram файлом: быстрее, чем ждать, пока Telegram сам скачает его по ссылке */
async function uploadVideo(token, url, fields) {
  const file = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!file.ok) return { ok: false, description: 'video HTTP ' + file.status };
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  form.append('animation', new Blob([await file.arrayBuffer()], { type: 'video/mp4' }), 'rebutt.mp4');
  const r = await fetch('https://api.telegram.org/bot' + token + '/sendAnimation', { method: 'POST', body: form, signal: AbortSignal.timeout(15000) });
  return r.json().catch(() => ({ ok: false, description: 'HTTP ' + r.status }));
}

/** Отправляет приветствие. true — сообщение дошло, чат с ботом у человека есть */
export async function sendWelcome(token, req, chatId, from = 'bot_start') {
  const app = origin(req);
  const message = { chat_id: chatId, caption: WELCOME, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[startButton(req, from)]] } };
  const videoFields = { ...message, width: 1280, height: 720, duration: 12 };
  const startedAt = Date.now();
  if (BOT_USERNAME) {
    const menu = await tg(token, 'setChatMenuButton', { chat_id: chatId, menu_button: menuButton() });
    if (!menu.ok) console.error('bot: кнопка меню не обновлена', menu.description);
  }
  // пока видео идёт, в чате виден статус отправки
  await tg(token, 'sendChatAction', { chat_id: chatId, action: 'upload_video' });
  const cached = await readVideoId();
  let result = cached ? await tg(token, 'sendAnimation', { ...videoFields, animation: cached }) : { ok: false };
  if (!result.ok) {
    result = await uploadVideo(token, app + WELCOME_VIDEO, videoFields).catch((e) => ({ ok: false, description: String(e) }));
    const video = result.ok && result.result && result.result.animation;
    if (video && video.file_id) await saveVideoId(video.file_id);
  }
  console.log('bot welcome', { from, cached: !!cached, ok: !!result.ok, ms: Date.now() - startedAt, error: result.ok ? undefined : result.description });
  // видео не отправилось — шлём картинку
  if (!result.ok) result = await tg(token, 'sendPhoto', { ...message, photo: app + WELCOME_PHOTO });
  // и она не загрузилась — шлём хотя бы текст с кнопкой
  if (!result.ok) result = await tg(token, 'sendMessage', { chat_id: chatId, text: WELCOME, parse_mode: 'HTML', reply_markup: message.reply_markup });
  return !!result.ok;
}

/** Отмечает, что приветствие уже было: второй раз после онбординга не шлём */
export async function markWelcomed(db, tgId) {
  if (!db) return;
  const { error } = await db.from('bot_users').update({ welcomed_at: new Date().toISOString() }).eq('tg_id', tgId);
  if (error) console.error('bot: welcomed_at не сохранён', error.message);
}

/** Приветствие тем, кто пришёл без /start: один раз. Строку занимаем до отправки, чтобы два запроса подряд не прислали два сообщения */
export async function welcomeOnce(db, token, req, tgId) {
  const { data, error } = await db.from('bot_users').update({ welcomed_at: new Date().toISOString() })
    .eq('tg_id', tgId).is('welcomed_at', null).select('tg_id');
  if (error) { console.error('bot: welcomed_at', error.message); return false; }
  if (!data.length) return false;
  const sent = await sendWelcome(token, req, tgId, 'bot_welcome').catch(() => false);
  // дошло — значит, писать можно; не дошло — попробуем в следующий раз
  const { error: e2 } = await db.from('bot_users').update(sent ? { blocked_at: null } : { welcomed_at: null }).eq('tg_id', tgId);
  if (e2) console.error('bot: welcomed_at', e2.message);
  return sent;
}

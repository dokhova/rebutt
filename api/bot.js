// Бот Telegram: вебхук. На /start присылает приветствие — зацикленное видео public/bot/welcome-loop.mp4 с текстом (дальше — по file_id из bot_settings, без повторной загрузки)
// и кнопку «Старт», которая открывает мини-апп. На /admin администратору — ссылка в админку (api/_lib/admin-auth.js).
// Нажатия «Изменить время» / «Отключить» под рассылками — api/_lib/notify.js. Остальные сообщения игнорируем.
//
// POST /api/bot — сюда Telegram шлёт обновления. Проверяем заголовок X-Telegram-Bot-Api-Secret-Token.
// GET  /api/bot?setup=<TELEGRAM_BOT_TOKEN> — один раз: подключает вебхук к этому адресу (открыть в браузере).
//
// Нужна переменная окружения TELEGRAM_BOT_TOKEN (уже есть — для входа по Telegram). MINIAPP_URL — по желанию (см. miniAppUrl).
// Текст приветствия — WELCOME в api/_lib/welcome.js, видео — public/bot/welcome-loop.mp4 (без звука: так Telegram сам зацикливает его как GIF),
// запасная картинка, если видео не отправилось, — public/bot/welcome-3.jpg.
import crypto from 'node:crypto';
import { ALLOWED_UPDATES, adminDb, handleCallback, must, webhookSecret } from './_lib/notify.js';
import { isAdmin, issueToken } from './_lib/admin-auth.js';
import { markWelcomed, origin, sendWelcome, tg } from './_lib/welcome.js';

export const config = { maxDuration: 30 };

const sameString = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Запоминаем, кому бот может писать. Ошибка базы не должна мешать приветствию */
async function rememberUser(from) {
  try {
    const c = adminDb(), now = new Date().toISOString();
    if (c) must(await c.from('bot_users').upsert({
      tg_id: from.id, username: from.username || null, first_name: from.first_name || null, username_checked_at: now, blocked_at: null
    }));
  } catch (e) { console.error('bot: пользователь не сохранён', e.message); }
}

/** Бота заблокировали или разблокировали */
async function memberChanged(change) {
  const c = adminDb();
  if (!c || change.chat.type !== 'private') return;
  const blocked = change.new_chat_member.status === 'kicked';
  must(await c.from('bot_users').update({ blocked_at: blocked ? new Date().toISOString() : null }).eq('tg_id', change.chat.id));
}

async function sendAdminLink(token, req, msg) {
  const c = adminDb();
  if (!c || msg.chat.type !== 'private' || !(await isAdmin(c, msg.from))) return;
  await tg(token, 'sendMessage', {
    chat_id: msg.chat.id,
    text: 'Вход в админку. Ссылка работает 10 минут, никому её не пересылайте.',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть админку', url: origin(req) + '/admin#' + issueToken('link', msg.from.id) }]] }
  });
}

export default async function handler(req, res) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return res.status(500).json({ error: 'Нет TELEGRAM_BOT_TOKEN' });
  res.setHeader('Cache-Control', 'no-store');

  // ---------- подключение вебхука (один раз) ----------
  if (req.method === 'GET') {
    if (!req.query || !req.query.setup || !sameString(req.query.setup, token)) return res.status(404).json({ error: 'Not found' });
    const result = await tg(token, 'setWebhook', {
      url: origin(req) + '/api/bot',
      secret_token: webhookSecret(token),
      allowed_updates: ALLOWED_UPDATES,
      drop_pending_updates: true
    });
    return res.status(result.ok ? 200 : 500).json({ webhook: origin(req) + '/api/bot', ok: !!result.ok, telegram: result.description || '' });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!sameString(req.headers['x-telegram-bot-api-secret-token'] || '', webhookSecret(token))) return res.status(401).end();

  const update = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const msg = update.message;
  const text = (msg && msg.text) || '';

  try {
    if (update.callback_query) {
      const c = adminDb();
      if (c) await handleCallback(c, update.callback_query);
    } else if (update.my_chat_member) await memberChanged(update.my_chat_member);
    else if (msg && msg.chat && msg.from && /^\/admin(\s|@|$)/.test(text)) await sendAdminLink(token, req, msg);
    else if (msg && msg.chat && /^\/start(\s|@|$)/.test(text)) {
      if (msg.from && msg.chat.type === 'private') await rememberUser(msg.from);
      const sent = await sendWelcome(token, req, msg.chat.id);
      if (sent && msg.chat.type === 'private') await markWelcomed(adminDb(), msg.chat.id);
    }
  } catch (e) {
    console.error('bot', e);
  }
  // Telegram ждёт 200, иначе будет повторять обновление
  return res.status(200).json({ ok: true });
}

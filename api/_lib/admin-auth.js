// Вход в админку без пароля: бот на /admin присылает администратору ссылку с подписанным токеном (10 минут),
// страница меняет её на сессию (7 дней). Подпись — HMAC ключом из токена бота, отдельный секрет не нужен.
// Администраторы — Telegram id в bot_settings.admin_tg_ids (через запятую). Список проверяется на каждый запрос.
import crypto from 'node:crypto';
import { must } from './notify.js';

const ADMINS_KEY = 'admin_tg_ids';
/** Пока список пуст, первым администратором становится владелец этого ника; дальше важен только id */
const OWNER_USERNAME = 'the_dokhova';
const TTL_MS = { link: 10 * 60 * 1000, session: 7 * 24 * 60 * 60 * 1000 };

const sign = (data) => crypto.createHmac('sha256', String(process.env.TELEGRAM_BOT_TOKEN)).update('rebutt-admin:' + data).digest('base64url');

export function issueToken(kind, id, now = Date.now()) {
  const data = Buffer.from(JSON.stringify({ kind, id, exp: now + TTL_MS[kind] })).toString('base64url');
  return data + '.' + sign(data);
}

/** id администратора или null */
export function readToken(kind, token, now = Date.now()) {
  const [data, mac] = String(token || '').split('.');
  if (!data || !mac) return null;
  const a = Buffer.from(sign(data)), b = Buffer.from(mac);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, 'base64url').toString());
    return p.kind === kind && p.exp > now ? Number(p.id) : null;
  } catch (_) { return null; }
}

export async function isAdmin(db, from) {
  const row = must(await db.from('bot_settings').select('value').eq('key', ADMINS_KEY).maybeSingle());
  const ids = String((row && row.value) || '').split(',').map((x) => Number(x.trim())).filter(Boolean);
  if (ids.length) return ids.includes(Number(from.id));
  if (String(from.username || '').toLowerCase() !== OWNER_USERNAME) return false;
  must(await db.from('bot_settings').insert({ key: ADMINS_KEY, value: String(from.id) }));
  return true;
}

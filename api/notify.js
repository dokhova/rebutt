// POST /api/notify — раз в 5 минут вызывает Supabase (pg_cron, supabase/migrations/20261219160100_notifications_cron.sql).
// Отправляет постоянные рассылки, время которых подошло, и очередь разовых. Доступ — по секрету из bot_settings.cron_secret.
import crypto from 'node:crypto';
import { adminDb, drainQueue, ensureWebhook, fillUsernames, must, runRecurring } from './_lib/notify.js';

export const config = { maxDuration: 60 };
const WORK_MS = 45000;

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const db = adminDb();
  if (!db || !process.env.TELEGRAM_BOT_TOKEN) return res.status(500).json({ error: 'Нужны SUPABASE_SECRET_KEY и TELEGRAM_BOT_TOKEN' });
  try {
    const secret = must(await db.from('bot_settings').select('value').eq('key', 'cron_secret').maybeSingle());
    if (!secret || !same(req.headers.authorization || '', 'Bearer ' + secret.value)) return res.status(401).json({ error: 'Нет доступа' });
    await Promise.all([ensureWebhook(), fillUsernames(db)]);
    const deadline = Date.now() + WORK_MS;
    const recurring = await runRecurring(db, deadline);
    const once = await drainQueue(db, deadline);
    if (recurring.sent || recurring.failed || once.sent || once.failed) console.log('[notify]', { recurring, once });
    return res.status(200).json({ recurring, once });
  } catch (e) {
    console.error('[notify]', e.message);
    return res.status(500).json({ error: 'Ошибка сервера' });
  }
}

// POST /api/tribute-webhook — сюда Tribute шлёт события об оплате «rebutt — 30 дней».
//   newDigitalProduct    → +30 дней доступа (от текущего срока, если он ещё не истёк)
//   digitalProductRefund → эти 30 дней забираем
// Остальные события (подписки на каналы, донаты) отвечаем 200 и пропускаем.
//
// Доступ хранится по Telegram ID (таблица premium): покупатель может оплатить раньше, чем впервые откроет приложение.
// Каждое событие пишется в tribute_events; повторная доставка того же события (Tribute повторяет при ошибке) не засчитывается.
// Таблицы — supabase/migrations/20261213180000_premium.sql.
//
// Настройка в Tribute: Settings → API Keys → Generate New Key; Webhook URL — https://www.rebutt.app/api/tribute-webhook
// Нужны: TRIBUTE_API_KEY (тот самый ключ), VITE_SUPABASE_URL, SUPABASE_SECRET_KEY.
// TRIBUTE_PRODUCT_IDS — по желанию: id товаров через запятую, которые дают доступ (иначе — любой цифровой товар).
import { createClient } from '@supabase/supabase-js';
import { verifySignature, parseEvent, extendUntil, shrinkUntil } from './_lib/tribute.js';

// тело нужно как есть — подпись считается от сырых байтов
export const config = { api: { bodyParser: false }, maxDuration: 30 };

const env = (k) => process.env[k] || process.env['VITE_' + k] || '';

async function rawBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (!req.readableEnded) {
    const chunks = [];
    for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
    if (chunks.length) return Buffer.concat(chunks).toString('utf8');
  }
  // тело уже разобрано платформой — подпись может не совпасть из-за пробелов
  return req.body ? JSON.stringify(req.body) : '';
}

const allowedProduct = (productId) => {
  const list = (process.env.TRIBUTE_PRODUCT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return !list.length || list.includes(productId);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const apiKey = process.env.TRIBUTE_API_KEY, url = env('SUPABASE_URL'), secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!apiKey || !url || !secretKey) {
    console.error('[tribute] не настроено: нужны TRIBUTE_API_KEY, VITE_SUPABASE_URL, SUPABASE_SECRET_KEY');
    return res.status(500).json({ error: 'Not configured' });
  }

  const body = await rawBody(req);
  if (!verifySignature(body, req.headers['trbt-signature'], apiKey)) {
    console.error('[tribute] подпись не совпала', { hasSignature: !!req.headers['trbt-signature'], length: body.length });
    return res.status(401).json({ error: 'Bad signature' });
  }

  let event;
  try { event = JSON.parse(body); } catch (_) { return res.status(400).json({ error: 'Bad JSON' }); }
  const ev = parseEvent(event);
  console.log('[tribute]', event.name, { tgId: ev.tgId, productId: ev.productId, amount: ev.amount, currency: ev.currency });

  if (ev.kind === 'other') return res.status(200).json({ ok: true, ignored: event.name || '' });
  if (!ev.tgId) return res.status(200).json({ ok: true, ignored: 'no telegram_user_id' });
  if (!allowedProduct(ev.productId)) return res.status(200).json({ ok: true, ignored: 'product ' + ev.productId });

  const db = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    // журнал событий: повтор того же события упрётся в primary key
    const logged = await db.from('tribute_events').insert({
      event_key: ev.eventKey, kind: ev.kind, tg_id: ev.tgId, product_id: ev.productId,
      amount: ev.amount, currency: ev.currency, payload: event
    });
    if (logged.error) {
      if (logged.error.code === '23505') return res.status(200).json({ ok: true, duplicate: true });
      throw logged.error;
    }

    const { data: cur, error: readErr } = await db.from('premium').select('premium_until').eq('tg_id', ev.tgId).maybeSingle();
    if (readErr) throw readErr;
    const until = ev.kind === 'purchase'
      ? extendUntil(cur && cur.premium_until)
      : shrinkUntil(cur && cur.premium_until);
    const { error: saveErr } = await db.from('premium').upsert({ tg_id: ev.tgId, premium_until: until, updated_at: new Date().toISOString() });
    if (saveErr) throw saveErr;

    return res.status(200).json({ ok: true, premium_until: until });
  } catch (e) {
    // убираем запись из журнала, чтобы повторная доставка Tribute прошла заново
    await db.from('tribute_events').delete().eq('event_key', ev.eventKey).then(() => {}, () => {});
    console.error('[tribute] ошибка', e.message || e);
    return res.status(500).json({ error: 'Server error' });
  }
}

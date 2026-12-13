// Tribute (@tribute): проверка подписи вебхука и разбор событий о покупке.
// https://wiki.tribute.tg/for-content-creators/api-documentation/webhooks
// Подпись — заголовок trbt-signature: HMAC-SHA256 тела запроса, ключ — API-ключ из Tribute (Settings → API Keys).
import crypto from 'node:crypto';

/** Сколько дней доступа даёт одна покупка */
export const ACCESS_DAYS = 30;

const DAY_MS = 864e5;

/** Подпись совпала? Принимаем hex и base64 — формат в документации не указан явно. */
export function verifySignature(rawBody, signature, apiKey) {
  if (!rawBody || !signature || !apiKey) return false;
  const mac = crypto.createHmac('sha256', apiKey).update(rawBody).digest();
  const sig = String(signature).trim().replace(/^sha256=/i, '');
  for (const candidate of [mac.toString('hex'), mac.toString('base64')]) {
    const a = Buffer.from(candidate), b = Buffer.from(sig);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** Имя события в документации встречается в двух написаниях: newDigitalProduct и new_digital_product */
const norm = (name) => String(name || '').replace(/_/g, '').toLowerCase();
const PURCHASE = 'newdigitalproduct';
const REFUND = 'digitalproductrefund';

/**
 * Событие Tribute → { kind: 'purchase' | 'refund' | 'other', tgId, productId, amount, currency, eventKey }.
 * eventKey одинаковый у повторных доставок одного события — по нему не засчитываем оплату дважды.
 */
export function parseEvent(event) {
  const e = event && typeof event === 'object' ? event : {};
  const p = e.payload && typeof e.payload === 'object' ? e.payload : {};
  const name = norm(e.name);
  const kind = name === PURCHASE ? 'purchase' : name === REFUND ? 'refund' : 'other';
  const tgId = Number(p.telegram_user_id) || null;
  const purchaseId = p.purchase_id || p.purchaseId || p.order_id || p.id || '';
  const eventKey = [name, purchaseId || [tgId, p.product_id, e.created_at].join(':')].join(':');
  return {
    kind,
    tgId,
    productId: p.product_id != null ? String(p.product_id) : '',
    amount: Number(p.amount) || 0, // в копейках / центах
    currency: String(p.currency || '').toLowerCase(),
    eventKey
  };
}

/** Новый срок доступа: продление считается от текущего срока, если он ещё не истёк */
export function extendUntil(currentUntil, now = Date.now(), days = ACCESS_DAYS) {
  const cur = currentUntil ? new Date(currentUntil).getTime() : 0;
  return new Date(Math.max(cur || 0, now) + days * DAY_MS).toISOString();
}

/** Возврат: забираем дни этой покупки (не раньше, чем «сейчас») */
export function shrinkUntil(currentUntil, now = Date.now(), days = ACCESS_DAYS) {
  const cur = currentUntil ? new Date(currentUntil).getTime() : 0;
  return new Date(Math.max(cur - days * DAY_MS, Math.min(cur, now))).toISOString();
}

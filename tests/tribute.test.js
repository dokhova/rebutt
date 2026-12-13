// Вебхук Tribute: подпись и разбор событий (api/_lib/tribute.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifySignature, parseEvent, extendUntil, shrinkUntil } from '../api/_lib/tribute.js';

const KEY = 'test-api-key';
const body = JSON.stringify({
  name: 'new_digital_product', created_at: '2026-12-13T12:00:00Z', sent_at: '2026-12-13T12:00:01Z',
  payload: { product_id: 123, amount: 49900, currency: 'rub', user_id: 7, telegram_user_id: 42 }
});
const hmac = crypto.createHmac('sha256', KEY).update(body).digest();

test('подпись: hex и base64 проходят, чужой ключ и правка тела — нет', () => {
  assert.equal(verifySignature(body, hmac.toString('hex'), KEY), true);
  assert.equal(verifySignature(body, hmac.toString('base64'), KEY), true);
  assert.equal(verifySignature(body, hmac.toString('hex'), 'other'), false);
  assert.equal(verifySignature(body.replace('42', '43'), hmac.toString('hex'), KEY), false);
  assert.equal(verifySignature(body, '', KEY), false);
});

test('покупка: оба написания имени события', () => {
  const a = parseEvent(JSON.parse(body));
  assert.equal(a.kind, 'purchase');
  assert.equal(a.tgId, 42);
  assert.equal(a.productId, '123');
  assert.equal(a.amount, 49900);
  assert.equal(parseEvent({ ...JSON.parse(body), name: 'newDigitalProduct' }).kind, 'purchase');
  assert.equal(parseEvent({ name: 'digitalProductRefund', payload: { telegram_user_id: 42 } }).kind, 'refund');
  assert.equal(parseEvent({ name: 'newSubscription', payload: {} }).kind, 'other');
});

test('повторная доставка — тот же ключ, даже если sent_at другой', () => {
  const e = JSON.parse(body);
  assert.equal(parseEvent(e).eventKey, parseEvent({ ...e, sent_at: '2026-12-13T12:05:00Z' }).eventKey);
});

test('продление: от сейчас, если срок истёк; от срока, если ещё действует', () => {
  const now = Date.parse('2026-12-13T00:00:00Z');
  assert.equal(extendUntil(null, now), '2027-01-12T00:00:00.000Z');
  assert.equal(extendUntil('2026-12-20T00:00:00Z', now), '2027-01-19T00:00:00.000Z');
  assert.equal(extendUntil('2026-01-01T00:00:00Z', now), '2027-01-12T00:00:00.000Z');
});

test('возврат: забирает 30 дней, но не уводит в прошлое', () => {
  const now = Date.parse('2026-12-13T00:00:00Z');
  assert.equal(shrinkUntil('2027-02-11T00:00:00Z', now), '2027-01-12T00:00:00.000Z');
  assert.equal(shrinkUntil('2027-01-12T00:00:00Z', now), '2026-12-13T00:00:00.000Z');
});

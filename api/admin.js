// POST /api/admin { action, ... } — рассылки и аккаунты. Вход — api/_lib/admin-auth.js, страница — /admin (src/admin).
//   login    { token }                       → { session }
//   state                                    → { campaigns, audience }
//   accounts { q }                           → { accounts, total }   — поиск по Telegram id, нику, имени
//   save     { campaign }                    → постоянная рассылка: создать или изменить
//   toggle   { id, active }, remove { id }
//   send     { id, title, body, tgIds? }     → разовая: всем или выбранным. id придумывает страница — повторный запрос не отправит дважды
//   test     { campaign }                    → сообщение самому себе
// Записи дневника сюда не попадают: админке они не нужны.
import crypto from 'node:crypto';
import { BODY_MAX, campaignError, localClock } from '../src/domain/notifications.js';
import { isAdmin, issueToken, readToken } from './_lib/admin-auth.js';
import { adminDb, allRows, drainQueue, ensureWebhook, must, sendTest, tg } from './_lib/notify.js';

export const config = { maxDuration: 60 };
const ACCOUNTS_LIMIT = 50;
const SEND_NOW_MS = 25000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const fail = (status, message) => Object.assign(new Error(message), { status });
const webhookSecret = () => crypto.createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN).update('rebutt-webhook').digest('hex').slice(0, 48);

/** Ник приходит при входе в приложение; у тех, кто давно не заходил, спрашиваем Telegram — по одному разу */
async function fillUsernames(db) {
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

const countOf = async (q) => { const { count, error } = await q; if (error) throw new Error(error.message); return count || 0; };

/** Кому уйдёт разовая «всем»: бот может писать, и человек не отключал уведомления */
async function reachable(db) {
  const [users, off] = await Promise.all([
    allRows(() => db.from('bot_users').select('tg_id').is('blocked_at', null).order('tg_id')),
    allRows(() => db.from('campaign_prefs').select('tg_id').not('disabled_at', 'is', null).order('tg_id').order('campaign_id'))
  ]);
  const skip = new Set(off.map((p) => p.tg_id));
  return users.map((u) => u.tg_id).filter((id) => !skip.has(id));
}

async function state(db) {
  const rows = must(await db.from('campaigns').select('*').order('created_at', { ascending: false }).limit(60));
  const messages = (id, status) => countOf(db.from('campaign_messages').select('id', { count: 'exact', head: true }).eq('campaign_id', id).in('status', status));
  const campaigns = await Promise.all(rows.map(async (c) => {
    const [sent, failed, queued, off] = await Promise.all([
      messages(c.id, ['sent']), messages(c.id, ['failed']), messages(c.id, ['queued', 'sending']),
      c.kind === 'recurring' ? countOf(db.from('campaign_prefs').select('tg_id', { count: 'exact', head: true }).eq('campaign_id', c.id).not('disabled_at', 'is', null)) : 0
    ]);
    return { ...c, sent, failed, queued, off };
  }));
  return { campaigns, audience: (await reachable(db)).length };
}

async function accounts(db, rawQ) {
  const q = String(rawQ || '').trim().replace(/^@/, '').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 64);
  let query = db.from('bot_users').select('tg_id, user_id, username, first_name, last_seen_at, blocked_at', { count: 'exact' });
  if (UUID.test(q)) query = query.eq('user_id', q);
  else if (q) {
    const like = '"%' + q.replace(/_/g, '\\\\_') + '%"';
    query = query.or(['tg_text', 'username', 'first_name'].map((f) => f + '.ilike.' + like).join(','));
  }
  const { data, count, error } = await query.order('last_seen_at', { ascending: false, nullsFirst: false }).order('tg_id').limit(ACCOUNTS_LIMIT);
  if (error) throw new Error(error.message);
  const ids = data.map((u) => u.tg_id), users = data.map((u) => u.user_id).filter(Boolean);
  const off = ids.length ? must(await db.from('campaign_prefs').select('tg_id').in('tg_id', ids).not('disabled_at', 'is', null)) : [];
  const ready = users.length ? must(await db.from('profiles').select('id').in('id', users).not('onboarded_at', 'is', null)) : [];
  const offIds = new Set(off.map((p) => p.tg_id)), readyIds = new Set(ready.map((p) => p.id));
  return { total: count || 0, accounts: data.map((u) => ({ ...u, muted: offIds.has(u.tg_id), onboarded: readyIds.has(u.user_id) })) };
}

const clean = (c, kind) => ({
  kind,
  title: String((c && c.title) || '').trim(),
  body: String((c && c.body) || '').trim(),
  ...(kind === 'recurring' ? { send_time: c.send_time, weekdays: [...new Set(c.weekdays || [])].sort(), only_incomplete: !!c.only_incomplete } : {})
});
const checked = (c, kind) => {
  const row = clean(c || {}, kind), error = campaignError(row);
  if (error) throw fail(400, error);
  return row;
};
const idOf = (id) => { if (!UUID.test(id || '')) throw fail(400, 'Неверный id рассылки'); return id; };

async function save(db, adminId, c) {
  const row = checked(c, 'recurring');
  if (!c.id) return must(await db.from('campaigns').insert({ ...row, created_by: adminId }).select().single());
  const before = must(await db.from('campaigns').select('send_time').eq('id', idOf(c.id)).eq('kind', 'recurring').maybeSingle());
  if (!before) throw fail(404, 'Рассылка не найдена');
  // сменили время на уже прошедшее — сегодня не досылаем
  if (before.send_time !== row.send_time) row.activated_at = new Date().toISOString();
  return must(await db.from('campaigns').update(row).eq('id', c.id).select().single());
}

async function sendOnce(db, adminId, body) {
  const row = checked(body, 'once'), id = idOf(body.id);
  const selected = Array.isArray(body.tgIds);
  const recipients = selected
    ? must(await db.from('bot_users').select('tg_id').in('tg_id', body.tgIds.map(Number).filter(Number.isSafeInteger).slice(0, 200)).is('blocked_at', null)).map((u) => u.tg_id)
    : await reachable(db);
  if (!recipients.length) throw fail(400, 'Некому отправить: бот не может написать этим людям');
  const { error } = await db.from('campaigns').insert({ ...row, id, audience: selected ? 'selected' : 'all', created_by: adminId });
  if (error && error.code === '23505') return { repeated: true };
  if (error) throw new Error(error.message);
  const day = localClock().day;
  for (let i = 0; i < recipients.length; i += 500) {
    must(await db.from('campaign_messages').insert(recipients.slice(i, i + 500).map((tg_id) => ({ campaign_id: id, tg_id, day }))));
  }
  await drainQueue(db, Date.now() + SEND_NOW_MS); // остальное — по расписанию
  return { recipients: recipients.length };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  res.setHeader('Cache-Control', 'no-store');
  const db = adminDb();
  if (!db || !process.env.TELEGRAM_BOT_TOKEN) return res.status(500).json({ error: 'Нужны SUPABASE_SECRET_KEY и TELEGRAM_BOT_TOKEN' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (body.action === 'login') {
      const id = readToken('link', body.token);
      if (!id || !(await isAdmin(db, { id }))) throw fail(401, 'Ссылка устарела');
      return res.status(200).json({ session: issueToken('session', id) });
    }
    const adminId = readToken('session', String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!adminId || !(await isAdmin(db, { id: adminId }))) throw fail(401, 'Войдите заново');

    let out = { ok: true };
    switch (body.action) {
      case 'state': out = await state(db); break;
      case 'accounts': await fillUsernames(db); out = await accounts(db, body.q); break;
      case 'save': out = await save(db, adminId, body.campaign || {}); break;
      case 'toggle': {
        if (body.active && !(await ensureWebhook(webhookSecret()))) throw fail(502, 'Telegram не подключил кнопки «Изменить время» и «Отключить». Попробуйте ещё раз');
        const row = must(await db.from('campaigns').update({ active: !!body.active, ...(body.active ? { activated_at: new Date().toISOString() } : {}) })
          .eq('id', idOf(body.id)).eq('kind', 'recurring').select('id').maybeSingle());
        if (!row) throw fail(404, 'Рассылка не найдена');
        break;
      }
      case 'remove': must(await db.from('campaigns').delete().eq('id', idOf(body.id)).eq('kind', 'recurring')); break;
      case 'send': out = await sendOnce(db, adminId, body); break;
      case 'test': {
        await ensureWebhook(webhookSecret());
        const c = body.campaign || {}, kind = c.kind === 'recurring' ? 'recurring' : 'once';
        const r = await sendTest(db, { ...checked({ ...c, body: String(c.body || '').slice(0, BODY_MAX + 1) }, kind), id: UUID.test(c.id || '') ? c.id : '' }, adminId);
        if (!r.ok) throw fail(502, 'Telegram не отправил: ' + (r.description || 'ошибка'));
        break;
      }
      default: throw fail(400, 'Неизвестное действие');
    }
    return res.status(200).json(out);
  } catch (e) {
    if (!e.status) console.error('[admin]', e.message);
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Ошибка сервера' });
  }
}

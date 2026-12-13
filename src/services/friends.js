// Трекинг с друзьями: запросы к /api/friends (сервер — api/friends.js). Логика серии — domain/friends.js.
import { post } from './ai.js';
import { BOT_USERNAME } from '../config.js';

const TIMEOUT_MS = 20000;
const call = (action, today, extra = {}) => post('/api/friends', { action, today, tz: -new Date().getTimezoneOffset(), ...extra }, TIMEOUT_MS);

/** → { group: null | { code }, me, members: [{ id, name, me, joinedDay, days }] } */
export const loadFriends = (today) => call('state', today);
/** Своя группа (создаётся при первом «Позвать») → { code }. code — предложенный приложением (если группы ещё нет, сервер берёт его) */
export const inviteCode = (today, code) => call('invite', today, code ? { code } : {});

/** Код приглашения на устройстве — чтобы ссылка показалась сразу, не дожидаясь сервера (тот же алфавит, что в api/friends.js) */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newInviteCode() {
  const bytes = new Uint8Array(6);
  (globalThis.crypto || {}).getRandomValues ? globalThis.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); });
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
export const joinFriends = (today, code) => call('join', today, { code });
export const remindFriends = (today, ids) => call('remind', today, { ids });
export const removeFriend = (today, userId) => call('remove', today, { userId });
export const leaveFriends = (today) => call('leave', today);

/** Ссылка-приглашение: открывает мини-апп сразу, метка f_<код> */
// mode=fullscreen — Telegram сразу открывает мини-апп на весь экран (без шторки)
export const inviteLink = (code) => 'https://t.me/' + BOT_USERNAME + '?startapp=f_' + code + '&mode=fullscreen';

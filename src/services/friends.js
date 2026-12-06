// Трекинг с друзьями: запросы к /api/friends (сервер — api/friends.js). Логика серии — domain/friends.js.
import { post } from './ai.js';
import { BOT_USERNAME } from '../config.js';

const TIMEOUT_MS = 20000;
const call = (action, today, extra = {}) => post('/api/friends', { action, today, tz: -new Date().getTimezoneOffset(), ...extra }, TIMEOUT_MS);

/** → { group: null | { code }, me, members: [{ id, name, me, joinedDay, days }] } */
export const loadFriends = (today) => call('state', today);
/** Своя группа (создаётся при первом «Позвать») → { code } */
export const inviteCode = (today) => call('invite', today);
export const joinFriends = (today, code) => call('join', today, { code });
export const remindFriends = (today, ids) => call('remind', today, { ids });
export const removeFriend = (today, userId) => call('remove', today, { userId });
export const leaveFriends = (today) => call('leave', today);

/** Ссылка-приглашение: открывает мини-апп сразу, метка f_<код> */
export const inviteLink = (code) => 'https://t.me/' + BOT_USERNAME + '?startapp=f_' + code;

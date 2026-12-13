// Трекинг с друзьями: блок на главной (над «Комфорт кишечника»), блок в Инсайтах и модалки
// («?» — как это работает, карточка друга, «Позвать»). Логика серии — domain/friends.js, действия — App («друзья»).
import { addDays, mondayOf, parseKey, MONTHS_GEN, WEEKDAYS_SHORT } from '../domain/dates.js';
import { FRIENDS_MAX, streakOf, bestStreakOf, weekDays, memberToday, groupStatus, streakTitle, firstName } from '../domain/friends.js';
import { inviteLink } from '../services/friends.js';

/** Цвет аватара: ты — лаймовый, друзья по очереди — лаванда, шалфей, тёплый белый */
const AV_COLORS = ['lav', 'sage', 'warm', 'lav'];

function avatar(m, i, todayK, opts = {}) {
  const t = memberToday(m, todayK, addDays);
  const pct = t.comfort == null ? 0 : Math.max(0, Math.min(100, t.comfort));
  return {
    id: m.id,
    letter: (firstName(m.name)[0] || '·').toUpperCase(),
    name: m.me ? 'Я' : firstName(m.name),
    cls: 'fr-av-in ' + (m.me ? 'me' : AV_COLORS[(i - 1 + AV_COLORS.length) % AV_COLORS.length]),
    // заполнение кольца — комфорт кишечника за 7 дней
    ring: 'background: conic-gradient(var(--fr-ring) 0 ' + pct + '%, var(--fr-track) ' + pct + '% 100%)',
    // число под кружком — тот же комфорт кишечника за 7 дней, что заполняет кольцо
    pct: t.comfort == null ? '—' : Math.round(t.comfort) + '%',
    done: t.marked,
    z: 'z-index: ' + (10 - i),
    label: (m.me ? 'Я' : firstName(m.name)) + ': ' + (t.comfort == null ? 'комфорт пока не известен' : 'комфорт ' + t.comfort + '%') + (t.marked ? ', сегодня есть отметка' : ', сегодня отметки ещё нет'),
    open: opts.open ? () => opts.open(m.id) : null
  };
}

/** Участники с моими днями из записей на устройстве (App.friendsMembers) */
function members(app) { return app.friendsMembers(); }

export function friendsHomeView(app) {
  const s = app.state, todayK = app.today();
  // показываем сразу: до ответа сервера — из сохранённой копии (App: LS_FRIENDS), без неё — «только я»
  const show = app.friendsEnabled() && !!s.profile.onboardedAt;
  if (!show) return { fr: { show: false } };
  const ms = members(app);
  const solo = ms.length < 2;
  const open = (id) => app.openFriend(id, 'home');
  const people = ms.length ? ms : [{ id: 'me', name: s.profile.name, me: true, joinedDay: todayK, days: app.myFriendDays() }];
  const avs = people.map((m, i) => avatar(m, i, todayK, { open: solo ? null : open }));

  const st = solo ? null : groupStatus(ms, todayK, addDays);
  const streak = solo ? 0 : streakOf(ms, todayK, addDays);
  return {
    fr: {
      show: true,
      solo,
      avatars: avs,
      canAdd: !solo && ms.length < FRIENDS_MAX + 1,
      title: solo ? 'Трекай с друзьями' : streak ? streakTitle(streak) : 'Начните серию',
      sub: solo ? 'Комфорт за 7 дней' : st.text,
      subCls: 'fr-sub' + (st && st.done ? ' done' : ''),
      canRemind: !!(st && st.waiting.length),
      remindLabel: st && st.waiting.length ? 'Напомнить: ' + st.text : '',
      remind: () => app.remindFriends(st ? st.waiting : [], 'home'),
      invite: () => app.inviteFriends('home'),
      info: () => app.openFriendsInfo('home')
    }
  };
}

/** Блок в Инсайтах: серия, лучшая серия и неделя с кружками; ‹ › листают недели */
export function friendsInsightsView(app) {
  const s = app.state, todayK = app.today();
  const ms = members(app);
  if (!app.friendsEnabled() || ms.length < 2) return { frIns: { show: false } };
  const monday = addDays(mondayOf(todayK), 7 * s.friendsWeek);
  const oldest = addDays(mondayOf(todayK), -7 * 8);
  return {
    frIns: {
      show: true,
      avatars: ms.map((m, i) => avatar(m, i, todayK)),
      title: streakTitle(streakOf(ms, todayK, addDays)),
      best: 'лучшая серия — ' + streakTitle(bestStreakOf(ms, todayK, addDays)).replace(' подряд', ''),
      week: weekRange(monday),
      prev: () => app.shiftFriendsWeek(-1),
      next: () => app.shiftFriendsWeek(1),
      prevCls: 'fr-arrow' + (monday <= oldest ? ' off' : ''),
      nextCls: 'fr-arrow' + (s.friendsWeek >= 0 ? ' off' : ''),
      days: weekDays(ms, monday, todayK, addDays).map((d, i) => ({ dow: WEEKDAYS_SHORT[i], on: d.on, cls: 'fr-day' + (d.on ? ' on' : '') + (d.future ? ' future' : '') })),
      info: () => app.openFriendsInfo('insights')
    }
  };
}

/** '30 ноября – 6 декабря' / '20–26 сентября' */
export function weekRange(mondayK) {
  const a = parseKey(mondayK), b = parseKey(addDays(mondayK, 6));
  return a.getMonth() === b.getMonth()
    ? a.getDate() + '–' + b.getDate() + ' ' + MONTHS_GEN[b.getMonth()]
    : a.getDate() + ' ' + MONTHS_GEN[a.getMonth()] + ' – ' + b.getDate() + ' ' + MONTHS_GEN[b.getMonth()];
}

/** Модалки: kind 'info' | 'invite' | 'member' */
export function friendsModalView(app) {
  const s = app.state, md = s.friendsModal;
  if (!md) return { showFriendsModal: false };
  const todayK = app.today();
  const base = { showFriendsModal: true, closeFriends: () => app.closeFriendsModal(), frm: { info: md.kind === 'info', invite: md.kind === 'invite', member: md.kind === 'member' } };
  if (md.kind === 'invite') {
    return { ...base, inv: { link: md.code ? inviteLink(md.code) : 'Создаём ссылку…', ready: !!md.code, share: () => app.shareInvite(), copy: () => app.copyInvite(), shareCls: 'btn' + (md.code ? '' : ' off') } };
  }
  if (md.kind === 'member') {
    const ms = members(app), i = ms.findIndex((m) => m.id === md.id), m = ms[i];
    if (!m) return { showFriendsModal: false };
    const t = memberToday(m, todayK, addDays), av = avatar(m, i, todayK);
    const streak = streakOf(ms, todayK, addDays);
    return {
      ...base,
      mem: {
        ...av,
        bigRing: av.ring,
        title: m.me ? 'Это ты' : firstName(m.name),
        status: t.marked ? 'сегодня уже есть отметка' : 'сегодня отметки ещё нет',
        comfort: t.comfort == null ? '—' : t.comfort + '%',
        streak: streakTitle(streak).replace(' подряд', ''),
        isMe: !!m.me,
        canRemind: !m.me && !t.marked,
        remind: () => app.remindFriends([m.id], 'card'),
        removeText: m.me ? (s.friendsConfirm ? 'Точно выйти? Нажми ещё раз' : 'Выйти из группы') : (s.friendsConfirm ? 'Точно убрать? Нажми ещё раз' : 'Убрать из трекинга'),
        remove: () => (m.me ? app.leaveFriends() : app.removeFriendFromGroup(m.id)),
        note: m.me ? 'Друзья перестанут видеть тебя, а ты — их' : 'Вы перестанете видеть друг друга'
      }
    };
  }
  return base;
}

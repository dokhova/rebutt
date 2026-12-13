// «Профиль»: четыре группы — о себе (данные и цели), цикл, приложение (напоминания, ярлык), данные и помощь.
import { APP_VERSION, SUPPORT_URL, LEGAL_DOCS } from '../config.js';
import { GOALS } from '../domain/catalog.js';
import { yearsWord } from '../domain/dates.js';
import { cycleDay } from '../domain/cycle.js';
import { homeScreenPlatform } from '../services/telegram.js';
import { cycleForm } from './cycle-form.js';
import { IS_DEMO } from '../config.js';
import { bodyFieldsView } from './body-fields.js';

export function profileView(app) {
  const p = app.state.profile, cyclePage = !!app.state.cyclePage && p.sex === 'f';
  const chip = (on) => 'chip' + (on ? ' on' : '');
  const sw = (on) => 'switch' + (on ? ' on' : '');

  return {
    back: () => app.back(),
    topTitle: cyclePage ? '' : 'Профиль',
    cyclePage,
    settingsPage: !cyclePage,
    initial: (p.name.trim()[0] || '·').toUpperCase(),
    avatarUrl: app.state.avatarUrl,
    noAvatar: !app.state.avatarUrl,
    displayName: p.name.trim() || 'Без имени',
    meta: [
      p.age + ' ' + yearsWord(p.age),
      p.sex === 'f' ? 'женщина' : p.sex === 'm' ? 'мужчина' : ''
    ].filter(Boolean).join(' · '),

    name: p.name,
    setName: (e) => app.setName(e.target.value),
    age: p.age,
    ageMinus: () => app.setAge(p.age - 1),
    agePlus: () => app.setAge(p.age + 1),
    ...bodyFieldsView(app),
    sexF: chip(p.sex === 'f'),
    sexM: chip(p.sex === 'm'),
    pickF: () => app.setSex('f'),
    pickM: () => app.setSex('m'),

    goalsOpen: app.state.goalsOpen,
    toggleGoals: () => app.toggleGoals(),
    goalsChevron: 'row-chevron cal-chevron' + (app.state.goalsOpen ? ' open' : ''),
    goalsSummary: GOALS.filter((g) => p.goals.includes(g.id)).map((g) => g.short).join(', ') || 'не выбраны',
    goals: GOALS.map((g) => {
      const on = p.goals.includes(g.id);
      return { label: g.short, on, cls: chip(on), pick: () => app.toggleGoal(g.id) };
    }),

    isFemale: p.sex === 'f',
    openCycle: () => app.openCyclePage('profile'),
    cyclePlate: cyclePlate(app, p),
    // экран «Твой цикл»
    cycleOn: p.cycle,
    cycleSwitch: sw(p.cycle),
    toggleCycle: () => app.toggleCycle(),
    cf: cycleForm(app, 'profile'),

    // ярлык на экран «Домой»: в Telegram на телефоне (в демо — чтобы было видно на показах)
    showHomeScreen: !!homeScreenPlatform() || IS_DEMO,
    addHomeScreen: () => app.addToHomeFromProfile(),

    remAm: p.am, remAmSwitch: sw(p.am), toggleAm: () => app.toggleReminder('morning'),
    remPm: p.pm, remPmSwitch: sw(p.pm), togglePm: () => app.toggleReminder('evening'),

    exportReport: () => app.exportDoctorReport(),
    exportCsv: () => app.exportCsv(),

    supportUrl: SUPPORT_URL,
    supportHandle: '@' + SUPPORT_URL.split('/').pop(),
    openSupport: (e) => app.openSupport(e),
    docsOpen: app.state.docsOpen,
    toggleDocs: () => app.toggleDocs(),
    docsChevron: 'row-chevron cal-chevron' + (app.state.docsOpen ? ' open' : ''),
    docs: Object.keys(LEGAL_DOCS).map((id) => ({ ...LEGAL_DOCS[id], open: (e) => app.openLegalDoc(id, 'profile', e) })),

    deleteAll: () => app.deleteAllData(),
    version: APP_VERSION
  };
}


/** Плашка «Твой цикл» в профиле: что сейчас — одним словом */
function cyclePlate(app, p) {
  if (!p.cycle) return 'не учитывается';
  if (p.pregnant) return 'беременность';
  if (p.menopause) return 'менопауза';
  const todayK = app.today(), cd = cycleDay(p, todayK, todayK);
  if (!cd) return 'указать начало';
  return (p.lastApprox ? '≈ ' : '') + cd + '-й день';
}

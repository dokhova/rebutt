// Онбординг: согласие с документами → о себе → цели → цикл (только для женщин).
import { LEGAL_DOCS } from '../config.js';
import { AGE_MIN, AGE_MAX, GOALS, HEIGHT_MIN, HEIGHT_MAX, WEIGHT_MIN, WEIGHT_MAX } from '../domain/catalog.js';
import { yearsWord } from '../domain/dates.js';
import { bodyFieldsView } from './body-fields.js';
import { cycleForm } from './cycle-form.js';
import { validHeight, validWeight } from '../domain/profile.js';

export function onboardingView(app) {
  const s = app.state, p = s.profile, step = s.onbStep;
  const flow = app.onboardingFlow(), i = flow.indexOf(step);
  const isLast = i === flow.length - 1;
  const blocked = (step === 'consent' && !s.consent) || (step === 'about' && !(p.name.trim() && p.sex));
  const badH = p.height != null && String(p.height).length >= 3 && validHeight(p.height) == null;
  const badW = p.weight != null && String(p.weight).length >= 2 && validWeight(p.weight) == null;
  const legal = (id) => ({ url: LEGAL_DOCS[id].url, open: (e) => app.openLegalDoc(id, 'onboarding', e) });

  let nextLabel = isLast ? 'Начать' : 'Дальше';
  if (step === 'consent') nextLabel = WELCOME.cta;

  return {
    step: { consent: step === 'consent', about: step === 'about', goals: step === 'goals', cycle: step === 'cycle' },
    // приветствие — без шапки; дальше вордмарк и полоса прогресса по шагам после приветствия
    showTop: step !== 'consent',
    stepLabel: 'Шаг ' + i + ' / ' + (flow.length - 1),
    progress: flow.slice(1).map((_, k) => ({ cls: 'onb-bar' + (k < i ? ' on' : '') })),
    welcome: WELCOME,
    canBack: i > 0,
    noBack: i <= 0,
    back: () => app.onboardingBack(),
    nextLabel,
    nextCls: 'btn' + (step === 'consent' ? ' welcome-btn' : '') + (blocked ? ' off' : ''),
    next: () => app.onboardingNext(true),
    skipCycle: () => app.onboardingNext(false),

    // согласие
    termsChecked: s.consent,
    termsCls: 'checkbox' + (s.consent ? ' on' : ''),
    toggleTerms: () => app.toggleConsent('terms'),
    terms: legal('terms'), privacy: legal('privacy'), healthConsent: legal('consent'),

    // о себе
    name: p.name,
    setName: (e) => app.setName(e.target.value),
    sexF: 'gseg' + (p.sex === 'f' ? ' on' : ''),
    sexM: 'gseg' + (p.sex === 'm' ? ' on' : ''),
    // выбрали пол — курсор сразу в «Имя», если оно пустое
    pickF: () => { app.setSex('f'); if (!p.name.trim()) focusInput('name'); },
    pickM: () => { app.setSex('m'); if (!p.name.trim()) focusInput('name'); },
    inputs: INPUT_REFS,
    keys: {
      name: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
      h: (e) => { if (e.key === 'Enter') { e.preventDefault(); focusInput('w'); } },
      w: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }
    },
    // рост и вес: только цифры; набрали 3 цифры роста — сразу «Вес»
    bodyInput: {
      h: (e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 3); app.setHeight(v); if (v.length === 3) focusInput('w'); },
      // вес набран целиком — закрываем клавиатуру: 3 цифры, или 2, если первая 3–9 (30–99 кг; 100+ начинается с 1 или 2)
      w: (e) => {
        const v = e.target.value.replace(/\D/g, '').slice(0, 3);
        app.setWeight(v);
        if (v.length === 3 || (v.length === 2 && v[0] >= '3')) e.target.blur();
      }
    },
    // ошибку показываем, когда число набрано целиком (рост — 3 цифры, вес — от 2), а не на первой цифре
    bodyFld: { h: 'ffield' + (badH ? ' invalid' : ''), w: 'ffield' + (badW ? ' invalid' : '') },
    bodyError: badH ? 'Рост — от ' + HEIGHT_MIN + ' до ' + HEIGHT_MAX + ' см' : badW ? 'Вес — от ' + WEIGHT_MIN + ' до ' + WEIGHT_MAX + ' кг' : '',
    ageLabel: p.age + ' ' + yearsWord(p.age),
    ages: Array.from({ length: AGE_MAX - AGE_MIN + 1 }, (_, k) => {
      const n = AGE_MIN + k;
      return { n, on: n === p.age, cls: 'drum-item' + (n === p.age ? ' on' : ''), pick: () => app.scrollAgeDrumTo(n) };
    }),
    setAgeDrum: app.setAgeDrum,
    ...bodyFieldsView(app),
    onAgeScroll: (e) => app.onAgeDrumScroll(e.target.scrollTop),

    // цели
    goals: GOALS.map((g, k) => {
      const on = p.goals.includes(g.id);
      return { label: g.label, num: '0' + (k + 1), on, cls: 'ggoal' + (on ? ' on' : ''), pick: () => app.toggleGoal(g.id) };
    }),
    otherGoal: p.goals.includes('other'),
    otherText: p.other,
    setOther: (e) => app.updateProfile({ other: e.target.value }, 'goal_other'),

    // цикл: дата начала, сколько длятся, «если актуально» — partials/cycle-form.html
    cf: cycleForm(app, 'onboarding')
  };
}

// поля шага «О себе»: ссылки на элементы, чтобы переводить фокус дальше
const INPUT_EL = {};
const INPUT_REFS = Object.fromEntries(['name', 'h', 'w'].map((k) => [k, (el) => { if (el) INPUT_EL[k] = el; }]));
const focusInput = (k) => { const el = INPUT_EL[k]; if (el && el.isConnected) el.focus(); };

/** Первый экран (приветствие): заголовок в две строки, короткое описание, кнопка */
const WELCOME = {
  t1: 'Время познакомиться', t2: 'со своим кишечником',
  sub: 'Отслеживай, как питание, стресс и цикл влияют на кишечник. Находи закономерности и учись о нём заботиться.',
  cta: 'Начать'
};

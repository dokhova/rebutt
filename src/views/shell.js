// Общая оболочка: контейнер экрана, нижнее меню, тост. Значения нужны на всех экранах.
import { APP_NAME } from '../config.js';
import { SOURCES, infoCards } from '../domain/sources.js';
import { tipSources } from './today.js';
import { dailyTargets } from '../domain/targets.js';
import { friendsModalView } from './friends.js';

const INFO_TOPICS = ['fiber', 'water', 'targets', 'bristol', 'comfort', 'cycle', 'tips'];

const TAB_SCREENS = ['today', 'insights', 'profile'];

/** screen — что показывается сейчас: 'booting' | 'legal' | 'meal' | 'entry' | 'onboarding' | экран с меню. ИИ-помощник — панель поверх. */
export function shellView(app, screen, edit = null) {
  const s = app.state;
  const withTabs = TAB_SCREENS.includes(screen);
  const tab = (name) => 'tab' + (screen === name ? ' on' : '');
  return {
    appName: APP_NAME,
    shellCls: 'shell',
    is: {
      booting: screen === 'booting',
      legal: screen === 'legal',
      onboarding: screen === 'onboarding',
      today: screen === 'today',
      insights: screen === 'insights',
      profile: screen === 'profile'
    },
    screenCls: 'screen scroller' + (withTabs ? ' with-tabs' : ''),
    setScrollEl: app.setScrollEl,

    // пока открыта клавиатура, панель ИИ или модалка «На главный экран», меню не показываем
    // «+» открыт (экран «Запись» или модалка) — меню прячем
    // правка блюда, записи о стуле или жидкости — модалка поверх экрана (partials/edit-modal.html)
    showEdit: !!edit,
    closeEdit: () => (edit === 'meal' ? app.closeMeal() : edit === 'entry' ? app.closeEntry() : app.closeWater()),
    edit: { meal: edit === 'meal', entry: edit === 'entry', water: edit === 'water' },
    showTabs: withTabs && !edit && !s.keyboard && !s.assistant && !s.homePrompt && !s.addSheet && !s.friendsModal,
    showAddSheet: !!s.addSheet && withTabs,
    // шторка ИИ: середина экрана или весь экран (core/sheet-drag.js)
    sheetCls: 'sheet slide-up' + (s.sheetFull ? ' full' : ''),
    showAssistant: !!s.assistant && screen !== 'booting',
    openAssistantDock: () => app.openAssistant('dock'),
    tabToday: tab('today'),
    tabInsights: tab('insights'),
    tabAdd: 'tab-cta' + (s.addSheet ? ' on' : ''),
    goToday: () => app.navigate('today'),
    goAdd: () => (s.addSheet ? app.closeAddSheet() : app.openAddSheet('tab')),
    goInsights: () => app.navigate('insights'),

    // «?» рядом с нормами и советами — на любом экране: onClick="{{info.fiber}}"
    info: Object.fromEntries(INFO_TOPICS.map((id) => [id, () => app.openInfo(id)])),
    ...infoCardView(app),
    ...homePromptView(app),
    ...friendsModalView(app),

    toast: s.toast,
    hasToast: !!s.toast,
    tapToast: () => app.tapToast()
  };
}

/** Карточка «?»: что за норма, откуда она, ссылки на источники */
function infoCardView(app) {
  const topic = app.state.info;
  const cards = topic ? infoCards(dailyTargets(app.state.profile))[topic] : null;
  return {
    showInfo: !!cards,
    infoBlocks: (cards || []).map((c) => ({
      ...c,
      links: [...new Set([...(topic === 'tips' ? tipSources(app) : []), ...c.sources])].map((id) => ({ ...SOURCES[id], open: (e) => app.openSource(id, SOURCES[id].url, e) }))
    })),
    closeInfo: () => app.closeInfo()
  };
}

/** Модалка «На главный экран»: ярлык с круглыми иконками на Android, со скруглёнными — на iOS */
function homePromptView(app) {
  const open = !!app.state.homePrompt;
  return {
    showHomePrompt: open,
    homePrompt: open ? {
      artCls: 'hp-art ' + app.state.homePrompt,
      add: () => app.addToHomeScreen(),
      later: () => app.dismissHomePrompt('later'),
      close: () => app.dismissHomePrompt('close')
    } : null
  };
}

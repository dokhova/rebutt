// Точка входа: стили, аналитика, регистрация шаблонов и запуск приложения.
// Шрифты брендбука — свои файлы в сборке (а не Google Fonts): грузятся везде, в т. ч. где Google недоступен
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/onest/300.css';
import '@fontsource/onest/400.css';
import '@fontsource/onest/500.css';
import '@fontsource/onest/600.css';
import '@fontsource/doto/700.css';
import '@fontsource/doto/800.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';

import { registerComponent, registerPartial, mount } from './core/runtime.js';
import { initTelegram } from './services/telegram.js';
import { applyTheme, readTheme } from './services/theme.js';
import { trackViewport } from './services/viewport.js';
import { initAnalytics, track } from './services/analytics.js';
import { preloadImages } from './services/preload.js';
import { loadLocal } from './services/store.js';
import App from './app/App.js';
import Pebble from './components/Pebble.js';

import appHtml from './templates/app.html?raw';
import pebbleHtml from './templates/components/pebble.html?raw';
import onboardingHtml from './templates/screens/onboarding.html?raw';
import todayHtml from './templates/screens/today.html?raw';
import addHtml from './templates/screens/add.html?raw';
import insightsHtml from './templates/screens/insights.html?raw';
import profileHtml from './templates/screens/profile.html?raw';
import legalHtml from './templates/screens/legal.html?raw';
import mealHtml from './templates/screens/meal.html?raw';
import assistantHtml from './templates/screens/assistant.html?raw';
import entryHtml from './templates/screens/entry.html?raw';
import waterHtml from './templates/screens/water.html?raw';
import mealCardHtml from './templates/partials/meal-card.html?raw';
import addSheetHtml from './templates/partials/add-sheet.html?raw';
import infoCardHtml from './templates/partials/info-card.html?raw';
import homePromptHtml from './templates/partials/home-prompt.html?raw';
import friendsBlockHtml from './templates/partials/friends-block.html?raw';
import friendsModalHtml from './templates/partials/friends-modal.html?raw';
import cycleFormHtml from './templates/partials/cycle-form.html?raw';
import stressSliderHtml from './templates/partials/stress-slider.html?raw';
import addCarouselHtml from './templates/partials/add-carousel.html?raw';
import addCupsHtml from './templates/partials/add-cups.html?raw';
import addFoodHtml from './templates/partials/add-food.html?raw';
import editModalHtml from './templates/partials/edit-modal.html?raw';

// через 4 с после запуска — открылось ли на весь экран (если нет — ошибка Telegram в error)
initTelegram((r) => track('tg_view', r));
const theme = applyTheme(readTheme()); // до первой отрисовки — без вспышки другой темы
// нет профиля на устройстве — скорее всего, впереди онбординг: заранее грузим фото первого экрана
const local = loadLocal();
preloadImages(theme, !(local && local.profile && local.profile.onboardedAt));
trackViewport();
initAnalytics();

registerComponent('App', App, appHtml);
registerComponent('Pebble', Pebble, pebbleHtml);

registerPartial('onboarding', onboardingHtml);
registerPartial('today', todayHtml);
registerPartial('add', addHtml);
registerPartial('insights', insightsHtml);
registerPartial('profile', profileHtml);
registerPartial('legal', legalHtml);
registerPartial('meal', mealHtml);
registerPartial('assistant', assistantHtml);
registerPartial('entry', entryHtml);
registerPartial('water', waterHtml);
registerPartial('meal-card', mealCardHtml);
registerPartial('add-sheet', addSheetHtml);
registerPartial('info-card', infoCardHtml);
registerPartial('home-prompt', homePromptHtml);
registerPartial('friends-block', friendsBlockHtml);
registerPartial('friends-modal', friendsModalHtml);
registerPartial('cycle-form', cycleFormHtml);
registerPartial('stress-slider', stressSliderHtml);
registerPartial('add-carousel', addCarouselHtml);
registerPartial('add-cups', addCupsHtml);
registerPartial('edit-modal', editModalHtml);
registerPartial('add-food', addFoodHtml);

mount('#app');

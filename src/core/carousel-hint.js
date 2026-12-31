// Подсказка карусели типов: при первом открытии «Записи» лента один раз сама плавно листается вперёд, назад
// и возвращается на место — видно, что её двигают. Касание сразу останавливает. При prefers-reduced-motion не запускается.
const LS_SEEN = 'gt_carousel_hint';
const DELAY_MS = 700;                 // даём шторке выехать
const DURATION_MS = 3200;
const START = 4;                      // тип по центру, пока ничего не выбрано
const PATH = [START, 5, 6, 5, 4, 3, START];

let started = false;

const seen = () => { try { return !!localStorage.getItem(LS_SEEN); } catch (_) { return false; } };
const markSeen = () => { try { localStorage.setItem(LS_SEEN, '1'); } catch (_) { /* приватный режим */ } };
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** track — .ctrack; stepPx — шаг ленты; remember — запомнить, что показали (в демо не запоминаем) */
export function hintCarousel(track, stepPx, remember) {
  if (started || still() || (remember && seen())) return;
  started = true;
  let touched = false, running = [];
  const stop = () => { touched = true; running.forEach((a) => a.cancel()); running = []; };
  // касание ленты, стрелок или выбор «Был / Не было» — человек уже разобрался
  document.addEventListener('pointerdown', stop, { once: true, capture: true });
  setTimeout(() => {
    const inner = track.querySelector('.cinner');
    if (touched || !track.isConnected || !inner || !inner.animate || track.querySelector('.ctype.on')) {
      if (!touched) { started = false; document.removeEventListener('pointerdown', stop, { capture: true }); }
      return;
    }
    if (remember) markSeen();
    const opts = { duration: DURATION_MS, easing: 'linear' }, easing = 'ease-in-out';
    running = [inner.animate(PATH.map((p) => ({ translate: (START - p) * stepPx + 'px 0', easing })), opts)];
    // крупная карточка — та, что сейчас в центре
    const cards = [...inner.querySelectorAll('.ctype')], side = getComputedStyle(cards[0]).opacity;
    cards.forEach((el, i) => {
      running.push(el.animate(PATH.map((p) => (p === i + 1 ? { transform: 'scale(1.4)', opacity: 1, easing } : { transform: 'scale(.9)', opacity: side, easing })), opts));
    });
  }, DELAY_MS);
}

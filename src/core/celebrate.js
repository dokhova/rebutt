// Анимация после «Сохранить» на главной: «Приземление», если в записи есть стул, иначе «Свет». Процент комфорта набирается от прежнего к новому.
// Экран не блокирует (слои без касаний), живёт до 2 с, сама за собой убирает. При prefers-reduced-motion не запускается.
// Слои добавляются прямо в DOM, мимо шаблонов: если интерфейс перерисуется посреди анимации, morphdom просто уберёт лишнее.
const OUT = 'cubic-bezier(.2,.8,.2,1)', SPRING = 'cubic-bezier(.34,1.56,.64,1)';
const $ = (s) => document.querySelector(s);
const box = (css, parent) => { const d = document.createElement('div'); d.setAttribute('aria-hidden', 'true'); d.style.cssText = 'position:absolute;pointer-events:none;' + css; parent.append(d); return d; };
const kill = (el, ms) => setTimeout(() => el.remove(), ms);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
// у кадров с offset easing — между кадрами, а не на всю длину: иначе отметки времени съезжают
const go = (el, frames, o) => {
  const { easing = OUT, ...rest } = o, multi = frames.some((f) => f.offset != null);
  return el.animate(multi ? frames.map((f) => ({ easing, ...f })) : frames, { fill: 'both', easing: multi ? 'linear' : easing, ...rest });
};

/** Процент и шкала: from → to. Если экран за это время показал другое число (выбрали другой день) — не мешаем */
function count(from, to, delay, ms, over = 0) {
  const v = $('.hero-value'), arc = document.querySelectorAll('.gauge path')[2], dot = $('.gauge circle');
  if (!v || !arc || !dot) return;
  let shown = '';
  const put = (x, needle) => {
    v.firstChild.nodeValue = shown = String(Math.round(x));
    arc.setAttribute('stroke-dasharray', needle.toFixed(1) + ' 100');
    const a = Math.PI * (1 - needle / 100);
    dot.setAttribute('cx', (66 + 50 * Math.cos(a)).toFixed(1)); dot.setAttribute('cy', (70 - 50 * Math.sin(a)).toFixed(1));
  };
  const t0 = performance.now() + delay;
  put(from, from);
  const tick = () => {
    const now = v.isConnected && v.firstChild ? v.firstChild.nodeValue : null;
    if (now !== shown && now !== String(to)) return;
    const t = Math.min(1, Math.max(0, (performance.now() - t0) / ms)), x = from + (to - from) * easeOut(t);
    put(x, t < 1 ? Math.min(100, x + over * Math.sin(Math.PI * t)) : to);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function ring(x, y, color, size, delay, ms = 700, w = 2) {
  const r = box(`position:fixed;z-index:60;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;border-radius:50%;border:${w}px solid ${color}`, document.body);
  go(r, [{ transform: 'scale(.1)', opacity: 0 }, { opacity: .95, offset: .15 }, { transform: 'scale(1)', opacity: 0 }], { duration: ms, delay }); kill(r, delay + ms + 60);
}
const cards = () => [$('.hero'), ...document.querySelectorAll('.gtile')].filter(Boolean);

/** «Свет» — запись без стула: блик проходит по стеклу кишечника и дальше по плиткам */
function light(from, to) {
  const g = $('.hero-gut');
  const b = box(`z-index:0;inset:0;background:${getComputedStyle(g).backgroundImage.replace(/"/g, "'")} center top/100% auto no-repeat;filter:brightness(1.22) saturate(1.15);-webkit-mask:linear-gradient(168deg,transparent 38%,#000 50%,transparent 62%) 0 0/100% 260% no-repeat;mask:linear-gradient(168deg,transparent 38%,#000 50%,transparent 62%) 0 0/100% 260% no-repeat`, g);
  go(b, [{ maskPosition: '0 100%', webkitMaskPosition: '0 100%' }, { maskPosition: '0 0%', webkitMaskPosition: '0 0%' }], { duration: 1500, delay: 100, easing: 'cubic-bezier(.4,.1,.4,1)' });
  go(g, [{ transform: 'none' }, { transform: 'scale(1.045) translateY(5px)', offset: .4 }, { transform: 'none' }], { duration: 1500, delay: 100, easing: 'ease-in-out', fill: 'none' }); kill(b, 1700);
  cards().forEach((c) => {
    const y = c.getBoundingClientRect().top, d = 120 + y * 1.35;
    const s = box('inset:0;overflow:hidden;border-radius:inherit;z-index:3', c);
    const l = box('left:-20%;right:-20%;height:150px;top:0;transform-origin:50% 50%;background:radial-gradient(60% 50% at 50% 50%,rgba(255,255,255,.75),rgba(237,229,255,.35) 45%,rgba(255,255,255,0) 100%);mix-blend-mode:soft-light', s);
    const l2 = box('left:-20%;right:-20%;height:90px;top:0;background:radial-gradient(55% 50% at 50% 50%,rgba(255,255,255,.5),rgba(255,255,255,0) 100%)', s);
    const h = c.offsetHeight;
    [l, l2].forEach((n) => go(n, [{ transform: 'translateY(-160px) rotate(-8deg)' }, { transform: `translateY(${h + 40}px) rotate(-8deg)` }], { duration: 720, delay: d, easing: 'cubic-bezier(.4,.1,.5,1)' }));
    go(c, [{ transform: 'none' }, { transform: 'scale(1.022)', offset: .4 }, { transform: 'none' }], { duration: 620, delay: d + 90, easing: 'ease-in-out', fill: 'none' });
    kill(s, d + 900);
  });
  count(from, to, 520, 900);
}

/** «Приземление» — выбранная форма всплывает стеклянной фигурой и падает на своё место в плитке «Форма» */
function land(from, to, type) {
  const dot = $('.gdot.on'), r = dot.getBoundingClientRect(), tx = r.x + r.width / 2, ty = r.y + r.height / 2;
  const S = 236, cx = innerWidth / 2, cy = innerHeight * .43;
  // размываем сам экран (без backdrop-filter — на слабых телефонах он дёргается)
  const app = $('.hero-wrap').closest('.screen').parentElement;
  const B = (n) => ({ filter: `blur(${n}px) brightness(${1 + n / 400})` });
  go(app, [B(0), { ...B(16), offset: .2 }, { ...B(16), offset: .64 }, B(0)], { duration: 1080, easing: 'ease-in-out', fill: 'none' });
  const halo = box(`position:fixed;z-index:59;left:${cx - 210}px;top:${cy - 210}px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,rgba(167,139,250,.6),rgba(167,139,250,.2) 45%,rgba(167,139,250,0) 70%)`, document.body);
  go(halo, [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1)', opacity: 1, offset: .35 }, { transform: 'scale(1.08)', opacity: 1, offset: .65 }, { transform: 'scale(.7)', opacity: 0 }], { duration: 1020 }); kill(halo, 1050);
  const x = box(`position:fixed;z-index:61;left:${cx}px;top:${cy}px;width:0;height:0`, document.body), y = box('width:0;height:0', x);
  const im = document.createElement('img'); im.src = '/stool/type-' + type + '.webp';
  im.style.cssText = `position:absolute;left:${-S / 2}px;top:${-S / 2}px;width:${S}px;height:${S}px;max-width:none;object-fit:contain;filter:drop-shadow(0 22px 26px rgba(40,60,30,.3))`; y.append(im);
  const T = 740;
  go(im, [{ transform: 'scale(.25) rotate(-38deg)', opacity: 0, easing: SPRING }, { opacity: 1, offset: .16 }, { transform: 'scale(1) rotate(6deg)', offset: .44, easing: 'ease-in-out' }, { transform: 'scale(1.05) rotate(0deg)', offset: .68, easing: 'cubic-bezier(.5,0,.8,.6)' }, { transform: 'scale(.09) rotate(24deg)', opacity: 1 }], { duration: 1090, easing: 'linear' });
  go(x, [{ transform: 'none' }, { transform: `translateX(${tx - cx}px)` }], { duration: 350, delay: T, easing: 'ease-in' });
  go(y, [{ transform: 'none' }, { transform: 'translateY(-26px)', offset: .3, easing: 'cubic-bezier(.6,0,.9,.6)' }, { transform: `translateY(${ty - cy}px)` }], { duration: 350, delay: T, easing: 'ease-out' });
  const at = T + 345; kill(x, at + 5);
  const tiles = [...document.querySelectorAll('.gtile')], own = dot.closest('.gtile');
  go(own, [{ transform: 'none' }, { transform: 'translateY(7px) scale(1.035,.93)', offset: .22 }, { transform: 'translateY(-3px) scale(.985,1.03)', offset: .55 }, { transform: 'none' }], { duration: 620, delay: at, easing: 'ease-in-out', fill: 'none' });
  tiles.filter((t) => t !== own).forEach((t, i) => go(t, [{ transform: 'none' }, { transform: 'translateY(4px)', offset: .3 }, { transform: 'translateY(-1px)', offset: .65 }, { transform: 'none' }], { duration: 480, delay: at + 50 + i * 35, easing: 'ease-in-out', fill: 'none' }));
  go(dot, [{ transform: 'scale(0)' }, { transform: 'scale(1.9)', offset: .35 }, { transform: 'scale(1)' }], { duration: 520, delay: at, easing: 'ease-out' });
  ring(tx, ty, '#D3FA9D', 110, at, 750, 3);
  count(from, to, at + 60, 700, 4);
}

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Можно ли показать анимацию на этом устройстве */
export const canCelebrate = () => typeof Element !== 'undefined' && !!Element.prototype.animate && !still();

/** Вызывать после отрисовки главной. type — тип стула в записи (1–7) или 0; from, to — комфорт за 7 дней до и после */
export function celebrate({ type, from, to }) {
  if (!$('.hero-wrap')) return;
  $('.hero-wrap').closest('.screen').scrollTop = 0;
  if (type > 0 && $('.gdot.on')) land(from, to, type);
  else light(from, to);
}

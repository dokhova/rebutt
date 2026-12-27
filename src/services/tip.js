// Личный совет на устройстве: последний показанный и история — чтобы не повторяться и не спрашивать ИИ без новых записей.
const LS_TIP = 'gt_tip';

export function readTip() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_TIP) || 'null');
    return { tip: v && v.tip && Array.isArray(v.tip.rows) ? v.tip : null, tipHistory: v && Array.isArray(v.tipHistory) ? v.tipHistory : [] };
  } catch (_) { return { tip: null, tipHistory: [] }; }
}

export function writeTip(v) {
  try { localStorage.setItem(LS_TIP, JSON.stringify(v)); } catch (_) { /* приватный режим — останется до закрытия */ }
}

/** Меняется, когда меняется то, от чего зависит совет: день, записи (без фото), цели и ограничения из профиля */
export function tipKey(k, log, p) {
  const days = Object.keys(log).sort().slice(-31).map((d) => [d, (log[d].gut || []).map((g) => [g.type, g.sym, g.stress, g.color]), (log[d].meals || []).map((m) => [m.name, m.note, m.fiber]), log[d].water || 0]);
  const s = JSON.stringify([days, p.goals, p.other, p.sex, !!p.pregnant, !!p.feeding]);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return k + ':' + (h >>> 0).toString(36);
}

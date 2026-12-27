// POST /api/tip — личный совет после записи.
// Тело: { seen: [{ id, title, text }], candidates: id[], context } — считает domain/personal-tip.js, context — domain/ai-context.js
// Ответ: { card_id, title, text, seen_title, seen_text }
//
// ИИ здесь редактор, а не источник: выбирает карточку из candidates и пишет текст под человека. Факты — только из карточки
// (domain/evidence.js), сервер берёт её по id сам. Текст не прошёл проверку — отдаём готовый из карточки.
import { chatJSON, handler, SAFETY, ctxText } from './_lib/openai.js';
import { evidenceById } from '../src/domain/evidence.js';

export const config = { maxDuration: 60 };

const MAX = { title: 42, text: 170, seen_title: 42, seen_text: 110 };
const BANNED = /здоровь|врач|диагноз|лечени|вылеч|болезн|симптом|пациент|препарат|гарантир|точно помож|детокс|чистк|токсин|(^|[^а-яё])(надо|нужно|должн)/i;

/** Годится ли фраза ИИ: длина, без запрещённых слов, числа — только те, что есть в allowed; про исследования — только если карточка из исследования */
export function phraseOk(s, max, allowed = '', rct = false) {
  const t = String(s || '').trim();
  if (!t || t.length > max || BANNED.test(t)) return false;
  if ((t.match(/\d+/g) || []).some((n) => !(allowed.match(/\d+/g) || []).includes(n))) return false;
  return rct || !/исследовани|учён|доказан/i.test(t);
}

export function checkTip(r, cards) {
  const card = cards.find((c) => c.id === (r && r.card_id)) || cards[0];
  const rct = card.level === 'rct' || /исследовани|эксперимент/.test(card.fact);
  const own = r && r.card_id === card.id && phraseOk(r.title, MAX.title, card.fact, rct) && phraseOk(r.text, MAX.text, card.fact, rct);
  const seen = r && phraseOk(r.seen_title, MAX.seen_title) && (!r.seen_text || phraseOk(r.seen_text, MAX.seen_text));
  return {
    card_id: card.id,
    title: own ? r.title.trim() : card.title,
    text: own ? r.text.trim() : card.text,
    seen_title: seen ? r.seen_title.trim() : '',
    seen_text: seen ? String(r.seen_text || '').trim() : ''
  };
}

const RULES = ' Сейчас ты редактор личного совета после новой записи. Человек видит две строки: сверку (seen_title, seen_text) и совет (title, text).'
  + ' СВЕРКА: выбери из seen самое важное и скажи, что изменилось по сравнению с прошлыми записями. Можно назвать блюдо или день из записей. Не называй причину: совпадение — ещё не причина. Если seen пустой, оставь seen_title и seen_text пустыми.'
  + ' СОВЕТ: выбери одну карточку, которая лучше всего подходит именно этим записям, и привяжи её к тому, что человек ест и отмечает (например, добавить в его обычную овсянку). Факты — ТОЛЬКО из fact выбранной карточки: ничего не добавляй от себя, не усиливай, не обещай результат. Не советуй ничего, чего нет в карточке.'
  + ' ТОН: на «ты», коротко, просто, без восклицаний. Не определяй пол: избегай форм вроде «ела», «пил». Допустима одна сухая, тонкая ремарка в конце — узнаваемая бытовая ситуация. Никаких каламбуров, говорящего кишечника и туалетных шуток. Нет точной ремарки — не шути.'
  + ' Не пиши граммы, литры, проценты и расчёты. Заголовок совета — само действие. Длина: заголовки до 38 символов, text до 150, seen_text до 90.';

export default handler(async (body) => {
  const flags = ((body.context || {}).profile) || {};
  const profile = { pregnant: !!flags.pregnant, feeding: !!flags.breastfeeding };
  const cards = [...new Set(Array.isArray(body.candidates) ? body.candidates.slice(0, 5).map(String) : [])]
    .map(evidenceById).filter((c) => c && !(c.avoid && c.avoid(profile)));
  if (!cards.length) throw Object.assign(new Error('Нет подходящих советов'), { status: 400 });
  const seen = (Array.isArray(body.seen) ? body.seen.slice(0, 5) : []).map((x) => ({ title: String(x.title || '').slice(0, 80), text: String(x.text || '').slice(0, 160) }));
  const str = { type: 'string' };
  const r = await chatJSON({
    schemaName: 'tip',
    schema: {
      type: 'object', additionalProperties: false, required: ['card_id', 'title', 'text', 'seen_title', 'seen_text'],
      properties: { card_id: { type: 'string', enum: cards.map((c) => c.id) }, title: str, text: str, seen_title: str, seen_text: str }
    },
    system: SAFETY + RULES,
    user: 'Карточки (JSON): ' + JSON.stringify(cards.map(({ id, fact, title, text }) => ({ id, fact, example: title + '. ' + text })))
      + '\nseen (JSON): ' + JSON.stringify(seen) + '\nЗаписи человека (JSON): ' + ctxText(body.context)
  });
  const out = checkTip(r, cards);
  return seen.length ? out : { ...out, seen_title: '', seen_text: '' };
});

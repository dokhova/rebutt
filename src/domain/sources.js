// Откуда наши нормы и советы. Это показывается по «?» рядом с каждой нормой (partials/info-card.html).
// Правило: в приложении нет чисел и советов без источника из этого файла. Добавляешь норму — добавь сюда источник.

import { FIBER_WHO_G, WATER_EFSA_ML } from './targets.js';

const L = (ml) => (Math.round(ml / 100) / 10).toString().replace('.', ',') + ' л';

export const SOURCES = {
  who_fiber: { label: 'ВОЗ. Carbohydrate intake for adults and children, 2023', url: 'https://www.who.int/publications/i/item/9789240073593' },
  efsa_water: { label: 'EFSA. Dietary reference values for water, 2010', url: 'https://doi.org/10.2903/j.efsa.2010.1459' },
  heaton: { label: 'Heaton K. W. и др. Defecation frequency and timing, and stool form in the general population. Gut, 1992', url: 'https://gut.bmj.com/content/33/6/818' },
  nhanes: { label: 'Mitsuhashi S. и др. Normal bowel frequency and consistency in US adults (NHANES). Am J Gastroenterol, 2018', url: 'https://pubmed.ncbi.nlm.nih.gov/28762379/' },
  nice_ibs: { label: 'NICE. Irritable bowel syndrome in adults, QS114: питание и образ жизни', url: 'https://www.nice.org.uk/guidance/qs114/chapter/Quality-statement-3-Dietary-management' },
  nhs_periods: { label: 'NHS. Periods: длина цикла', url: 'https://www.nhs.uk/conditions/periods/' },
  nhs_cycle: { label: 'NHS. Periods and fertility in the menstrual cycle', url: 'https://www.nhs.uk/conditions/periods/fertility-in-the-menstrual-cycle/' },
  nhs_bowel: { label: 'NHS. Когда обратиться к специалисту: изменения стула, кровь, похудание', url: 'https://www.nhs.uk/conditions/bowel-cancer/symptoms/' },
  // идеи из «Что может помочь» (domain/suggestions.js)
  footstool: { label: 'Подставка под ноги: Modi R. M. и др. J Clin Gastroenterol, 2019', url: 'https://pubmed.ncbi.nlm.nih.gov/30346317/' },
  kiwi: { label: 'Киви и псиллиум: Gearry R. и др. Am J Gastroenterol, 2023', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10226473/' },
  coffee: { label: 'Кофе и кишечник: Brown S. R. и др. Gut, 1990', url: 'https://pubmed.ncbi.nlm.nih.gov/2338272/' },
  phone: { label: 'Телефон в туалете: исследование в PLOS One, 2025 (Harvard Gazette)', url: 'https://news.harvard.edu/gazette/story/2025/09/does-this-cellphone-habit-raise-risk-of-hemorrhoids' },
  walk: { label: 'Прогулка после еды при вздутии, 2021', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8035544/' },
  air: { label: 'NIDDK. Gas in the digestive tract: как глотать меньше воздуха', url: 'https://www.niddk.nih.gov/health-information/digestive-diseases/gas-digestive-tract/treatment' },
  breathing: { label: 'Дыхание животом при вздутии: Chakraborty S. Open Medicine, 2025', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12658723/' },
  plants: { label: 'Разные растения и микробы: American Gut Project, UC San Diego', url: 'https://microsetta.ucsd.edu/30-plants-per-week/' },
  colon_day: { label: 'Кишечник в течение суток: Gut, 1987', url: 'https://pubmed.ncbi.nlm.nih.gov/3817580/' }
};

/**
 * Карточки «?»: { title, text, sources: id[] }. title и text могут зависеть от ориентиров пользователя.
 * @param {{ waterMl: number, fiberG: number }} t — dailyTargets(profile)
 */
export function infoCards(t) {
  const fiber = {
    title: 'Клетчатка — ' + t.fiberG + ' г в день',
    text: 'ВОЗ советует взрослым не меньше ' + FIBER_WHO_G + ' г клетчатки в день: цельные злаки, овощи, фрукты, бобовые. Добавлять лучше постепенно — так меньше вздутия.',
    sources: ['who_fiber']
  };
  const water = {
    title: 'Жидкость — ' + L(t.waterMl) + ' в день',
    text: 'EFSA считает достаточным ' + L(WATER_EFSA_ML.f) + ' воды в день для женщин и ' + L(WATER_EFSA_ML.m) + ' для мужчин, при беременности — на ' + (WATER_EFSA_ML.pregnancy / 1000).toString().replace('.', ',') + ' л больше. Это вся вода за день: примерно пятая часть приходит с едой. В жару и при нагрузке нужно больше.',
    sources: ['efsa_water']
  };
  return {
    fiber: [fiber],
    water: [water],
    targets: [water, fiber],
    bristol: [{
      title: 'Форма стула: типы 3–4',
      text: 'Бристольская шкала делит стул на 7 типов. Типы 3–4 — самые обычные: мягкий, оформленный. 1–2 — твёрже и реже, 6–7 — жидкий. В исследовании в Бристоле «типичной» была форма лишь около 60% стулов, так что разовое отклонение — обычное дело.',
      sources: ['heaton']
    }],
    comfort: [{
      title: 'Комфорт за 7 дней',
      text: 'Ритм стула оценивают за неделю, а не за день: обычно это от 3 раз в неделю до 3 раз в день. Поэтому день без стула — не повод для тревоги. Цифра — среднее по самочувствию за последние 7 дней, сегодняшний день весит вдвое больше. Если записей за неделю достаточно, а стула было меньше 3 раз, цифра немного ниже. Это ориентир, не оценка специалиста.',
      sources: ['heaton', 'nhanes']
    }],
    cycle: [{
      title: 'Как считать день цикла',
      text: 'День 1 — первый день месячных. Цикл длится до следующих месячных: обычно от 21 до 40 дней, у каждой по-своему. Точная дата не обязательна — поставьте примерно. Когда отметите месячные в записи, день цикла пересчитается сам.',
      sources: ['nhs_cycle', 'nhs_periods']
    }],
    tips: [{
      title: 'Откуда эти идеи',
      text: 'Мы смотрим на твои записи за две недели и добавляем то, что проверяли в исследованиях. Часть из них небольшие, поэтому это идеи, а не правила. Совпадение в записях ещё не причина. Кровь или чёрный цвет стула, сильная боль, похудание без причины, изменения стула, которые не проходят, — повод обратиться к специалисту.',
      sources: ['nhs_bowel'] // плюс источники советов, которые сейчас на экране (views/shell.js)
    }]
  };
}

// Pure study logic: no DOM, network or storage, so it can be unit tested.

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
// Wait after reaching each level. A miss goes back to level 0 and returns in a few seconds.
const INTERVALS = [5_000, MIN, 10 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 90 * DAY];
export const MASTERED = 4;

export const normalize = (s) => s.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').normalize('NFC').toLowerCase();

// 53-bit string hash (cyrb53). Identifies a line by its text, so repeated choruses share
// one card and progress survives small layout changes in the lyrics.
export function lineKey(text) {
  const s = normalize(text);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

// Intl.Segmenter also finds words in Japanese and Chinese, which don't use spaces.
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
export const words = (text) => [...segmenter.segment(text)].filter((s) => s.isWordLike && normalize(s.segment));

export function parseLyrics(text) {
  return text.split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\[.*\]$/.test(l) && normalize(l))
    .map((l) => ({ key: lineKey(l), text: l, quizzable: words(l).length >= 3 }));
}

export function uniqueCards(lines) {
  return [...new Map(lines.filter((l) => l.quizzable).map((l) => [l.key, l])).values()];
}

export function detectLanguage(text) {
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Han}/u.test(text)) return 'zh-CN';
  if (/\p{Script=Cyrillic}/u.test(text)) return 'ru';
  return 'en';
}

export function makeCloze(text, random = Math.random) {
  const all = words(text);
  const long = all.filter((w) => normalize(w.segment).length > 3);
  const pool = long.length ? long : all;
  const pick = pool[Math.floor(random() * pool.length)];
  return { before: text.slice(0, pick.index), answer: pick.segment, after: text.slice(pick.index + pick.segment.length) };
}

export const isCorrect = (given, answer) => normalize(given) === normalize(answer);

export function grade(level, correct, now) {
  const next = correct ? level + 1 : 0;
  return { level: next, nextReview: now + INTERVALS[Math.min(next, INTERVALS.length - 1)] };
}

const due = (r, now) => !r || r.nextReview <= now;

// Started lines come before new ones, longest overdue first, then song order.
export function nextCard(cards, reviews, now) {
  return cards.filter((c) => due(reviews[c.key], now))
    .sort((a, b) => (reviews[a.key]?.nextReview ?? Infinity) - (reviews[b.key]?.nextReview ?? Infinity) || 0)[0] || null;
}

export function stats(cards, reviews, now) {
  const seen = cards.map((c) => reviews[c.key]).filter(Boolean);
  return {
    total: cards.length,
    due: cards.filter((c) => due(reviews[c.key], now)).length,
    learned: seen.filter((r) => r.level > 0).length,
    mastered: seen.filter((r) => r.level >= MASTERED).length,
    nextAt: seen.length ? Math.min(...seen.map((r) => r.nextReview)) : null,
  };
}

export function untilText(ms) {
  const [n, unit] = ms < MIN ? [Math.max(1, Math.ceil(ms / 1000)), 'second']
    : ms < 60 * MIN ? [Math.ceil(ms / MIN), 'minute']
    : ms < DAY ? [Math.ceil(ms / (60 * MIN)), 'hour'] : [Math.ceil(ms / DAY), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

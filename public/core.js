// Pure study logic: no DOM, network or storage, so it can be unit tested.

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
// Wait after reaching each level. The first entry is the short pause after a miss.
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

// `prev` is the line sung just before, used as the cue when recalling a line.
export function parseLyrics(text) {
  return text.split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\[.*\]$/.test(l) && normalize(l))
    .map((l, i, all) => ({ key: lineKey(l), text: l, prev: all[i - 1] || '', quizzable: words(l).length >= 3 }));
}

export function uniqueCards(lines) {
  const seen = new Set();
  return lines.filter((l) => l.quizzable && !seen.has(l.key) && seen.add(l.key));
}

export function detectLanguage(text) {
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Han}/u.test(text)) return 'zh-CN';
  if (/\p{Script=Cyrillic}/u.test(text)) return 'ru';
  return 'en';
}

// Questions get harder as a line is learned: one word, then the second half, then all of it.
export function makeQuestion(text, level, random = Math.random) {
  const all = words(text);
  let first, last, kind;
  if (level < 2) {
    const long = all.filter((w) => normalize(w.segment).length > 3);
    const pool = long.length ? long : all;
    first = last = pool[Math.floor(random() * pool.length)];
    kind = 'word';
  } else {
    first = all[level < MASTERED ? Math.floor(all.length / 2) : 0];
    last = all.at(-1);
    kind = level < MASTERED ? 'phrase' : 'line';
  }
  const end = last.index + last.segment.length;
  return { kind, before: text.slice(0, first.index), answer: text.slice(first.index, end), after: text.slice(end) };
}

export const firstLetters = (answer) => words(answer).map((w) => `${[...w.segment][0]}…`).join(' ');

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

// Ignores case, accents, spacing and punctuation, and forgives one typo per 8 characters.
export function isCorrect(given, answer) {
  const [a, b] = [[...normalize(given)], [...normalize(answer)]];
  const allowed = Math.floor(b.length / 8);
  return a.length > 0 && Math.abs(a.length - b.length) <= allowed && editDistance(a, b) <= allowed;
}

// outcome: 'correct' moves up, 'hint' (right with help) slips one level, 'wrong' slips two and returns at once.
export function grade(level, outcome, now) {
  const next = outcome === 'correct' ? level + 1 : Math.max(0, level - (outcome === 'hint' ? 1 : 2));
  const wait = outcome === 'wrong' ? 0 : Math.max(1, Math.min(next, INTERVALS.length - 1));
  return { level: next, nextReview: now + INTERVALS[wait] };
}

// In the functions below, reviewOf(card) returns the saved review, or undefined for a new line.
const due = (r, now) => !r || r.nextReview <= now;

// Started lines come before new ones, longest overdue first, then song order.
export function nextCard(cards, reviewOf, now) {
  const at = (c) => reviewOf(c)?.nextReview ?? Number.MAX_SAFE_INTEGER;
  return cards.filter((c) => due(reviewOf(c), now)).sort((a, b) => at(a) - at(b))[0] || null;
}

export function stats(cards, reviewOf, now) {
  const seen = cards.map(reviewOf).filter(Boolean);
  return {
    total: cards.length,
    due: cards.filter((c) => due(reviewOf(c), now)).length,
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

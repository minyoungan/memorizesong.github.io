import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from '../public/core.js';

test('parses lyrics, dropping headers and blanks, and shares repeated lines', () => {
  const lines = core.parseLyrics('[Chorus]\r\nThe quick brown fox\n\n  Oh yeah \n♪\nthe quick, brown fox!');
  assert.deepEqual(lines.map((l) => l.text), ['The quick brown fox', 'Oh yeah', 'the quick, brown fox!']);
  assert.equal(lines[0].key, lines[2].key);
  assert.match(lines[0].key, /^[0-9a-f]{14}$/);
  assert.equal(core.uniqueCards(lines).length, 1);
});

test('blanks a whole word, including contractions and non-Latin scripts', () => {
  for (const text of ["You don't know, my friend", '나는 오늘 노래를 부른다', '私は毎日歌を歌います', '我今天想唱一首歌']) {
    const [line] = core.parseLyrics(text);
    assert.ok(line.quizzable, text);
    for (const r of [0, 0.5, 0.99]) {
      const c = core.makeCloze(text, () => r);
      assert.equal(c.before + c.answer + c.after, text);
      assert.ok(core.normalize(c.answer), text);
    }
  }
});

test('answers ignore case, accents and punctuation', () => {
  assert.ok(core.isCorrect(' DONT ', "don't"));
  assert.ok(core.isCorrect('cafe', 'Café'));
  assert.ok(core.isCorrect('노래를', '노래를'));
  assert.ok(!core.isCorrect('노래', '노래를'));
  assert.ok(!core.isCorrect('', 'word'));
});

test('schedules reviews further apart, and misses soon', () => {
  let level = 0, last = 0;
  for (let i = 0; i < 12; i++) {
    const r = core.grade(level, true, 0);
    assert.ok(r.nextReview >= last);
    ({ level, nextReview: last } = r);
  }
  assert.deepEqual(core.grade(5, false, 0), { level: 0, nextReview: 5000 });
});

test('picks overdue lines before new ones and skips future ones', () => {
  const cards = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
  const reviews = { b: { level: 1, nextReview: 50 }, c: { level: 1, nextReview: 20 }, d: { level: 1, nextReview: 999 } };
  assert.equal(core.nextCard(cards, reviews, 100).key, 'c');
  assert.equal(core.nextCard(cards, {}, 100).key, 'a');
  assert.equal(core.nextCard([cards[3]], reviews, 100), null);
  assert.deepEqual(core.stats(cards, reviews, 100), { total: 4, due: 3, learned: 3, mastered: 0, nextAt: 20 });
});

test('detects languages', () => {
  assert.deepEqual(['hello', '안녕 baby', 'こんにちは世界', '你好', 'привет'].map(core.detectLanguage), ['en', 'ko', 'ja', 'zh-CN', 'ru']);
});

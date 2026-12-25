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

test('gives each card its preceding line, using the first occurrence', () => {
  const cards = core.uniqueCards(core.parseLyrics('one two three\nfour five six\none two three'));
  assert.deepEqual(cards.map((c) => [c.text, c.prev]), [['one two three', ''], ['four five six', 'one two three']]);
});

test('questions grow from a word to the whole line, in any script', () => {
  for (const text of ["You don't know, my friend!", '나는 오늘 노래를 부른다', '私は毎日歌を歌います', '我今天想唱一首歌']) {
    assert.ok(core.parseLyrics(text)[0].quizzable, text);
    for (const level of [0, 1, 2, 3, 4, 9]) {
      for (const r of [0, 0.5, 0.99]) {
        const q = core.makeQuestion(text, level, () => r);
        assert.equal(q.before + q.answer + q.after, text);
        assert.equal(q.kind, level < 2 ? 'word' : level < 4 ? 'phrase' : 'line');
        assert.ok(core.normalize(q.answer), text);
      }
    }
  }
  assert.equal(core.makeQuestion('You know me well!', 2).answer, 'me well');
  assert.equal(core.makeQuestion('You know me well!', 4).answer, 'You know me well');
  assert.equal(core.firstLetters('me well'), 'm… w…');
});

test('answers ignore case, accents and punctuation, and allow small slips in long ones', () => {
  assert.ok(core.isCorrect(' DONT ', "don't"));
  assert.ok(core.isCorrect('cafe', 'Café'));
  assert.ok(core.isCorrect('노래를', '노래를'));
  assert.ok(!core.isCorrect('노래', '노래를'));
  assert.ok(!core.isCorrect('', 'word'));
  assert.ok(!core.isCorrect('live', 'love'));
  assert.ok(core.isCorrect('and never brougt to mind', 'And never brought to mind?'));
  assert.ok(!core.isCorrect('and never came to mind', 'And never brought to mind?'));
});

test('schedules reviews further apart; hints and misses cost levels', () => {
  let level = 0, last = 0;
  for (let i = 0; i < 12; i++) {
    const r = core.grade(level, 'correct', 0);
    assert.ok(r.nextReview >= last);
    ({ level, nextReview: last } = r);
  }
  assert.deepEqual(core.grade(5, 'wrong', 0), { level: 3, nextReview: 5000 });
  assert.deepEqual(core.grade(1, 'wrong', 0), { level: 0, nextReview: 5000 });
  assert.deepEqual(core.grade(0, 'hint', 0), { level: 0, nextReview: 60_000 });
  assert.deepEqual(core.grade(3, 'hint', 0), { level: 2, nextReview: 600_000 });
});

test('picks overdue lines before new ones and skips future ones', () => {
  const cards = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
  const reviews = { b: { level: 1, nextReview: 50 }, c: { level: 1, nextReview: 20 }, d: { level: 1, nextReview: 999 } };
  const of = (c) => reviews[c.key];
  assert.equal(core.nextCard(cards, of, 100).key, 'c');
  assert.equal(core.nextCard(cards, () => undefined, 100).key, 'a');
  assert.equal(core.nextCard([cards[3]], of, 100), null);
  assert.deepEqual(core.stats(cards, of, 100), { total: 4, due: 3, learned: 3, mastered: 0, nextAt: 20 });
});

test('detects languages', () => {
  assert.deepEqual(['hello', '안녕 baby', 'こんにちは世界', '你好', 'привет'].map(core.detectLanguage), ['en', 'ko', 'ja', 'zh-CN', 'ru']);
});

// 課題文と出題順の単体テスト: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenize } = require('../js/romaji.js');
const SENTENCES = require('../js/sentences.js');
const { shuffleRound } = require('../js/order.js');

test('課題文は200文', () => {
  assert.equal(SENTENCES.length, 200);
});

test('読みはひらがなと「ー」だけで、すべてトークン化できる', () => {
  for (const s of SENTENCES) {
    assert.match(s.reading, /^[ぁ-ゖー]+$/, s.text);
    assert.doesNotThrow(() => tokenize(s.reading), s.text);
  }
});

test('かなの長さは 8〜22 文字', () => {
  for (const s of SENTENCES) {
    assert.ok(s.reading.length >= 8 && s.reading.length <= 22, `${s.reading} (${s.reading.length})`);
  }
});

test('表示テキストと読みに重複がない', () => {
  assert.equal(new Set(SENTENCES.map(s => s.text)).size, SENTENCES.length);
  assert.equal(new Set(SENTENCES.map(s => s.reading)).size, SENTENCES.length);
});

// 周をまたいで n 周ぶん出題した列を返す（app.js の nextSentence と同じ使い方）
function play(items, rounds) {
  const out = [];
  let order = [];
  for (let r = 0; r < rounds; r++) {
    order = shuffleRound(items, order[items.length - 1]);
    out.push(order);
  }
  return out;
}

test('出題順: 各周で全文が1回ずつ出て、何周しても隣り合う2文が同じにならない', () => {
  for (const n of [1, 2, 3, 5, 200]) {
    const items = Array.from({ length: n }, (_, i) => ({ i }));
    const rounds = play(items, n <= 5 ? 5000 : 200);
    for (const round of rounds) {
      assert.equal(round.length, n);
      assert.equal(new Set(round).size, n);
      assert.ok(round.every(x => items.includes(x)));
    }
    if (n === 1) continue;
    const flat = rounds.flat();
    for (let k = 1; k < flat.length; k++) assert.notEqual(flat[k], flat[k - 1], `n=${n} k=${k}`);
  }
});

test('出題順: 先頭が直前の文と同じになる乱数でも入れ替わる、元の配列は変えない', () => {
  const items = ['a', 'b', 'c'];
  // Math.random が常に 0 を返すと Fisher-Yates の結果は b, c, a
  const zero = () => 0;
  assert.deepEqual(shuffleRound(items, 'x', zero), ['b', 'c', 'a']);
  assert.deepEqual(shuffleRound(items, 'b', zero), ['c', 'b', 'a']);
  assert.deepEqual(items, ['a', 'b', 'c']);
  assert.deepEqual(shuffleRound([], 'a'), []);
  assert.deepEqual(shuffleRound(['a'], 'a'), ['a']);
});

test('出題順: 2周目の先頭の分布が偏りすぎない（直前の文以外はほぼ均等）', () => {
  const items = ['a', 'b', 'c', 'd'];
  const count = { a: 0, b: 0, c: 0, d: 0 };
  for (let k = 0; k < 8000; k++) count[shuffleRound(items, 'a')[0]]++;
  assert.equal(count.a, 0);
  for (const x of 'bcd') assert.ok(count[x] > 2300 && count[x] < 3000, JSON.stringify(count));
});

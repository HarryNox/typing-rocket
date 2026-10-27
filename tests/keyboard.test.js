// キーボード図の割り当ての単体テスト: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { keysFor, fingersFor } = require('../js/keyboard.js');

test('ホームポジションの担当指', () => {
  const want = {
    L5: '1qaz', L4: '2wsx', L3: '3edc', L2: '4rfv5tgb',
    R2: '6yhn7ujm', R3: '8ik,', R4: '9ol.', R5: '0p;/-'
  };
  for (const f of Object.keys(want)) {
    for (const k of want[f]) {
      assert.deepEqual(keysFor(k), [k]);
      assert.deepEqual(fingersFor(k), [f], k);
    }
  }
  assert.deepEqual(fingersFor('A'), ['L5']);
  assert.deepEqual(fingersFor(' '), ['R1']);
});

test('シフト付きの記号は反対側のシフトと組み合わせる、図にない文字は光らない', () => {
  assert.deepEqual(keysFor('?'), ['/', 'ShiftL']);
  assert.deepEqual(fingersFor('?'), ['R5', 'L5']);
  assert.deepEqual(keysFor('!'), ['1', 'ShiftR']);
  assert.deepEqual(keysFor(undefined), []);
  assert.deepEqual(keysFor('\t'), []);
});

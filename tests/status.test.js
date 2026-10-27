// プレイ画面の調子表示（オーラ / 煙）の判定: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/status.js');

// 3分・目標150文字。60秒経過時点で 50 文字なら予測ちょうど 150
const at = (correct, miss, elapsedMs = 60000) => S.classify({ correct, miss, elapsedMs, totalMs: 180000, target: 150 });

test('序盤（経過5秒未満・打鍵10未満）はニュートラル', () => {
  assert.equal(at(40, 30, 4999), 'neutral');
  assert.equal(at(40, 0, 4999), 'neutral');
  assert.equal(at(9, 0, 5000), 'neutral');
  assert.equal(at(5, 4, 30000), 'neutral'); // ミス込みでも10打鍵未満
  assert.equal(at(10, 0, 5000), 'aura');   // 5秒・10打鍵から判定（予測 360）
});

test('正タイプ率: 95%ちょうどはオーラ、未満は煙', () => {
  assert.equal(at(95, 5), 'aura');
  assert.equal(at(94, 5), 'smoke');
  assert.equal(at(190, 10), 'aura');
  assert.equal(at(189, 10), 'smoke');
});

test('ペース: 予測ちょうど目標はオーラ、1文字でも足りなければ煙', () => {
  assert.equal(at(50, 0), 'aura');
  assert.equal(at(49, 0), 'smoke');
  // 経過時間側の境界: 50文字で 60000ms ちょうどは間に合い、1ms でも過ぎると不足
  assert.equal(at(50, 0, 60001), 'smoke');
  // 1分・目標50・10秒: 9文字は予測 54 で間に合うが率 90% で煙、19文字なら率 95% でオーラ
  assert.equal(S.classify({ correct: 9, miss: 1, elapsedMs: 10000, totalMs: 60000, target: 50 }), 'smoke'); // 90%
  assert.equal(S.classify({ correct: 19, miss: 1, elapsedMs: 10000, totalMs: 60000, target: 50 }), 'aura');
});

test('率とペースの両方が足りないと濃い煙', () => {
  assert.equal(at(49, 5), 'smoke-heavy');
  assert.equal(at(50, 5), 'smoke');      // ペースは足りる
  assert.equal(at(49, 2), 'smoke');      // 率は足りる (49/51 = 96%)
  assert.equal(at(10, 40), 'smoke-heavy');
});

test('smooth: 新しい状態が HOLD_MS 続くまで表示を変えない', () => {
  const H = S.HOLD_MS;
  let t = S.smooth(null, 'neutral', 0);
  assert.equal(t.shown, 'neutral');
  t = S.smooth(t, 'aura', 1000);
  assert.equal(t.shown, 'neutral');
  t = S.smooth(t, 'aura', 1000 + H - 1);
  assert.equal(t.shown, 'neutral');
  t = S.smooth(t, 'aura', 1000 + H);
  assert.equal(t.shown, 'aura');
  // 一瞬だけ煙の条件になっても切り替わらず、元に戻れば待ちも消える
  t = S.smooth(t, 'smoke', 5000);
  t = S.smooth(t, 'aura', 5000 + H);
  assert.equal(t.shown, 'aura');
  t = S.smooth(t, 'smoke', 7000 + H);
  assert.equal(t.shown, 'aura');
  // 途中で別の状態に変わると待ち時間はやり直し
  t = S.smooth(t, 'smoke-heavy', 7000 + H + 1000);
  t = S.smooth(t, 'smoke-heavy', 7000 + 2 * H + 999);
  assert.equal(t.shown, 'aura');
  t = S.smooth(t, 'smoke-heavy', 7000 + 2 * H + 1000);
  assert.equal(t.shown, 'smoke-heavy');
});

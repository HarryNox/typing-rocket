// ロジックの単体テスト: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { Matcher } = require('../js/romaji.js');
const SENTENCES = require('../js/sentences.js');
const R = require('../js/rocket.js');

function typeAll(reading, keys) {
  const m = new Matcher(reading);
  let miss = 0;
  for (const k of keys) if (!m.input(k)) miss++;
  return { done: m.done, miss };
}

test('表記ゆれ: shi/si, tsu/tu, chi/ti, fu/hu, ji/zi がすべて受理される', () => {
  for (const [reading, variants] of [
    ['し', ['shi', 'si', 'ci']],
    ['つ', ['tsu', 'tu']],
    ['ち', ['chi', 'ti']],
    ['ふ', ['fu', 'hu']],
    ['じ', ['ji', 'zi']],
    ['しゃ', ['sha', 'sya', 'shixya', 'silya']],
    ['ちょ', ['cho', 'tyo', 'cyo']],
    ['じゅ', ['ju', 'zyu', 'jyu']]
  ]) {
    for (const v of variants) assert.deepEqual(typeAll(reading, v), { done: true, miss: 0 }, `${reading} = ${v}`);
  }
});

test('ん: nn / n\' / 子音前の単独 n', () => {
  assert.deepEqual(typeAll('ほんを', 'honnwo'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('ほんを', "hon'wo"), { done: true, miss: 0 });
  assert.deepEqual(typeAll('ほんを', 'honwo'), { done: true, miss: 0 });
  // 母音・y の前の単独 n は不可（honya は ほにゃ になってしまう）
  assert.equal(typeAll('ほんや', 'honya').done, false);
  assert.deepEqual(typeAll('ほんや', 'honnya'), { done: true, miss: 0 });
  assert.equal(typeAll('こんい', 'koni').done, false);
  assert.deepEqual(typeAll('こんい', 'konni'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('てんき', 'tenki'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('てんき', 'tennki'), { done: true, miss: 0 });
  // 文末の ん は nn が必要
  assert.equal(typeAll('ぱん', 'pan').done, false);
  assert.deepEqual(typeAll('ぱん', 'pann'), { done: true, miss: 0 });
});

test('っ: 子音の重ね・xtu・tchi', () => {
  assert.deepEqual(typeAll('いって', 'itte'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('いって', 'ixtute'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('まっちゃ', 'maccha'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('まっちゃ', 'matcha'), { done: true, miss: 0 });
  assert.deepEqual(typeAll('まっちゃ', 'mattya'), { done: true, miss: 0 });
});

test('ミス打鍵は進まずカウントされる', () => {
  const m = new Matcher('か');
  assert.equal(m.input('x'), false);
  assert.equal(m.guide().typed, '');
  assert.equal(m.input('k'), true);
  assert.equal(m.input('a'), true);
  assert.equal(m.done, true);
});

test('全課題文がガイド通りに打ち切れる（打鍵数 = ガイド長）', () => {
  for (const s of SENTENCES) {
    const guide = new Matcher(s.reading).guide().rest;
    assert.deepEqual(typeAll(s.reading, guide), { done: true, miss: 0 }, s.reading);
  }
});

test('目標文字数は 50 × 分', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(R.targetChars), [50, 100, 150, 200, 250]);
});

test('判定: 4パターンと境界値', () => {
  // 0打鍵で時間切れ
  const zero = R.judge(0, 0, 1);
  assert.equal(zero.outcome, 'nolaunch');
  assert.equal(zero.rate, 0);
  // 目標ちょうど（3分150文字、ミス0）→ クリア、1文字足りないと発射失敗
  assert.equal(R.judge(150, 0, 3).outcome, 'clear');
  assert.equal(R.judge(149, 0, 3).outcome, 'nolaunch');
  // 正タイプ率ちょうど 95%: 190/(190+10)
  assert.equal(R.judge(190, 10, 3).outcome, 'clear');
  assert.equal(R.judge(189, 10, 3).outcome, 'tilted'); // 94.97%
  // 正タイプ率ちょうど 80%: 200/(200+50)
  assert.equal(R.judge(200, 50, 3).outcome, 'tilted');
  assert.equal(R.judge(200, 51, 3).outcome, 'crash'); // 79.68%
  // 正タイプ率が低くても文字数不足が優先
  assert.equal(R.judge(100, 100, 3).outcome, 'nolaunch');
  // 浮動小数で誤差が出やすい値でも 95% ちょうどはクリア（57/60 = 0.95）
  assert.equal(R.judge(57, 3, 1).outcome, 'clear');
});

test('傾きは正タイプ率に対して連続・単調減少', () => {
  let prev = Infinity;
  for (let r = 0; r <= 1.00001; r += 0.001) {
    const d = R.tiltDeg(r);
    assert.ok(d <= prev + 1e-9, `rate ${r}`);
    if (prev !== Infinity) assert.ok(prev - d < 0.3, `jump at ${r}`);
    prev = d;
  }
  assert.equal(R.tiltDeg(1), 0);
  assert.ok(Math.abs(R.tiltDeg(0.95) - 5) < 1e-9);
  assert.ok(Math.abs(R.tiltDeg(0.80) - 35) < 1e-9);
});

function simulate(correct, miss, min) {
  const j = R.judge(correct, miss, min);
  const plan = R.flightPlan(j);
  const poses = [];
  for (let t = 0; t <= plan.duration + 0.5; t += 0.05) poses.push(R.pose(plan, t));
  return { j, plan, poses, last: poses[poses.length - 1], maxY: Math.max(...poses.map(p => p.y)), maxAngle: Math.max(...poses.map(p => Math.abs(p.angle))) };
}

test('軌道: 文字数不足 → 少し浮いて倒れて爆発', () => {
  const s = simulate(100, 2, 3);
  assert.equal(s.plan.outcome, 'nolaunch');
  assert.ok(s.maxY > 0 && s.plan.peakAltM <= 20, `hop ${s.plan.peakAltM}m`);
  assert.equal(s.last.exploded, true);
  assert.equal(s.last.angle, 90);
  // 0打鍵なら浮かずにその場で倒れる
  const z = simulate(0, 0, 3);
  assert.equal(z.maxY, 0);
  assert.equal(z.last.exploded, true);
});

test('軌道: 80%未満 → 上昇後に横へそれて墜落', () => {
  const s = simulate(200, 86, 3);
  assert.equal(s.plan.outcome, 'crash');
  assert.ok(s.maxY > 100);
  assert.ok(s.maxAngle > 90);
  assert.ok(s.last.x > 100);
  assert.equal(s.last.y, 0);
  assert.equal(s.last.exploded, true);
});

test('軌道: 80〜95% → 傾いて上昇し、到達高度（宇宙）で爆発', () => {
  const s = simulate(200, 27, 3);
  assert.equal(s.plan.outcome, 'tilted');
  assert.equal(s.last.exploded, true);
  assert.equal(s.last.inSpace, true);
  assert.ok(s.last.angle > 5 && s.last.angle <= 35, `angle ${s.last.angle}`);
  // 爆発するまでは上昇し続け、爆発後は到達高度にとどまる（落ちない）
  const boom = s.poses.findIndex(p => p.exploded);
  assert.ok(boom > 0);
  for (let i = 1; i < boom; i++) assert.ok(s.poses[i].y >= s.poses[i - 1].y);
  assert.equal(s.poses[boom - 1].flame, 1);
  for (const p of s.poses.slice(boom)) {
    assert.equal(p.alt, 200 * 2000);
    assert.equal(p.y, s.maxY);
    assert.equal(p.flame, 0);
  }
  // 爆発時点で空は宇宙の暗さ（高度 100km 以上）
  assert.ok(s.poses[boom].alt >= 100 * 1000);
  // 傾きは正タイプ率で変わる（81% は 94% より大きく傾く）
  const a81 = simulate(200, 47, 3), a94 = simulate(200, 13, 3);
  assert.equal(a81.plan.outcome, 'tilted');
  assert.equal(a94.plan.outcome, 'tilted');
  assert.ok(a81.last.angle > a94.last.angle + 20, `${a81.last.angle} vs ${a94.last.angle}`);
  assert.ok(a81.last.x > a94.last.x);
  assert.equal(R.messageFor(s.j).title, '宇宙で爆発');
});

test('軌道: 95%以上 → ほぼ真上に到達', () => {
  const s = simulate(220, 4, 3);
  assert.equal(s.plan.outcome, 'clear');
  assert.equal(s.last.exploded, false);
  assert.ok(s.last.angle <= 5);
  assert.equal(s.last.alt, 220 * 2000);
});

test('到達高度は文字数に比例', () => {
  const a = R.flightPlan(R.judge(150, 0, 3)).peakAltM;
  const b = R.flightPlan(R.judge(300, 0, 3)).peakAltM;
  assert.equal(b, a * 2);
});

test('最高高度: 墜落・発射失敗では爆発後も最高高度 = 結果表の値 (peakAltM) を保つ', () => {
  for (const [c, m] of [[200, 86], [100, 2], [220, 4], [200, 27], [0, 0]]) {
    const s = simulate(c, m, 3);
    for (let i = 1; i < s.poses.length; i++) {
      assert.ok(s.poses[i].maxAlt >= s.poses[i - 1].maxAlt - 1e-6, `${s.plan.outcome} maxAlt 単調増加`);
      assert.ok(s.poses[i].maxAlt >= s.poses[i].alt - 1e-6);
    }
    assert.equal(R.formatAlt(s.last.maxAlt), R.formatAlt(s.plan.peakAltM), s.plan.outcome);
  }
  const crash = simulate(200, 86, 3);
  assert.equal(crash.last.alt, 0);
  assert.equal(crash.last.maxAlt, crash.plan.peakAltM);
});

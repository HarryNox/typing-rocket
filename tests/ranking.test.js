// ランキング規則（週の区切り・検証・並び順）の単体テスト: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../worker/rules.js');
const jst = s => Date.parse(s + '+09:00'); // 日本時間の日時を ms に

test('週の区切り: 月曜 0:00 JST で切り替わる（日曜 23:59 と月曜 0:00 の境界）', async () => {
  const { weekKey } = await load();
  assert.equal(weekKey(jst('2026-11-01T23:59:59.999')), '2026-10-26'); // 日曜の最後
  assert.equal(weekKey(jst('2026-11-02T00:00:00')), '2026-11-02');     // 月曜 0:00
  assert.equal(weekKey(jst('2026-10-26T00:00:00')), '2026-10-26');
  assert.equal(weekKey(jst('2026-10-28T12:00:00')), '2026-10-26');
});

test('週の区切り: UTC との 9 時間差', async () => {
  const { weekKey } = await load();
  // 月曜 0:00 JST = 日曜 15:00 UTC
  assert.equal(weekKey(Date.parse('2026-11-01T14:59:59.999Z')), '2026-10-26');
  assert.equal(weekKey(Date.parse('2026-11-01T15:00:00Z')), '2026-11-02');
  // UTC ではまだ月曜でも、JST の週はすでに同じ月曜から（UTC 月曜 0:00 = JST 月曜 9:00）
  assert.equal(weekKey(Date.parse('2026-11-02T00:00:00Z')), '2026-11-02');
  // UTC の日曜 23:00 は JST 月曜 8:00
  assert.equal(weekKey(Date.parse('2026-11-08T23:00:00Z')), '2026-11-09');
});

test('週の区切り: 年・月をまたぐ週', async () => {
  const { weekKey, weekLabel } = await load();
  assert.equal(weekKey(jst('2027-01-01T10:00:00')), '2026-12-28');
  assert.equal(weekLabel('2026-12-28'), '2026/12/28〜2027/1/3');
  assert.equal(weekLabel('2026-10-26'), '2026/10/26〜11/1');
  assert.equal(weekLabel('2026-11-02'), '2026/11/2〜11/8');
  assert.equal(weekKey(jst('2028-02-29T00:00:00')), '2028-02-28'); // うるう年
});

test('週キーの検証と前後の週', async () => {
  const { isWeekKey, shiftWeek } = await load();
  assert.equal(isWeekKey('2026-10-26'), true);
  for (const k of ['2026-10-27', '2026-02-30', '2026-1-5', 'current', '', null, 20261026, "2026-10-26' OR 1=1"]) {
    assert.equal(isWeekKey(k), false, String(k));
  }
  assert.equal(shiftWeek('2026-10-26', -1), '2026-10-19');
  assert.equal(shiftWeek('2026-12-28', 1), '2027-01-04');
});

test('ニックネーム: 前後空白を除き 1〜12 文字、制御文字は不可', async () => {
  const { normalizeNickname } = await load();
  assert.equal(normalizeNickname('  はる  '), 'はる');
  assert.equal(normalizeNickname('あ'.repeat(12)), 'あ'.repeat(12));
  assert.equal(normalizeNickname('あ'.repeat(13)), null);
  assert.equal(normalizeNickname('abcdefghijklm'), null);
  assert.equal(normalizeNickname('   '), null);
  assert.equal(normalizeNickname(''), null);
  assert.equal(normalizeNickname(12), null);
  assert.equal(normalizeNickname(undefined), null);
  for (const bad of ['a\nb', 'a\tb', 'a\u0000b', 'a\u007fb', 'a‮b', 'a​b', 'a b']) {
    assert.equal(normalizeNickname(bad), null, JSON.stringify(bad));
  }
  // HTML 風の文字列は文字としては受け付ける（表示側で textContent を使う）
  assert.equal(normalizeNickname('<b>x</b>'), '<b>x</b>');
});

test('登録内容の検証: 正常値', async () => {
  const { validateScore } = await load();
  assert.deepEqual(validateScore({ minutes: 3, correct: 190, miss: 10, nickname: ' a ' }),
    { ok: true, value: { minutes: 3, correct: 190, miss: 10, nickname: 'a' } });
  assert.equal(validateScore({ minutes: 1, correct: 600, miss: 0, nickname: 'a' }).ok, true);   // 上限ちょうど
  assert.equal(validateScore({ minutes: 5, correct: 250, miss: 0, nickname: 'a' }).ok, true);
});

test('登録内容の検証: 打ち上げ成功（クリア）のときだけ登録できる。境界はクリア判定と同じ', async () => {
  const { validateScore } = await load();
  const R = require('../js/rocket.js');
  const v = (minutes, correct, miss) => validateScore({ minutes, correct, miss, nickname: 'a' });
  for (let m = 1; m <= 5; m++) {
    const t = 50 * m;
    // 文字数: 目標ちょうどは可、1文字足りないと不可（100%でも）
    assert.equal(v(m, t, 0).ok, true, `${m}分 ${t}文字`);
    assert.deepEqual(v(m, t - 1, 0), { ok: false, error: 'not_cleared' }, `${m}分 ${t - 1}文字`);
    // 正タイプ率: 95%ちょうどは可、それ未満は不可（miss = correct/19 で 95%）
    const c = Math.ceil(t / 19) * 19; // 目標以上の19の倍数にして 95% ちょうどを作る
    assert.equal(v(m, c, c / 19).ok, true, `${m}分 ${c}/${c / 19}`);
    assert.deepEqual(v(m, c, c / 19 + 1), { ok: false, error: 'not_cleared' }, `${m}分 ${c}/${c / 19 + 1}`);
  }
  assert.equal(v(3, 190, 10).ok, true);                                // 95.0%
  assert.deepEqual(v(3, 949, 51), { ok: false, error: 'not_cleared' }); // 94.9%
  assert.equal(v(3, 950, 50).ok, true);                                // 95.0%
  assert.equal(v(3, 150, 7).ok, true);                                 // 150文字 95.5%
  assert.deepEqual(v(3, 150, 8), { ok: false, error: 'not_cleared' }); // 150文字 94.9%
  // 宇宙で爆発（約88%）・発射失敗（149文字 100%）・墜落は不可
  assert.deepEqual(v(3, 200, 27), { ok: false, error: 'not_cleared' });
  assert.deepEqual(v(3, 149, 0), { ok: false, error: 'not_cleared' });
  assert.deepEqual(v(3, 200, 100), { ok: false, error: 'not_cleared' });
  // ゲームのクリア判定と全点で一致
  for (let m = 1; m <= 5; m++) {
    for (let correct = 0; correct <= 400; correct += 7) {
      for (let miss = 0; miss <= 40; miss++) {
        assert.equal(v(m, correct, miss).ok, R.judge(correct, miss, m).cleared, `${m} ${correct} ${miss}`);
      }
    }
  }
});

test('登録内容の検証: 不正値を拒否', async () => {
  const { validateScore } = await load();
  const base = { minutes: 3, correct: 190, miss: 10, nickname: 'a' };
  const cases = [
    [{ minutes: 6 }, 'invalid_minutes'],
    [{ minutes: 0 }, 'invalid_minutes'],
    [{ minutes: 2.5 }, 'invalid_minutes'],
    [{ minutes: '3' }, 'invalid_minutes'],
    [{ correct: -1 }, 'invalid_count'],
    [{ miss: -1 }, 'invalid_count'],
    [{ correct: '190' }, 'invalid_count'],
    [{ correct: 1.5 }, 'invalid_count'],
    [{ correct: 1e300 }, 'invalid_count'],
    [{ correct: 1800, miss: 1 }, 'impossible_count'],  // 3分で 1801 打鍵
    [{ correct: 189, miss: 10 }, 'not_cleared'],       // 94.97%
    [{ correct: 149, miss: 0 }, 'not_cleared'],        // 3分の目標 150 文字に届かない
    [{ correct: 0, miss: 0 }, 'not_cleared'],
    [{ nickname: 'あ'.repeat(13) }, 'invalid_nickname'],
    [{ nickname: '' }, 'invalid_nickname'],
    [{ nickname: null }, 'invalid_nickname']
  ];
  for (const [patch, error] of cases) {
    assert.deepEqual(validateScore({ ...base, ...patch }), { ok: false, error }, JSON.stringify(patch));
  }
  for (const body of [null, [], 'x', 3]) assert.equal(validateScore(body).ok, false);
});

test('並び順: 文字数 → 正タイプ率 → 登録順', async () => {
  const { compareScores } = await load();
  const rows = [
    { id: 1, correct: 200, miss: 5 },
    { id: 2, correct: 210, miss: 10 },
    { id: 3, correct: 200, miss: 2 },
    { id: 4, correct: 200, miss: 5 },
    { id: 5, correct: 150, miss: 0 }
  ];
  assert.deepEqual(rows.slice().sort(compareScores).map(r => r.id), [2, 3, 1, 4, 5]);
});

test('歴代ランキングの週の表示: 今週と同じ年は月/日週、違う年は年から', async () => {
  const { weekShortLabel } = await load();
  assert.equal(weekShortLabel('2026-10-26', '2026-10-26'), '10/26週');
  assert.equal(weekShortLabel('2026-01-05', '2026-10-26'), '1/5週');
  assert.equal(weekShortLabel('2025-12-29', '2026-10-26'), '2025/12/29週');
  assert.equal(weekShortLabel('2025-12-29', '2026-01-05'), '2025/12/29週');
});

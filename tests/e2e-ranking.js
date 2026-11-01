// ランキングの通し確認: wrangler dev（ローカル D1）相手に API とブラウザ操作を確かめる
// 実行: npx wrangler d1 migrations apply typing-rocket-db --local
//       npx wrangler dev --port 8787 --ip 127.0.0.1   （別のターミナルで）
//       NODE_PATH=<playwright-core を入れた node_modules> node tests/e2e-ranking.js
// ローカル D1 の scores / rate_limits を空にしてからテストデータを入れる（リモートには触れない）
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.RANKING_URL || 'http://127.0.0.1:8787';
const FILE_URL = 'file://' + path.join(ROOT, 'index.html');
const SHOTS = path.join(ROOT, 'screenshots');

let rules;
const errors = [];      // 想定外のコンソールエラー
const resourceErrors = []; // 429・接続遮断を意図して起こしたときにブラウザが /api/ について出す "Failed to load resource"

// ローカル D1 に SQL を流す。--local 固定
function sql(statements) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-')), 'seed.sql');
  fs.writeFileSync(file, statements.join(';\n') + ';\n');
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'typing-rocket-db', '--local', '--file', file],
    { cwd: ROOT, stdio: 'pipe' });
}

const resetDb = () => sql(['DELETE FROM scores', 'DELETE FROM rate_limits', "DELETE FROM sqlite_sequence WHERE name = 'scores'"]);

// rows: [week, minutes, nickname, correct, miss]。id は配列の順に振られる
function seed(rows) {
  sql(rows.map(([w, m, n, c, x], i) =>
    `INSERT INTO scores (week, minutes, nickname, correct, miss, created_at) VALUES ('${w}', ${m}, '${n}', ${c}, ${x}, ${i})`));
}

async function call(method, p, body, ip) {
  const headers = { 'content-type': 'application/json' };
  if (ip) headers['cf-connecting-ip'] = ip;
  const res = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  return { status: res.status, data: await res.json() };
}

let ipNo = 0;
const freshIp = () => `10.1.0.${++ipNo}`; // dev では cf-connecting-ip をそのまま使うので、ヘッダで IP を分ける

async function apiChecks(cur) {
  const prev1 = rules.shiftWeek(cur, -1);
  resetDb();

  // 並び順と上位10件: 2分ボードに12件（文字数 → 正タイプ率 → 登録順）
  const rows = [
    [cur, 2, 'A', 300, 10], [cur, 2, 'B', 320, 5], [cur, 2, 'C', 300, 2], [cur, 2, 'D', 300, 10],
    [cur, 2, 'E', 250, 0], [cur, 2, 'F', 400, 20], [cur, 2, 'G', 260, 1], [cur, 2, 'H', 260, 0],
    [cur, 2, 'I', 200, 0], [cur, 2, 'J', 190, 0], [cur, 2, 'K', 180, 0], [cur, 2, 'L', 330, 17],
    [cur, 3, 'other', 999, 0],        // 別の制限時間
    [prev1, 2, 'last', 999, 0]        // 先週
  ];
  seed(rows);
  const expected = rows.map((r, i) => ({ id: i + 1, week: r[0], minutes: r[1], nickname: r[2], correct: r[3], miss: r[4] }))
    .filter(r => r.week === cur && r.minutes === 2).sort(rules.compareScores).slice(0, 10).map(r => r.nickname);
  const r = await call('GET', '/api/ranking?minutes=2&week=current');
  assert.equal(r.status, 200);
  console.log(`  2分ボード: ${r.data.entries.map(e => `${e.rank}.${e.nickname}(${e.correct}/${e.miss})`).join(' ')}`);
  assert.deepEqual(r.data.entries.map(e => e.nickname), expected);
  assert.deepEqual(expected, ['F', 'L', 'B', 'C', 'A', 'D', 'H', 'G', 'E', 'I']);
  assert.equal(r.data.label, rules.weekLabel(cur));
  for (const m of [1, 4, 5]) assert.deepEqual((await call('GET', `/api/ranking?minutes=${m}`)).data.entries, []);
  assert.deepEqual((await call('GET', '/api/ranking?minutes=3')).data.entries.map(e => e.nickname), ['other']);

  // 登録 → 順位。330/10 は L(330/17) より上、B(320/5) より上で 2位
  let p = await call('POST', '/api/scores', { minutes: 2, correct: 330, miss: 10, nickname: '  new  ' }, freshIp());
  console.log(`  POST 330/10 → ${p.status} ${JSON.stringify(p.data)}`);
  assert.equal(p.status, 201);
  assert.equal(p.data.rank, 2);
  assert.equal(p.data.nickname, 'new');
  // 同じ文字数・同じ率なら先に登録した方が上
  p = await call('POST', '/api/scores', { minutes: 2, correct: 300, miss: 10, nickname: 'tie' }, freshIp());
  assert.equal(p.data.rank, 8); // F, new, L, B, C, A(300/10), D(300/10) の次
  const after = (await call('GET', '/api/ranking?minutes=2')).data.entries.map(e => e.nickname);
  console.log(`  同点の登録後: ${after.join(' ')}`);
  assert.deepEqual(after.slice(0, 8), ['F', 'new', 'L', 'B', 'C', 'A', 'D', 'tie']);
  assert.equal(after.length, 10);

  // 不正な入力
  const ok = { minutes: 3, correct: 190, miss: 10, nickname: 'ok' };
  const bad = [
    [{ ...ok, minutes: 6 }, 400, 'invalid_minutes'],
    [{ ...ok, minutes: '3' }, 400, 'invalid_minutes'],
    [{ ...ok, correct: -5 }, 400, 'invalid_count'],
    [{ ...ok, miss: -1 }, 400, 'invalid_count'],
    [{ ...ok, correct: 'many' }, 400, 'invalid_count'],
    [{ ...ok, correct: 1801, miss: 0 }, 400, 'impossible_count'],
    [{ ...ok, correct: 189 }, 400, 'not_cleared'],                 // 94.97%（宇宙で爆発）
    [{ ...ok, correct: 200, miss: 27 }, 400, 'not_cleared'],       // 88.1%（宇宙で爆発）
    [{ ...ok, correct: 149, miss: 0 }, 400, 'not_cleared'],        // 目標 150 文字に 1 足りない（発射失敗）
    [{ ...ok, correct: 0, miss: 0 }, 400, 'not_cleared'],
    [{ ...ok, nickname: 'あいうえおかきくけこさしす' }, 400, 'invalid_nickname'], // 13文字
    [{ ...ok, nickname: '<script>alert(1)</script>' }, 400, 'invalid_nickname'],
    [{ ...ok, nickname: 'a\u0007b' }, 400, 'invalid_nickname'],
    ['{not json', 400, 'invalid_json'],
    [JSON.stringify({ ...ok, nickname: 'x'.repeat(2000) }), 413, 'too_large']
  ];
  for (const [body, status, error] of bad) {
    const res = await call('POST', '/api/scores', body, freshIp());
    console.log(`  POST ${(typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 70)} → ${res.status} ${res.data.error}`);
    assert.deepEqual([res.status, res.data.error], [status, error]);
  }
  for (const q of ['minutes=6', 'minutes=abc', 'minutes=0', 'minutes=3&week=2026-10-27', `minutes=3&week=${rules.shiftWeek(cur, 1)}`]) {
    const res = await call('GET', '/api/ranking?' + q);
    console.log(`  GET /api/ranking?${q} → ${res.status} ${res.data.error}`);
    assert.equal(res.status, 400);
  }
  assert.equal((await call('GET', `/api/history?week=${cur}`)).status, 400); // 今週は「過去」ではない
  assert.equal((await call('DELETE', '/api/scores')).status, 405);
  assert.equal((await call('GET', '/api/unknown')).status, 404);

  // HTML を含むニックネームは文字として保存される（表示はブラウザ側で確認）
  p = await call('POST', '/api/scores', { minutes: 5, correct: 250, miss: 0, nickname: '<b>x</b>' }, freshIp());
  assert.equal(p.status, 201);

  // 連続投稿: 同じ IP は 30 秒に 1 回
  const ip = freshIp();
  const first = await call('POST', '/api/scores', { minutes: 1, correct: 50, miss: 0, nickname: 'r1' }, ip);
  const second = await call('POST', '/api/scores', { minutes: 1, correct: 60, miss: 0, nickname: 'r2' }, ip);
  const other = await call('POST', '/api/scores', { minutes: 1, correct: 60, miss: 0, nickname: 'r3' }, freshIp());
  console.log(`  連続投稿: 1回目 ${first.status} / 同じIPで2回目 ${second.status} ${second.data.error} / 別IP ${other.status}`);
  assert.deepEqual([first.status, second.status, other.status], [201, 429, 201]);
  // 30 秒経ったことにする（ローカル D1 の時刻を戻す）→ 再び登録できる
  sql([`UPDATE rate_limits SET last_at = last_at - 30000`]);
  const third = await call('POST', '/api/scores', { minutes: 1, correct: 60, miss: 0, nickname: 'r2' }, ip);
  console.log(`  30秒後の同じIP → ${third.status}`);
  assert.equal(third.status, 201);
  const ones = (await call('GET', '/api/ranking?minutes=1')).data.entries.map(e => e.nickname);
  assert.deepEqual(ones, ['r3', 'r2', 'r1']);
}

// 過去の週: 1〜3位、記録のある週だけをたどる
async function historyChecks(cur) {
  const w1 = rules.shiftWeek(cur, -1), w2 = rules.shiftWeek(cur, -2), w5 = rules.shiftWeek(cur, -5);
  resetDb();
  seed([
    [w1, 3, 'p1', 200, 5], [w1, 3, 'p2', 210, 3], [w1, 3, 'p3', 200, 1], [w1, 3, 'p4', 150, 0],
    [w1, 1, 'q1', 80, 2],
    [w2, 5, 'old5', 400, 10], [w2, 2, 'old2', 150, 3],
    [w5, 4, 'older', 300, 0],
    [cur, 3, 'now', 500, 0]
  ]);
  const h = await call('GET', '/api/history');
  console.log(`  /api/history → ${h.data.week} (${h.data.label}) prev=${h.data.prev} next=${h.data.next}`);
  assert.equal(h.data.week, w1);
  assert.deepEqual(h.data.boards[3].map(e => e.nickname), ['p2', 'p3', 'p1']);
  assert.deepEqual(h.data.boards[1].map(e => e.nickname), ['q1']);
  assert.deepEqual(h.data.boards[2], []);
  assert.equal(h.data.prev, w2);
  assert.equal(h.data.next, null);
  const h2 = await call('GET', `/api/history?week=${w2}`);
  assert.deepEqual([h2.data.prev, h2.data.next], [w5, w1]); // 記録のない週は飛ばす
  const h5 = await call('GET', `/api/history?week=${w5}`);
  assert.deepEqual([h5.data.prev, h5.data.next, h5.data.boards[4][0].nickname], [null, w2, 'older']);
  console.log(`  ${w2}: prev=${h2.data.prev} next=${h2.data.next} / ${w5}: prev=${h5.data.prev} next=${h5.data.next}`);
}

// 歴代: 週を問わず（今週も含む）制限時間ごとの上位10件
async function alltimeChecks(cur) {
  const w1 = rules.shiftWeek(cur, -1), w3 = rules.shiftWeek(cur, -3), w60 = rules.shiftWeek(cur, -60);
  resetDb();
  const rows = [
    [cur, 2, 'c1', 300, 10], [w1, 2, 'p1', 320, 5], [w3, 2, 'p3', 300, 2], [w60, 2, 'y1', 300, 10],
    [cur, 2, 'c2', 250, 0], [w1, 2, 'p2', 400, 20], [w3, 2, 'p4', 260, 1], [w60, 2, 'y2', 260, 0],
    [cur, 2, 'c3', 200, 0], [w1, 2, 'p5', 190, 0], [w3, 2, 'p6', 180, 0], [cur, 2, 'c4', 330, 17],
    [w1, 3, 'other', 999, 0]
  ];
  seed(rows);
  const all = rows.map((r, i) => ({ id: i + 1, week: r[0], minutes: r[1], nickname: r[2], correct: r[3], miss: r[4] }))
    .filter(r => r.minutes === 2).sort(rules.compareScores).slice(0, 10);
  const r = await call('GET', '/api/alltime?minutes=2');
  assert.equal(r.status, 200);
  console.log(`  歴代 2分: ${r.data.entries.map(e => `${e.rank}.${e.nickname}(${e.correct}/${e.miss} ${e.weekLabel})`).join(' ')}`);
  assert.deepEqual(r.data.entries.map(e => e.nickname), all.map(e => e.nickname));
  assert.deepEqual(r.data.entries.map(e => e.nickname), ['p2', 'c4', 'p1', 'p3', 'c1', 'y1', 'y2', 'p4', 'c2', 'c3']);
  assert.deepEqual(r.data.entries.map(e => e.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(r.data.entries.map(e => e.week), all.map(e => e.week));
  assert.equal(r.data.entries[1].weekLabel, rules.weekShortLabel(cur, cur));
  assert.equal(r.data.entries[5].weekLabel, rules.weekShortLabel(w60, cur));
  assert.deepEqual((await call('GET', '/api/alltime?minutes=3')).data.entries.map(e => e.nickname), ['other']);
  assert.deepEqual((await call('GET', '/api/alltime?minutes=1')).data.entries, []);
  for (const q of ['minutes=6', 'minutes=0', 'minutes=abc', 'minutes=2.5', '']) {
    const res = await call('GET', '/api/alltime?' + q);
    console.log(`  GET /api/alltime?${q} → ${res.status} ${res.data.error}`);
    assert.deepEqual([res.status, res.data.error], [400, 'invalid_minutes']);
  }
  assert.equal((await call('POST', '/api/alltime', {})).status, 405);
}

async function newPage(browser, collectResourceErrors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (collectResourceErrors && /Failed to load resource/.test(m.text()) && m.location().url.includes('/api/')) resourceErrors.push(m.text());
    else errors.push(m.text());
  });
  page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await page.clock.install();
  return page;
}

const text = (page, sel) => page.textContent(sel);

// 起動ロゴをクリックで飛ばしてタイトルから始める
async function skipSplash(page) {
  await page.click('#splash');
  assert.equal(await page.getAttribute('body', 'data-phase'), 'start');
}

// 1分を選んで課題文をガイド通りにちょうど chars 文字打ち、ミスを miss 回入れて Enter で集計
// 1分の目標は 50 文字。既定はクリア（50文字・ミスなし）
async function play(page, chars = 50, miss = 0) {
  await page.click('#time-buttons button[data-min="1"]');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  const press = k => page.keyboard.press(k === "'" ? 'Quote' : k);
  let next = '';
  for (let correct = 0; correct < chars;) {
    const keys = (await text(page, '#s-romaji')).slice(0, chars - correct);
    for (const k of keys) await press(k);
    correct += keys.length;
    next = (await text(page, '#s-romaji'))[keys.length] || '';
  }
  // 次に打つべきキーと違うキーでミスを入れる
  const wrong = next === 'v' ? 'q' : 'v';
  for (let i = 0; i < miss; i++) await page.keyboard.press(wrong);
  await page.keyboard.press('Enter');
  await page.clock.runFor(8000);
  assert.equal(await page.getAttribute('body', 'data-anim-done'), '1');
  assert.equal(Number(await text(page, '#r-chars')), chars);
  assert.equal(Number(await text(page, '#r-miss')), miss);
  return chars;
}

async function browserChecks(browser, cur) {
  const w1 = rules.shiftWeek(cur, -1), w2 = rules.shiftWeek(cur, -2);
  resetDb();
  const seeded = [10, 20, 30, 40, 50, 60, 70, 80].map((c, i) => [cur, 1, `s${i + 1}`, c, 0]);
  seed([
    ...seeded,
    [cur, 1, '<b>x</b>', 5, 0],
    [w1, 1, 'たろう', 120, 2], [w1, 1, 'はなこ', 118, 0], [w1, 1, 'じろう', 90, 1], [w1, 1, 'さぶろう', 80, 0],
    [w1, 3, 'みどり', 330, 6], [w1, 5, 'ゆう', 520, 12],
    [w2, 2, 'ふるい', 140, 3]
  ]);

  const page = await newPage(browser, true);
  await page.goto(BASE + '/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await skipSplash(page);

  // タイトル: ランキングボタンがあり、スペースは従来どおり開始（ボタンにフォーカスがあっても）
  assert.equal(await page.isVisible('#ranking-btn'), true);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-title.png') });
  await page.focus('#ranking-btn');
  await page.keyboard.press('Space');
  assert.equal(await page.getAttribute('body', 'data-phase'), 'countdown');
  await page.keyboard.press('Escape');
  assert.equal(await page.getAttribute('body', 'data-screen'), 'start');
  assert.equal(await page.evaluate(() => TitleScene.isRunning()), true);

  // 打ち上げ失敗（爆発）: 登録欄は出ず、案内だけ
  const NOTE = '打ち上げに成功すると登録できます';
  for (const [name, chars, miss, outcome, shot] of [
    ['宇宙で爆発', 60, 8, 'tilted', 'ranking-gate-tilted.png'],    // 88.2%
    ['発射失敗', 49, 0, 'nolaunch', 'ranking-gate-nolaunch.png'],  // 1文字足りない・100%
    ['94.9%', 56, 3, 'tilted', null],                              // 文字数OK・94.9%
    ['墜落', 50, 20, 'crash', null]
  ]) {
    await play(page, chars, miss);
    assert.equal(await page.getAttribute('body', 'data-outcome'), outcome);
    assert.equal(await text(page, '#r-entry'), NOTE);
    assert.equal(await page.$('#r-name'), null);
    console.log(`  ${name}（${chars}文字 / ${await text(page, '#r-rate')}）: 「${await text(page, '#r-entry')}」 登録欄なし`);
    if (shot) await page.screenshot({ path: path.join(SHOTS, shot) });
    await page.click('#retry-btn');
  }

  // 境界ちょうど（95.0% = 57/60、50文字）はクリアで登録欄が出る
  await play(page, 57, 3);
  assert.equal(await page.getAttribute('body', 'data-outcome'), 'clear');
  assert.equal(await page.isVisible('#r-name'), true);
  console.log(`  クリア（57文字 / ${await text(page, '#r-rate')}）: 登録欄あり`);
  await page.click('#retry-btn');
  await play(page, 50, 0);
  assert.equal(await page.isVisible('#r-name'), true);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-gate-clear.png') });
  console.log('  クリア（50文字ちょうど / 100.0%）: 登録欄あり');
  await page.click('#retry-btn');

  // クリア: 登録 → 今週の順位
  const n = await play(page, 55, 0);
  assert.equal(await page.isVisible('#r-name'), true);
  assert.equal(await page.inputValue('#r-name'), '');
  await page.screenshot({ path: path.join(SHOTS, 'ranking-result-form.png') });
  // 13文字はクライアントでも止まる（maxlength で 12 文字まで、空白だけは不可）
  await page.fill('#r-name', '   ');
  await page.click('#r-submit');
  assert.match(await text(page, '#r-entry-msg'), /1〜12文字/);
  await page.fill('#r-name', ' テスト ');
  await page.keyboard.press('Enter'); // フォームの送信（集計の Enter とは衝突しない）
  await page.waitForSelector('#r-entry-done');
  const done = await text(page, '#r-entry-done');
  const expectRank = 1 + seeded.filter(s => s[3] >= n).length; // 同数なら先に登録した方が上
  console.log(`  文字数 ${n} / 100.0% を登録 → 「${done}」（期待 ${expectRank}位）`);
  assert.equal(done, `今週の1分ランキングで ${expectRank}位 です。`);
  assert.equal(await page.$('#r-submit'), null); // 1回の結果につき1回だけ
  assert.equal(await page.evaluate(() => localStorage.getItem('typing-rocket.nickname')), 'テスト');
  await page.screenshot({ path: path.join(SHOTS, 'ranking-result-registered.png') });

  // 次の結果ではニックネームが入った状態。すぐ登録するとレート制限
  await page.click('#retry-btn');
  await play(page);
  assert.equal(await page.inputValue('#r-name'), 'テスト');
  await page.click('#r-submit');
  await page.waitForFunction(() => document.querySelector('#r-entry-msg').textContent.includes('30秒'));
  console.log(`  続けて登録 → 「${await text(page, '#r-entry-msg')}」`);
  assert.equal(await page.isEnabled('#r-submit'), true);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-result-rate-limited.png') });
  await page.click('#retry-btn');

  // ランキング画面: 今週（選んでいる制限時間が開く）
  await page.click('#ranking-btn');
  assert.equal(await page.getAttribute('body', 'data-screen'), 'ranking');
  assert.equal(await page.evaluate(() => TitleScene.isRunning()), false);
  await page.waitForSelector('#rk-week-table:not([hidden])');
  const weekRows = await page.$$eval('#rk-week-table tbody tr', trs => trs.map(tr => [...tr.cells].map(c => c.textContent)));
  console.log(`  今週 1分: ${weekRows.map(r => r.join(' ')).join(' | ')}`);
  assert.equal(await text(page, '#rk-week-label'), `期間 ${rules.weekLabel(cur)}`);
  assert.deepEqual(weekRows[expectRank - 1], [String(expectRank), 'テスト', String(n), '100.0%']);
  assert.equal(weekRows.length, 10);
  assert.ok(weekRows.every((r, i) => r[0] === String(i + 1)));
  await page.screenshot({ path: path.join(SHOTS, 'ranking-week.png') });

  // 制限時間タブ: 3分は記録なし
  await page.click('#rk-minutes button[data-min="3"]');
  await page.waitForFunction(() => document.querySelector('#rk-week-msg').textContent === 'まだ記録はありません。');
  assert.equal(await page.isVisible('#rk-week-table'), false);

  // <b>x</b> は文字として出る（タグとして解釈されない）。11件目以降なので登録して上位へ
  await call('POST', '/api/scores', { minutes: 4, correct: 300, miss: 0, nickname: '<b>x</b>' }, freshIp());
  await call('POST', '/api/scores', { minutes: 4, correct: 290, miss: 3, nickname: 'O\'Reilly"&' }, freshIp());
  await page.click('#rk-minutes button[data-min="4"]');
  await page.waitForSelector('#rk-week-table:not([hidden])');
  const names = await page.$$eval('#rk-week-table .rk-name', tds => tds.map(td => td.textContent));
  const bTags = await page.$$eval('#rk-week-table b', bs => bs.length);
  console.log(`  4分: 表示 ${JSON.stringify(names)} / <b> 要素 ${bTags} 個`);
  assert.deepEqual(names, ['<b>x</b>', 'O\'Reilly"&']);
  assert.equal(bTags, 0);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-week-escaped.png') });

  // 過去の記録: 直近の過去の週の1〜3位、前の週へ
  await page.click('#rk-views button[data-view="history"]');
  await page.waitForFunction(w => document.querySelector('#rk-hist-label').textContent === w, rules.weekLabel(w1));
  const boards = await page.$$eval('#rk-hist-table tbody', bs => bs.map(b => [b.querySelector('th').textContent,
    [...b.rows].map(tr => [...tr.querySelectorAll('td')].map(c => c.textContent).join(' ')).join(', ')]));
  console.log(`  過去 ${rules.weekLabel(w1)}: ${boards.map(b => b.join(' ')).join(' / ')}`);
  assert.deepEqual(boards[0], ['1分', '1 たろう 120 98.3%, 2 はなこ 118 100.0%, 3 じろう 90 98.9%']);
  assert.deepEqual(boards[1], ['2分', '記録なし']);
  assert.equal(await page.isEnabled('#rk-next'), false);
  assert.equal(await page.isEnabled('#rk-prev'), true);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-history.png') });
  await page.click('#rk-prev');
  await page.waitForFunction(w => document.querySelector('#rk-hist-label').textContent === w, rules.weekLabel(w2));
  assert.equal(await page.isEnabled('#rk-prev'), false);
  assert.equal(await page.isEnabled('#rk-next'), true);
  assert.match(await text(page, '#rk-hist-table'), /ふるい/);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-history-prev.png') });
  await page.click('#rk-next');
  await page.waitForFunction(w => document.querySelector('#rk-hist-label').textContent === w, rules.weekLabel(w1));

  // 歴代: 今週と過去の週がまざって全期間の上位10件。末尾の列に記録した週
  await page.click('#rk-views button[data-view="alltime"]');
  await page.waitForSelector('#rk-at-table:not([hidden])');
  assert.equal(await page.isVisible('#rk-history'), false);
  assert.equal(await page.getAttribute('#rk-at-minutes button[data-min="4"]', 'class'), 'selected'); // 今週タブで選んだ制限時間のまま
  await page.click('#rk-at-minutes button[data-min="1"]');
  await page.waitForFunction(() => document.querySelector('#rk-at-table tbody tr td.rk-name').textContent === 'たろう');
  const atRows = await page.$$eval('#rk-at-table tbody tr', trs => trs.map(tr => [...tr.cells].map(c => c.textContent)));
  const atHead = await page.$$eval('#rk-at-table th', ths => ths.map(th => th.textContent));
  console.log(`  歴代 1分: ${atRows.map(r => r.join(' ')).join(' | ')}`);
  assert.deepEqual(atHead, ['順位', 'ニックネーム', '文字数', '正タイプ率', '記録した週']);
  const wl = w => rules.weekShortLabel(w, cur);
  assert.deepEqual(atRows.slice(0, 5), [
    ['1', 'たろう', '120', '98.3%', wl(w1)], ['2', 'はなこ', '118', '100.0%', wl(w1)], ['3', 'じろう', '90', '98.9%', wl(w1)],
    ['4', 's8', '80', '100.0%', wl(cur)], ['5', 'さぶろう', '80', '100.0%', wl(w1)] // 同点は先に登録した方が上
  ]);
  assert.equal(atRows.length, 10);
  assert.ok(atRows.some(r => r[1] === 'テスト' && r[4] === wl(cur)));
  const m800 = await page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.clientHeight]);
  console.log(`  歴代 1280x800: scrollHeight ${m800[0]} / clientHeight ${m800[1]}`);
  await page.screenshot({ path: path.join(SHOTS, 'ranking-alltime-1280x800.png') });
  await page.click('#rk-at-minutes button[data-min="3"]');
  await page.waitForFunction(() => document.querySelector('#rk-at-table tbody tr td.rk-name').textContent === 'みどり');
  await page.click('#rk-at-minutes button[data-min="2"]');
  await page.waitForFunction(() => document.querySelector('#rk-at-table tbody tr td.rk-name').textContent === 'ふるい');
  await page.screenshot({ path: path.join(SHOTS, 'ranking-alltime-few.png') });
  // 今週タブに戻ると選んだ制限時間（2分）の今週分。2分は今週の記録がない
  await page.click('#rk-views button[data-view="week"]');
  await page.waitForFunction(() => document.querySelector('#rk-week-msg').textContent === 'まだ記録はありません。');
  assert.equal(await page.isVisible('#rk-alltime'), false);
  await page.click('#rk-views button[data-view="alltime"]');
  await page.click('#rk-at-minutes button[data-min="1"]');
  await page.waitForFunction(() => document.querySelector('#rk-at-table tbody tr td.rk-name').textContent === 'たろう');

  // はみ出しがないこと
  for (const [w, h] of [[1280, 800], [375, 812]]) {
    await page.setViewportSize({ width: w, height: h });
    const m = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(m[0] <= m[1], `horizontal scroll ${w}`);
    await page.screenshot({ path: path.join(SHOTS, `ranking-alltime-${w}x${h}${w === 1280 ? '-full' : ''}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.click('#rk-views button[data-view="history"]');
  await page.waitForFunction(w => document.querySelector('#rk-hist-label').textContent === w, rules.weekLabel(w1));
  for (const [w, h] of [[1280, 800], [375, 812]]) {
    await page.setViewportSize({ width: w, height: h });
    const m = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(m[0] <= m[1], `horizontal scroll ${w}`);
    await page.screenshot({ path: path.join(SHOTS, `ranking-history-${w}x${h}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // 戻る（Esc でも）→ タイトルの飾りと操作は元どおり
  await page.click('#rk-back');
  assert.equal(await page.getAttribute('body', 'data-screen'), 'start');
  assert.equal(await page.evaluate(() => TitleScene.isRunning()), true);
  await page.click('#ranking-btn');
  await page.keyboard.press('Space'); // ランキング画面のスペースでは開始しない
  assert.equal(await page.getAttribute('body', 'data-screen'), 'ranking');
  await page.keyboard.press('Escape');
  assert.equal(await page.getAttribute('body', 'data-screen'), 'start');
  await page.keyboard.press('Space');
  assert.equal(await page.getAttribute('body', 'data-phase'), 'countdown');
  console.log('  戻る / Esc でタイトルへ。ランキング画面のスペースは無視、タイトルではスペースで開始');
  await page.close();
}

// API に接続できないとき: ゲームはそのまま遊べ、ランキング部分だけ文言が出る
async function offlineChecks(browser) {
  for (const [name, url, block] of [['file://', FILE_URL, false], ['API 停止', BASE + '/', true]]) {
    const page = await newPage(browser, block);
    if (block) await page.route('**/api/**', r => r.abort());
    await page.goto(url);
    await skipSplash(page);
    const n = await play(page);
    assert.equal(await page.isVisible('#retry-btn'), true);
    if (block) {
      await page.fill('#r-name', 'おふ');
      await page.click('#r-submit');
      await page.waitForFunction(() => document.querySelector('#r-entry-msg').textContent === 'ランキングに接続できません');
    } else {
      assert.equal(await text(page, '#r-entry'), 'ランキングに接続できません');
    }
    await page.screenshot({ path: path.join(SHOTS, `ranking-offline-${block ? 'api-down' : 'file'}-result.png`) });
    await page.click('#retry-btn');
    await page.click('#ranking-btn');
    await page.waitForFunction(() => document.querySelector('#rk-week-msg').textContent === 'ランキングに接続できません');
    await page.click('#rk-views button[data-view="history"]');
    await page.waitForFunction(() => document.querySelector('#rk-hist-msg').textContent === 'ランキングに接続できません');
    await page.click('#rk-views button[data-view="alltime"]');
    await page.waitForFunction(() => document.querySelector('#rk-at-msg').textContent === 'ランキングに接続できません');
    assert.equal(await page.isVisible('#rk-at-table'), false);
    await page.screenshot({ path: path.join(SHOTS, `ranking-alltime-offline-${block ? 'api-down' : 'file'}.png`) });
    await page.click('#rk-views button[data-view="history"]');
    await page.waitForFunction(() => document.querySelector('#rk-hist-msg').textContent === 'ランキングに接続できません');
    await page.screenshot({ path: path.join(SHOTS, `ranking-offline-${block ? 'api-down' : 'file'}.png`) });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Space');
    assert.equal(await page.getAttribute('body', 'data-phase'), 'countdown');
    console.log(`  ${name}: 文字数 ${n} で結果まで遊べる。結果・ランキング画面に「ランキングに接続できません」`);
    await page.close();
  }
}

(async () => {
  rules = await import('../worker/rules.js');
  const cur = rules.weekKey(Date.now());
  const browser = await chromium.launch({ headless: true });
  try {
    console.log(`[API] 今週 = ${cur} (${rules.weekLabel(cur)})`);
    await apiChecks(cur);
    console.log('[過去の記録 API]');
    await historyChecks(cur);
    console.log('[歴代 API]');
    await alltimeChecks(cur);
    console.log('[ブラウザ: 登録 → ランキング画面]');
    await browserChecks(browser, cur);
    console.log('[接続できないとき]');
    await offlineChecks(browser);
    console.log(`[コンソールエラー] ${errors.length} 件`, errors);
    console.log(`  （意図した 429・接続遮断でブラウザが出す Failed to load resource: ${resourceErrors.length} 件）`);
    assert.equal(errors.length, 0);
    console.log('E2E ranking OK');
  } finally {
    await browser.close();
    resetDb();
  }
})().catch(e => { console.error(e); process.exit(1); });

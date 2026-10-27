// ヘッドレス Chromium での通し確認とスクリーンショット撮影
// 実行: NODE_PATH=<playwright-core を入れた node_modules> node tests/e2e.js
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const R = require('../js/rocket.js');

const ROOT = path.resolve(__dirname, '..');
const URL = 'file://' + path.join(ROOT, 'index.html');
const SHOTS = path.join(ROOT, 'screenshots');

const errors = [];

async function newPage(browser) {
  const page = await browser.newPage({ viewport: { width: 800, height: 1000 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.clock.install();
  return page;
}

const text = (page, sel) => page.textContent(sel);

// ガイドを表記ゆれ側（si / ti / tu / hu）に置き換えて打つ
function variant(guide) {
  return guide
    .replace(/cchi/g, 'tti').replace(/chi/g, 'ti')
    .replace(/sshi/g, 'ssi').replace(/shi/g, 'si')
    .replace(/ttsu/g, 'ttu').replace(/tsu/g, 'tu')
    .replace(/ffu/g, 'hhu').replace(/fu/g, 'hu');
}

async function playthrough(browser) {
  const page = await newPage(browser);
  await page.goto(URL);

  // 目標文字数が 50 × 分 で変わる
  for (const min of [1, 2, 3, 4, 5]) {
    await page.click(`#time-buttons button[data-min="${min}"]`);
    const goal = await text(page, '#goal-chars');
    console.log(`  ${min}分 → 目標 ${goal} 文字`);
    assert.equal(Number(goal), 50 * min);
  }
  await page.screenshot({ path: path.join(SHOTS, '01-start.png') });

  await page.click('#time-buttons button[data-min="1"]');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  assert.equal(await page.getAttribute('body', 'data-phase'), 'play');
  assert.equal(await text(page, '#hud-target'), '50');

  let correct = 0, miss = 0;
  for (let n = 0; n < 4; n++) {
    const guide = await text(page, '#s-romaji');
    const keys = variant(guide);
    console.log(`  課題「${await text(page, '#s-text')}」 guide=${guide} typed=${keys}`);
    for (const k of keys) await page.keyboard.press(k === "'" ? 'Quote' : k);
    correct += keys.length;
    if (n === 0) {
      await page.screenshot({ path: path.join(SHOTS, '02-playing.png') });
    }
    // ミス打鍵（v はどの表記にも出てこない）
    await page.keyboard.press('v');
    await page.keyboard.press('v');
    miss += 2;
  }
  // 途中まで打った状態のガイド表示
  const g = await text(page, '#s-romaji');
  for (const k of g.slice(0, 3)) await page.keyboard.press(k);
  correct += 3;
  await page.screenshot({ path: path.join(SHOTS, '03-playing-progress.png') });

  const hudChars = Number(await text(page, '#hud-chars'));
  const hudRate = await text(page, '#hud-rate');
  console.log(`  HUD 文字数=${hudChars} 正タイプ率=${hudRate} (期待 ${correct}, miss ${miss})`);
  assert.equal(hudChars, correct);

  await page.clock.runFor(61 * 1000);
  assert.equal(await page.getAttribute('body', 'data-screen'), 'result');
  await page.clock.runFor(8000);
  assert.equal(await page.getAttribute('body', 'data-anim-done'), '1');
  const expected = R.judge(correct, miss, 1).outcome;
  const outcome = await page.getAttribute('body', 'data-outcome');
  console.log(`  結果: outcome=${outcome} title=${await text(page, '#r-title')} 文字数=${await text(page, '#r-chars')} 率=${await text(page, '#r-rate')} 高度=${await text(page, '#r-alt')}`);
  assert.equal(outcome, expected);
  assert.equal(Number(await text(page, '#r-chars')), correct);
  assert.equal(Number(await text(page, '#r-miss')), miss);
  await page.screenshot({ path: path.join(SHOTS, '04-result-playthrough.png') });

  // 再挑戦 → 開始画面、その後 0 打鍵で時間切れ（クリックでも開始できる）
  await page.click('#retry-btn');
  assert.equal(await page.getAttribute('body', 'data-screen'), 'start');
  await page.click('#start-btn');
  assert.equal(await text(page, '#hud-chars'), '0');
  await page.clock.runFor(3000 + 61 * 1000 + 8000);
  console.log(`  0打鍵: outcome=${await page.getAttribute('body', 'data-outcome')} 率=${await text(page, '#r-rate')} 詳細=${await text(page, '#r-detail')}`);
  assert.equal(await page.getAttribute('body', 'data-outcome'), 'nolaunch');
  assert.equal(await text(page, '#r-rate'), '—');
  await page.screenshot({ path: path.join(SHOTS, '05-result-zero.png') });
  await page.close();
}

const phase = page => page.getAttribute('body', 'data-phase');
const screen = page => page.getAttribute('body', 'data-screen');

async function typeSentence(page) {
  const keys = await text(page, '#s-romaji');
  for (const k of keys) await page.keyboard.press(k === "'" ? 'Quote' : k);
  return keys.length;
}

// スペースで開始 → 3, 2, 1 → プレイ、途中でタイトルへ戻る
async function countdownAndQuit(browser) {
  const page = await newPage(browser);
  await page.setViewportSize({ width: 800, height: 300 }); // スクロールできる高さにしてスペースでのスクロールを確認
  await page.goto(URL);
  await page.click('#time-buttons button[data-min="1"]'); // 時間ボタンにフォーカスが残った状態でスペース

  await page.keyboard.press('Space');
  assert.equal(await phase(page), 'countdown');
  assert.equal(await screen(page), 'play');
  assert.equal(await text(page, '#countdown'), '3');
  assert.equal(await page.isVisible('#countdown'), true);
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.equal(await page.getAttribute('#time-buttons button[data-min="1"]', 'class'), 'selected');
  await page.setViewportSize({ width: 800, height: 1000 });
  await page.screenshot({ path: path.join(SHOTS, '06-countdown.png') });

  // カウント中の連打（文字・スペース）は数えず、カウントもやり直さない
  for (const k of 'kakikukeko vvv') await page.keyboard.press(k === ' ' ? 'Space' : k);
  await page.clock.runFor(1000);
  assert.equal(await text(page, '#countdown'), '2');
  for (const k of 'aaaa ') await page.keyboard.press(k === ' ' ? 'Space' : k);
  await page.clock.runFor(1000);
  assert.equal(await text(page, '#countdown'), '1');
  assert.equal(await text(page, '#hud-chars'), '0');
  assert.equal(await text(page, '#hud-rate'), '—');
  assert.equal(await text(page, '#hud-time'), '1:00');
  await page.clock.runFor(1000);
  assert.equal(await phase(page), 'play');
  assert.equal(await page.isVisible('#countdown'), false);
  assert.equal(await text(page, '#hud-time'), '1:00');
  console.log('  カウント 3→2→1 → プレイ開始。カウント中の打鍵: 文字数 0 / 正タイプ率 —');

  const n = await typeSentence(page);
  await page.keyboard.press('Space'); // プレイ中のスペースは無視
  assert.equal(Number(await text(page, '#hud-chars')), n);
  assert.equal(await text(page, '#hud-rate'), '100.0%');
  assert.equal(await page.isVisible('#quit-btn'), true);
  await page.screenshot({ path: path.join(SHOTS, '07-playing-quit-btn.png') });

  // プレイ中に Esc → タイトル。時間が過ぎても結果は出ない
  await page.keyboard.press('Escape');
  assert.equal(await screen(page), 'start');
  assert.equal(await phase(page), 'start');
  await page.clock.runFor(70 * 1000);
  assert.equal(await screen(page), 'start');
  assert.equal(await page.getAttribute('body', 'data-outcome'), null);
  console.log('  プレイ中 Esc → タイトル、70秒経過後も開始画面のまま');

  // 戻った直後にスペース → カウント中に Esc
  await page.keyboard.press('Space');
  assert.equal(await phase(page), 'countdown');
  assert.equal(await text(page, '#countdown'), '3');
  await page.clock.runFor(1500);
  await page.keyboard.press('Escape');
  assert.equal(await screen(page), 'start');
  await page.clock.runFor(5000);
  assert.equal(await screen(page), 'start');
  assert.equal(await phase(page), 'start');
  console.log('  カウント中 Esc → タイトル、5秒後もプレイが始まらない');

  // 時間切れ直前にボタンで戻る
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  assert.equal(await phase(page), 'play');
  await page.clock.runFor(59 * 1000);
  assert.equal(await text(page, '#hud-time'), '0:01');
  await page.click('#quit-btn');
  assert.equal(await screen(page), 'start');
  await page.clock.runFor(10 * 1000);
  assert.equal(await screen(page), 'start');
  assert.equal(await page.getAttribute('body', 'data-outcome'), null);
  console.log('  残り1秒でボタン → タイトル、結果は出ない');

  // 戻った後の再プレイが正常（記録はリセット）
  await page.keyboard.press('Space');
  assert.equal(await text(page, '#hud-chars'), '0');
  await page.clock.runFor(3000);
  const n2 = await typeSentence(page);
  await page.keyboard.press('v');
  await page.clock.runFor(61 * 1000 + 8000);
  assert.equal(await screen(page), 'result');
  assert.equal(Number(await text(page, '#r-chars')), n2);
  assert.equal(Number(await text(page, '#r-miss')), 1);
  assert.equal(await page.getAttribute('body', 'data-outcome'), R.judge(n2, 1, 1).outcome);
  console.log(`  再プレイ: 文字数=${await text(page, '#r-chars')} ミス=${await text(page, '#r-miss')} 高度=${await text(page, '#r-alt')}`);
  await page.close();
}

async function demo(browser, query, expected, midShots) {
  const page = await newPage(browser);
  await page.goto(URL + query);
  let elapsed = 0;
  for (const [sec, name] of midShots) {
    await page.clock.runFor(sec * 1000 - elapsed);
    elapsed = sec * 1000;
    await page.locator('#sky').screenshot({ path: path.join(SHOTS, name) });
  }
  await page.clock.runFor(9000);
  const outcome = await page.getAttribute('body', 'data-outcome');
  console.log(`  ${query}: outcome=${outcome} title=${await text(page, '#r-title')} 率=${await text(page, '#r-rate')} 高度=${await text(page, '#r-alt')}`);
  assert.equal(outcome, expected);
  assert.equal(await page.isVisible('#result-panel'), true);
  return page;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    console.log('[通しプレイ]');
    await playthrough(browser);

    console.log('[カウントダウンとタイトルへ戻る]');
    await countdownAndQuit(browser);

    console.log('[4パターン演出]');
    const patterns = [
      ['nolaunch', 'nolaunch', [[2.0, '10-nolaunch-hop.png'], [3.3, '11-nolaunch-tip.png'], [5.0, '12-nolaunch-exploded.png']]],
      ['crash80', 'crash', [[2.5, '20-crash80-rise.png'], [4.6, '21-crash80-veer.png'], [6.6, '22-crash80-exploded.png']]],
      ['tilt', 'tilted', [[4.0, '30-tilt-flying.png']]],
      ['clear', 'clear', [[4.0, '40-clear-flying.png']]]
    ];
    for (const [name, expected, mids] of patterns) {
      const page = await demo(browser, `?demo=${name}`, expected, mids);
      await page.screenshot({ path: path.join(SHOTS, `${name}-result.png`), fullPage: true });
      await page.close();
    }

    console.log('[境界値]');
    for (const [q, expected] of [
      ['?demo=clear&min=3&correct=150&miss=0', 'clear'],     // 目標ちょうど
      ['?demo=clear&min=3&correct=149&miss=0', 'nolaunch'],  // 1文字不足
      ['?demo=clear&min=3&correct=190&miss=10', 'clear'],    // ちょうど95%
      ['?demo=clear&min=3&correct=200&miss=50', 'tilted'],   // ちょうど80%
      ['?demo=clear&min=3&correct=200&miss=51', 'crash'],    // 80%未満
      ['?demo=clear&min=5&correct=250&miss=0', 'clear'],
      ['?demo=clear&min=5&correct=249&miss=0', 'nolaunch']
    ]) {
      const page = await demo(browser, q, expected, []);
      await page.close();
    }

    console.log(`[コンソールエラー] ${errors.length} 件`, errors);
    assert.equal(errors.length, 0);
    console.log('E2E OK');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });

// ヘッドレス Chromium での通し確認とスクリーンショット撮影
// 実行: NODE_PATH=<playwright-core を入れた node_modules> node tests/e2e.js
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const R = require('../js/rocket.js');
const SENTENCES = require('../js/sentences.js');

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

// 開いて起動ロゴをクリックで飛ばし、タイトルから始める
async function open(page, url) {
  await page.goto(url);
  await page.click('#splash');
  assert.equal(await page.getAttribute('body', 'data-phase'), 'start');
}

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
  await open(page, URL);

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
  await open(page, URL);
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

// プレイ中に「集計する」→ その時点の記録で結果。目標は選んだ時間のまま
async function finishEarly(browser) {
  const page = await newPage(browser);
  await open(page, URL);
  await page.click('#time-buttons button[data-min="2"]');

  // カウント中の Enter・ボタンは何もしない
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await page.click('#finish-btn');
  assert.equal(await phase(page), 'countdown');
  await page.clock.runFor(3000);
  assert.equal(await phase(page), 'play');
  console.log('  カウント中の Enter・集計ボタンは無視');

  // 数文字＋ミス1回 → ボタンで集計
  const g = await text(page, '#s-romaji');
  for (const k of g.slice(0, 5)) await page.keyboard.press(k);
  await page.keyboard.press('v');
  await page.clock.runFor(10 * 1000);
  await page.screenshot({ path: path.join(SHOTS, '08-playing-finish-btn.png') });
  await page.click('#finish-btn');
  assert.equal(await screen(page), 'result');
  await page.clock.runFor(8000);
  assert.equal(await page.getAttribute('body', 'data-anim-done'), '1');
  assert.equal(Number(await text(page, '#r-chars')), 5);
  assert.equal(Number(await text(page, '#r-miss')), 1);
  assert.equal(await text(page, '#r-target'), '100');
  assert.equal(await text(page, '#r-rate'), '83.3%');
  assert.equal(await page.getAttribute('body', 'data-outcome'), R.judge(5, 1, 2).outcome);
  console.log(`  ボタンで集計: 文字数=${await text(page, '#r-chars')} 目標=${await text(page, '#r-target')} 率=${await text(page, '#r-rate')} ミス=${await text(page, '#r-miss')}`);
  await page.screenshot({ path: path.join(SHOTS, '09-result-finish-early.png') });

  // 時間が過ぎても結果はそのまま（タイマーは止まっている）
  await page.clock.runFor(130 * 1000);
  assert.equal(Number(await text(page, '#r-chars')), 5);

  // もう一度 → 打鍵0件で Enter 集計
  await page.click('#retry-btn');
  assert.equal(await screen(page), 'start');
  await page.keyboard.press('Space');
  assert.equal(await text(page, '#hud-chars'), '0');
  await page.clock.runFor(3000);
  await page.keyboard.press('Enter');
  assert.equal(await screen(page), 'result');
  await page.clock.runFor(8000);
  assert.equal(await text(page, '#r-chars'), '0');
  assert.equal(await text(page, '#r-rate'), '—');
  assert.equal(await text(page, '#r-target'), '100');
  assert.equal(await page.getAttribute('body', 'data-outcome'), 'nolaunch');
  console.log('  打鍵0件で Enter 集計: 文字数 0 / 率 — / nolaunch');

  // もう一度 → ミス0件で集計、その後のプレイも時間切れまで正常
  await page.click('#retry-btn');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  const n = await typeSentence(page);
  await page.click('#finish-btn');
  await page.clock.runFor(8000);
  assert.equal(Number(await text(page, '#r-chars')), n);
  assert.equal(await text(page, '#r-rate'), '100.0%');
  assert.equal(await text(page, '#r-miss'), '0');
  console.log(`  ミス0件で集計: 文字数=${n} 率=100.0%`);

  await page.click('#retry-btn');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000 + 121 * 1000 + 8000);
  assert.equal(await screen(page), 'result');
  assert.equal(await text(page, '#r-chars'), '0');
  console.log('  集計後の再プレイ: 時間切れで結果');
  await page.close();
}

// キーボード図: 次のキーと担当指が光る（仕様の割り当て表と照合）
const FINGERS = {
  L5: '1qaz', L4: '2wsx', L3: '3edc', L2: '4rfv5tgb',
  R2: '6yhn7ujm', R3: '8ik,', R4: '9ol.', R5: '0p;/-^@[:]_'
};
const fingerOf = k => Object.keys(FINGERS).find(f => FINGERS[f].includes(k));

// 光っているキー・指と、ガイドの残り部分
const lit = page => page.evaluate(() => {
  const on = sel => [...document.querySelectorAll(sel)];
  const r = document.querySelector('#s-romaji');
  const done = r.querySelector('.done');
  return {
    keys: on('#kb .key.on').map(e => e.dataset.key),
    fingers: on('#kb .finger.on').map(e => e.dataset.finger),
    miss: on('#kb .key.miss').map(e => e.dataset.key),
    typed: done ? done.textContent : '',
    rest: r.textContent.slice(done ? done.textContent.length : 0),
    kana: document.querySelector('#s-kana').textContent
  };
});

async function keyboardGuide(browser) {
  const page = await newPage(browser);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, URL);
  const none = async where => {
    const s = await lit(page);
    assert.deepEqual([s.keys, s.fingers], [[], []], where);
  };
  await none('開始画面');
  await page.click('#time-buttons button[data-min="5"]');
  await page.keyboard.press('Space');
  await none('カウント中');
  await page.keyboard.press('k'); // カウント中の打鍵でも光らない
  await none('カウント中の打鍵後');
  assert.equal(await page.isVisible('#kb'), true);
  await page.screenshot({ path: path.join(SHOTS, 'keyboard-countdown.png') });
  await page.clock.runFor(3000);

  // 全文を1周。偶数文はガイド通り、奇数文は表記ゆれ（si / ti / tu / hu）で打つ
  const seen = { nn: false, sokuon: false, choon: false, variant: false, switched: 0 };
  for (let n = 0; n < SENTENCES.length; n++) {
    const start = await lit(page);
    const guide = start.rest;
    const keys = n % 2 ? variant(guide) : guide;
    const sequence = [];
    for (let i = 0; i < keys.length; i++) {
      const s = await lit(page);
      const want = s.rest[0];
      assert.deepEqual(s.keys, [want], `${s.kana} ${s.typed}| のキー`);
      assert.deepEqual(s.fingers, [fingerOf(want)], `${s.kana} ${s.typed}| の指 (${want})`);
      sequence.push(want);
      if (want === '-') seen.choon = true;
      if (n === 0 && i === 3) await page.screenshot({ path: path.join(SHOTS, 'keyboard-play-1280x800.png') });
      await page.keyboard.press(keys[i]);
    }
    const lights = sequence.join('');
    if (n % 2 === 0) assert.equal(lights, guide, 'ガイド通りに打つと光るキーがガイドの綴り順に移る');
    else if (keys !== guide) seen.variant = true;
    if (/nn/.test(lights)) seen.nn = true;
    if (/([bcdfghjkmpqrstvwxz])\1/.test(lights)) seen.sokuon = true;
    // 次の文に切り替わったら新しいガイドの先頭が光る
    const next = await lit(page);
    assert.equal(next.typed, '');
    assert.deepEqual(next.keys, [next.rest[0]]);
    seen.switched++;
  }
  console.log(`  全${SENTENCES.length}文を打鍵ごとに照合: ${JSON.stringify(seen)}`);
  assert.ok(seen.nn && seen.sokuon && seen.choon && seen.variant);

  // 「し」を si で打つ: s の後は表示中の綴り shi の h が光り、i で次へ進む
  // 課題文は選べないので、shi を含む文が出るまでガイド通りに打ち進める
  let before = await lit(page);
  for (let n = 0; !before.rest.includes('shi'); n++) {
    assert.ok(n < 100, 'shi を含む文が出ない');
    for (const k of before.rest) await page.keyboard.press(k);
    before = await lit(page);
  }
  for (const k of before.rest.slice(0, before.rest.indexOf('shi'))) await page.keyboard.press(k);
  await page.keyboard.press('s');
  assert.deepEqual((await lit(page)).keys, ['h']);
  await page.screenshot({ path: path.join(SHOTS, 'keyboard-shi-after-s.png') });
  await page.keyboard.press('i');
  const after = await lit(page);
  assert.ok(after.typed.endsWith('si'), after.typed);
  assert.deepEqual(after.keys, [after.rest[0]]);
  console.log(`  「${before.kana}」の し を si で入力: s の後に h が光り、i の後は ${after.rest[0]} へ`);

  // ミス打鍵: 押したキーだけ一瞬別色、光るキーはそのまま
  const cur = await lit(page);
  await page.keyboard.press('v');
  let s = await lit(page);
  assert.deepEqual(s.miss, ['v']);
  assert.deepEqual(s.keys, cur.keys);
  await page.screenshot({ path: path.join(SHOTS, 'keyboard-miss.png') });
  await page.clock.runFor(300);
  s = await lit(page);
  assert.deepEqual(s.miss, []);
  console.log('  ミス打鍵 v: 一瞬だけ別色 → 300ms後に消える');

  // 集計後・タイトルに戻った後は光らない
  await page.keyboard.press('Enter');
  await none('結果画面');
  await page.click('#retry-btn');
  await none('タイトル');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  assert.equal((await lit(page)).keys.length, 1);
  await page.keyboard.press('Escape');
  await none('Esc でタイトル');

  for (const [w, h] of [[1440, 900], [375, 812]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.keyboard.press('Space');
    await page.clock.runFor(3000);
    const box = await page.locator('#kb svg').boundingBox();
    const m = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight]);
    console.log(`  ${w}x${h}: キーボード ${Math.round(box.width)}x${Math.round(box.height)} 下端 ${Math.round(box.y + box.height)} scroll=${m[0]}x${m[2]}`);
    assert.ok(m[0] <= m[1], 'horizontal scroll');
    if (w > 600) assert.ok(box.y + box.height <= h && m[2] <= m[3], 'vertical scroll');
    await page.screenshot({ path: path.join(SHOTS, `keyboard-play-${w}x${h}.png`) });
    await page.keyboard.press('Escape');
  }
  await page.close();
}

// 各画面がはみ出さず、縦横とも中央付近にあるか
async function layout(browser) {
  for (const [w, h, checkHeight] of [[1280, 800, true], [1440, 900, true], [375, 812, false]]) {
    const page = await newPage(browser);
    await page.setViewportSize({ width: w, height: h });
    const check = async name => {
      const m = await page.evaluate(() => {
        const r = document.querySelector('main').getBoundingClientRect();
        const de = document.documentElement;
        return { top: r.top, bottom: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right,
          sw: de.scrollWidth, cw: de.clientWidth, sh: de.scrollHeight, ch: de.clientHeight };
      });
      console.log(`  ${w}x${h} ${name}: 上${Math.round(m.top)} 下${Math.round(m.bottom)} 左${Math.round(m.left)} 右${Math.round(m.right)} scroll=${m.sw}x${m.sh}`);
      assert.ok(m.sw <= m.cw, 'horizontal scroll');
      assert.ok(Math.abs(m.left - m.right) <= 1);
      if (checkHeight) {
        assert.ok(m.sh <= m.ch, 'vertical scroll');
        assert.ok(Math.abs(m.top - m.bottom) <= 1);
      }
      await page.screenshot({ path: path.join(SHOTS, `layout-${w}x${h}-${name}.png`) });
    };
    await open(page, URL);
    await check('start');
    await page.keyboard.press('Space');
    await check('countdown');
    await page.clock.runFor(3000);
    await typeSentence(page);
    const g = await text(page, '#s-romaji');
    for (const k of g.slice(0, 4)) await page.keyboard.press(k);
    await check('play');
    await page.click('#finish-btn');
    await page.clock.runFor(8000);
    await check('result');
    await page.goto(URL + '?demo=clear');
    await page.clock.runFor(9000);
    await check('result-clear');
    await page.close();
  }
}

// プレイ画面右上の調子表示: 序盤はニュートラル、好調でオーラ、ミス・ペース不足で煙
const statusOf = page => page.evaluate(() => ({
  state: document.querySelector('#play-status').dataset.state,
  running: PlayStatus.isRunning()
}));

// 表示がボタン・数字・課題文・キーボードと重ならず、操作も受け取らない
async function statusLayout(page, where) {
  const r = await page.evaluate(() => {
    const box = el => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, name: el.id || el.className.baseVal || el.className || el.tagName }; };
    const others = [...document.querySelectorAll('.hud > div, #hud-time, #hud-chars, #hud-target, #hud-rate, #finish-btn, #quit-btn, .sentence, #kb svg')];
    const c = document.querySelector('#play-status');
    return { c: box(c), others: others.map(box), pe: getComputedStyle(c).pointerEvents, vis: getComputedStyle(c).visibility, tab: c.tabIndex };
  });
  assert.ok(r.c.r - r.c.x > 0 && r.c.b - r.c.y > 0, `${where}: 表示されていない`);
  for (const o of r.others) {
    const hit = r.c.x < o.r && o.x < r.c.r && r.c.y < o.b && o.y < r.c.b;
    assert.ok(!hit, `${where}: ${o.name} と重なる ${JSON.stringify([r.c, o])}`);
  }
  assert.equal(r.vis, 'visible', `${where}: 隠れている`);
  assert.equal(r.pe, 'none');
  assert.equal(r.tab, -1);
  console.log(`  ${where}: 調子表示 ${Math.round(r.c.r - r.c.x)}x${Math.round(r.c.b - r.c.y)} at (${Math.round(r.c.x)},${Math.round(r.c.y)}) は ${r.others.length} 要素と重ならない`);
}

// ガイド通りに n 打鍵（文をまたいでもよい）
async function typeN(page, n) {
  for (let done = 0; done < n;) {
    const rest = await page.evaluate(() => {
      const r = document.querySelector('#s-romaji'), d = r.querySelector('.done');
      return r.textContent.slice(d ? d.textContent.length : 0);
    });
    for (const k of rest.slice(0, n - done)) { await page.keyboard.press(k === "'" ? 'Quote' : k); done++; }
  }
}

async function playStatus(browser) {
  const page = await newPage(browser);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, URL);
  const shot = async name => {
    await page.clock.runFor(800); // 切り替え直後のフェードを待ってから撮る
    await page.screenshot({ path: path.join(SHOTS, `play-rocket-${name}.png`) });
    await page.locator('.play-top').screenshot({ path: path.join(SHOTS, `play-rocket-${name}-hud.png`) });
  };
  const expectState = async (want, where) => {
    const s = await statusOf(page);
    console.log(`  ${where}: state=${s.state} running=${s.running} 文字数=${await text(page, '#hud-chars')} 率=${await text(page, '#hud-rate')} 残り=${await text(page, '#hud-time')}`);
    assert.equal(s.state, want, where);
  };
  const typeKeys = n => typeN(page, n);

  await page.click('#time-buttons button[data-min="1"]');
  await page.keyboard.press('Space');
  await expectState('neutral', 'カウント中');
  assert.equal((await statusOf(page)).running, true);
  await page.clock.runFor(3000);

  // 序盤: 数打鍵・数秒ではニュートラル
  await typeKeys(6);
  await page.clock.runFor(2000);
  await expectState('neutral', '序盤（2秒・6打鍵）');
  await shot('neutral');
  await statusLayout(page, '1280x800');

  // 好調: 速く・ミスなし
  await typeKeys(24);
  await page.clock.runFor(3000 + 1600);
  await expectState('aura', '好調（30打鍵・ミス0）');
  await shot('aura');

  // ミス多め: 正タイプ率 95% 未満（ペースは足りている）
  for (let i = 0; i < 3; i++) await page.keyboard.press('v');
  await page.clock.runFor(1700);
  await expectState('smoke', 'ミス多め（30/33）');
  await shot('smoke-miss');

  // さらに時間が経ってペースも不足 → 濃い煙
  await page.clock.runFor(30 * 1000);
  await expectState('smoke-heavy', 'ミス多め＋ペース不足');
  await shot('smoke-heavy');

  // 集計で止まる
  await page.keyboard.press('Enter');
  assert.equal(await screen(page), 'result');
  assert.equal((await statusOf(page)).running, false, '集計後もループが残っている');
  await page.clock.runFor(8000);

  // ゆっくり打鍵: 率 100% でもペース不足なら煙
  await page.click('#retry-btn');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  for (let i = 0; i < 12; i++) { await typeKeys(1); await page.clock.runFor(1500); }
  await page.clock.runFor(1600);
  await expectState('smoke', 'ゆっくり（12打鍵・約20秒）');
  assert.equal(await text(page, '#hud-rate'), '100.0%');
  await shot('smoke-slow');

  // Esc で止まる。時間切れでも止まる
  await page.keyboard.press('Escape');
  assert.equal((await statusOf(page)).running, false, 'Esc 後もループが残っている');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  assert.equal((await statusOf(page)).running, true);
  await page.click('#quit-btn');
  assert.equal((await statusOf(page)).running, false, 'ボタンで戻った後もループが残っている');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000 + 61 * 1000);
  assert.equal(await screen(page), 'result');
  assert.equal((await statusOf(page)).running, false, '時間切れ後もループが残っている');
  console.log('  集計・Esc・ボタン・時間切れのあとは描画ループなし');

  // 1440x900 でも重ならない。375px 幅では出さない
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('#retry-btn');
  await page.keyboard.press('Space');
  await page.clock.runFor(3000);
  await typeKeys(3);
  await statusLayout(page, '1440x900');
  await page.screenshot({ path: path.join(SHOTS, 'play-rocket-1440x900.png') });
  // HUD の数字が伸びて重なりそうなときは隠し、戻れば出す
  const vis = () => page.evaluate(() => getComputedStyle(document.querySelector('#play-status')).visibility);
  const note = await page.evaluate(() => { const e = document.querySelector('.hud small'); const t = e.textContent; e.textContent = '(目標 95%) ' + 'x'.repeat(30); return t; });
  await page.clock.runFor(200);
  assert.equal(await vis(), 'hidden');
  await page.evaluate(t => { document.querySelector('.hud small').textContent = t; }, note);
  await page.clock.runFor(200);
  assert.equal(await vis(), 'visible');
  console.log('  HUD と重なりそうなときは隠す → 戻れば表示');
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.isVisible('#play-status'), false);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(sw <= 375, 'horizontal scroll');
  console.log('  375px 幅では非表示、横スクロールなし');
  await page.keyboard.press('Escape');
  await page.close();

  // 動きを減らす設定: ループは回さず、状態の静止画だけ描き直す
  const rm = await newPage(browser);
  await rm.emulateMedia({ reducedMotion: 'reduce' });
  await rm.setViewportSize({ width: 1280, height: 800 });
  await open(rm, URL);
  await rm.click('#time-buttons button[data-min="1"]');
  await rm.keyboard.press('Space');
  await rm.clock.runFor(3000);
  await typeN(rm, 12);
  await rm.clock.runFor(5000 + 1600); // 判定開始の5秒 + 切り替え待ち
  const s = await statusOf(rm);
  console.log(`  prefers-reduced-motion: state=${s.state} running=${s.running}`);
  assert.deepEqual(s, { state: 'aura', running: false });
  await rm.screenshot({ path: path.join(SHOTS, 'play-rocket-reduced-motion.png') });
  await rm.close();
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

// file:// ではランキング API が無い: どのタブも接続できない旨だけ出て、タブは切り替えられる
async function rankingTabs(browser) {
  const page = await newPage(browser);
  await open(page, URL);
  await page.click('#ranking-btn');
  for (const [view, pane, msg] of [['week', '#rk-week', '#rk-week-msg'], ['history', '#rk-history', '#rk-hist-msg'], ['alltime', '#rk-alltime', '#rk-at-msg']]) {
    await page.click(`#rk-views button[data-view="${view}"]`);
    await page.waitForFunction(sel => document.querySelector(sel).textContent === 'ランキングに接続できません', msg);
    const shown = await page.$$eval('.rk-pane', ps => ps.filter(p => !p.hidden).map(p => '#' + p.id));
    assert.deepEqual(shown, [pane]);
    assert.equal(await page.getAttribute(`#rk-views button[data-view="${view}"]`, 'class'), 'selected');
    console.log(`  ${view}: ${pane} だけ表示 /「${await text(page, msg)}」`);
  }
  await page.close();
}

// 起動ロゴ: フェードイン → 約2秒 → フェードアウトしてタイトル。クリック・キーで飛ばしても、そのキーでは何も始まらない
async function splash(browser) {
  const splashState = page => page.evaluate(() => {
    const el = document.querySelector('#splash');
    return { hidden: el.hidden, cls: el.className, img: getComputedStyle(el.querySelector('img')).opacity, bg: getComputedStyle(el).opacity };
  });
  const page = await newPage(browser);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.pauseAt(Date.now() + 1000); // タイマーは runFor でだけ進める（CSS のフェードは実時間）
  await page.goto(URL);
  assert.equal(await phase(page), 'splash');
  assert.equal(await screen(page), 'start');
  assert.equal(await page.isVisible('#splash'), true);
  await page.waitForFunction(() => document.querySelector('#splash').classList.contains('in'));
  await page.waitForTimeout(1000);
  console.log('  フェードイン後:', JSON.stringify(await splashState(page)));
  await page.screenshot({ path: path.join(SHOTS, 'splash-logo.png') });
  await page.clock.runFor(2799);
  assert.doesNotMatch((await splashState(page)).cls, /\bout\b/);
  await page.clock.runFor(1);
  assert.match((await splashState(page)).cls, /\bout\b/);
  await page.waitForTimeout(250);
  console.log('  フェードアウト中:', JSON.stringify(await splashState(page)));
  await page.screenshot({ path: path.join(SHOTS, 'splash-fadeout-logo.png') });
  await page.waitForTimeout(450); // ロゴが消えたあと、背景が薄れていく
  console.log('  背景のフェード中:', JSON.stringify(await splashState(page)));
  await page.screenshot({ path: path.join(SHOTS, 'splash-fadeout-bg.png') });
  assert.equal(await page.isVisible('#splash'), true);
  await page.clock.runFor(650);
  assert.equal(await page.isVisible('#splash'), true);
  await page.clock.runFor(250);
  assert.equal(await page.isVisible('#splash'), false);
  assert.equal(await phase(page), 'start');
  await page.screenshot({ path: path.join(SHOTS, 'splash-to-title.png') });
  console.log('  3.7秒でタイトルへ');

  // ロゴ表示中のキー・クリックは飛ばすだけ。開始・タブを閉じる・ボタン押下にはならない
  for (const key of ['Space', 'Enter', 'Escape', 'k', 'click']) {
    await page.goto(URL);
    await page.clock.runFor(500);
    assert.equal(await phase(page), 'splash');
    if (key === 'click') await page.mouse.click(640, 400);
    else await page.keyboard.press(key);
    assert.equal(await phase(page), 'start', key);
    assert.equal(await page.isVisible('#splash'), false, key);
    await page.clock.runFor(5000);
    assert.equal(await phase(page), 'start', key);
    assert.equal(await screen(page), 'start', key);
    assert.equal(await page.isVisible('#close-hint'), false, key);
    console.log(`  ロゴ中に ${key} → すぐタイトル、5秒後もタイトルのまま（案内なし）`);
  }

  // タイトルで Esc: タブを閉じようとし、閉じられなければ案内を出す
  await page.keyboard.press('Escape');
  await page.clock.runFor(300);
  assert.equal(page.isClosed(), false);
  assert.equal(await page.isVisible('#close-hint'), true);
  console.log(`  タイトルで Esc → 閉じられない → 「${await text(page, '#close-hint')}」`);
  await page.screenshot({ path: path.join(SHOTS, 'title-esc-hint.png') });
  // 画面が変われば消える。ランキングでの Esc は従来どおりタイトルへ戻るだけ
  await page.click('#ranking-btn');
  assert.equal(await page.isVisible('#close-hint'), false);
  await page.keyboard.press('Escape');
  assert.equal(await screen(page), 'start');
  await page.clock.runFor(500);
  assert.equal(await page.isVisible('#close-hint'), false);
  console.log('  ランキングで Esc → タイトル（案内は出ない）');
  await page.close();

  // デバッグ用URLでは出さない
  const d = await newPage(browser);
  await d.goto(URL + '?demo=clear');
  assert.equal(await d.isVisible('#splash'), false);
  await d.close();

  // 動きを減らす設定: フェードなしで表示し、時間がたてばタイトルへ
  const rm = await newPage(browser);
  await rm.emulateMedia({ reducedMotion: 'reduce' });
  await rm.goto(URL);
  await rm.waitForFunction(() => document.querySelector('#splash').classList.contains('in'));
  assert.equal((await splashState(rm)).img, '1');
  await rm.clock.runFor(2000);
  assert.equal(await rm.isVisible('#splash'), false);
  assert.equal(await phase(rm), 'start');
  console.log('  prefers-reduced-motion: フェードなし、2秒でタイトル');
  await rm.close();
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    console.log('[起動ロゴとタイトルの Esc]');
    await splash(browser);

    console.log('[通しプレイ]');
    await playthrough(browser);

    console.log('[カウントダウンとタイトルへ戻る]');
    await countdownAndQuit(browser);

    console.log('[集計ボタン]');
    await finishEarly(browser);

    console.log('[キーボード図と指ガイド]');
    await keyboardGuide(browser);

    console.log('[調子表示ロケット]');
    await playStatus(browser);

    console.log('[レイアウト]');
    await layout(browser);

    console.log('[ランキング画面のタブ（file://）]');
    await rankingTabs(browser);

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

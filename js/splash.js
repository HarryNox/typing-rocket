// 起動時のサークルロゴ: フェードイン → 少し表示 → フェードアウトしてタイトルへ。クリック・キーでスキップ
(function (root) {
  'use strict';

  const FADE_IN = 800, HOLD = 2000, FADE_OUT = 900;   // ms（CSS の transition と揃える）

  let el = null, timers = [], onDone = null;

  function later(ms, fn) { timers.push(setTimeout(fn, ms)); }

  // 表示し終えたとき・スキップしたときに onDone を1回だけ呼ぶ
  function start(splashEl, done) {
    el = splashEl;
    onDone = done;
    el.hidden = false;
    el.addEventListener('click', finish);
    const still = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 画像の読み込みを待ってから出す（途中で急に現れないように）。読めなくても先へ進む
    const img = el.querySelector('img');
    const ready = img && img.decode ? img.decode().catch(() => {}) : Promise.resolve();
    ready.then(() => {
      if (!onDone) return; // 読み込み中にスキップされた
      void el.offsetWidth; // 透明な状態を一度描いてからフェードさせる
      el.classList.add('in');
      // 動きを減らす設定ではフェードなしで、表示する時間だけ待つ
      later(still ? HOLD : FADE_IN + HOLD, () => {
        if (still) { finish(); return; }
        el.classList.add('out');
        later(FADE_OUT, finish);
      });
    });
  }

  function finish() {
    if (!onDone) return;
    timers.forEach(clearTimeout);
    timers = [];
    el.removeEventListener('click', finish);
    el.hidden = true;
    const done = onDone;
    onDone = null;
    done();
  }

  root.Splash = { start, skip: finish, isRunning: () => onDone !== null };
})(window);

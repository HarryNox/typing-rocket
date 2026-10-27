// 開始画面の背景: 小さなドット絵ロケットが薄くゆっくり漂う（画面いっぱいの Canvas、UIの後ろ）
(function (root) {
  'use strict';

  const SCALE = 0.5;   // 結果画面のロケットに対する大きさ（1ドット = 2px）
  const ALPHA = 0.2;   // 背景に溶け込む程度の濃さ
  const MARGIN = 60;   // 画面外に出てから反対側へ回り込むまでの余白(px)

  let canvas = null, rafId = 0, last = 0, t = 0, ships = [];

  // 0〜1 の擬似乱数（毎回同じ並びにして見た目を安定させる）
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  function makeShips(W, H) {
    const rand = rng(7);
    const n = Math.max(4, Math.min(9, Math.round(W * H / 130000)));
    return Array.from({ length: n }, () => ({
      x: rand() * W,
      y: rand() * H,
      dir: -90 + (rand() - 0.5) * 100,     // 進む向き(度)。-90 = 真上。おおむね上向きに散らす
      speed: 10 + rand() * 12,              // px/秒
      wobble: 6 + rand() * 8,               // 向きの揺れ幅(度)
      phase: rand() * Math.PI * 2,
      period: 6 + rand() * 6                // 揺れの周期(秒)
    }));
  }

  function heading(s) {
    return s.dir + s.wobble * Math.sin(t * 2 * Math.PI / s.period + s.phase);
  }

  function resize() {
    const W = root.innerWidth, H = root.innerHeight;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W; canvas.height = H;
      ships = makeShips(W, H);
    }
  }

  function draw() {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = ALPHA;
    ctx.scale(SCALE, SCALE);
    ships.forEach(s => {
      // drawRocket の角度は真上が 0、右に傾くと正。進む向きに機首を合わせる
      Rocket.drawRocket(ctx, s.x / SCALE, s.y / SCALE, heading(s) + 90, 0.35, t);
    });
    ctx.restore();
  }

  function step(dt) {
    t += dt;
    const W = canvas.width, H = canvas.height;
    ships.forEach(s => {
      const a = heading(s) * Math.PI / 180;
      s.x += Math.cos(a) * s.speed * dt;
      s.y += Math.sin(a) * s.speed * dt;
      if (s.y < -MARGIN) s.y = H + MARGIN;
      else if (s.y > H + MARGIN) s.y = -MARGIN;
      if (s.x < -MARGIN) s.x = W + MARGIN;
      else if (s.x > W + MARGIN) s.x = -MARGIN;
    });
  }

  function driftFrame(now) {
    // タブ切り替え後などの大きな飛びは詰める
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    step(dt);
    draw();
    rafId = root.requestAnimationFrame(driftFrame);
  }

  function start(el) {
    stop();
    canvas = el;
    canvas.hidden = false;
    resize();
    draw();
    // 動きを減らす設定では止まった絵だけにする
    if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    last = 0;
    rafId = root.requestAnimationFrame(driftFrame);
  }

  function stop() {
    if (rafId) root.cancelAnimationFrame(rafId);
    rafId = 0;
    if (canvas) {
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = true;
    }
    canvas = null;
  }

  root.addEventListener('resize', () => { if (canvas) { resize(); draw(); } });

  root.TitleDrift = { start, stop, isRunning: () => rafId !== 0 };
})(window);

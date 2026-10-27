// プレイ画面右上の小さなロケット。調子が良いと薄いオーラ、正タイプ率不足・ペース不足だと煙が出る
// 判定（classify / smooth）は純粋関数。描画はキー入力に関わらず、tick からの update で状態だけ受け取る
(function (root) {
  'use strict';

  const CLEAR_RATE = 95;     // %（Rocket.CLEAR_RATE と同じ）
  const WARMUP_MS = 5000;    // 開始からこの時間は判定しない
  const WARMUP_KEYS = 10;    // 打鍵数がこれ未満の間も判定しない
  const HOLD_MS = 1500;      // 新しい状態がこの時間続いたら表示を切り替える（ちらつき防止）

  // 'neutral' | 'aura' | 'smoke' | 'smoke-heavy'
  // ペースは「今の文字数 ÷ 経過時間」から予測した最終文字数と目標を比べる。浮動小数の誤差を避けて整数で比較
  function classify({ correct, miss, elapsedMs, totalMs, target }) {
    const total = correct + miss;
    if (elapsedMs < WARMUP_MS || total < WARMUP_KEYS) return 'neutral';
    const lowRate = correct * 100 < CLEAR_RATE * total;
    const slow = correct * totalMs < target * elapsedMs;
    if (lowRate && slow) return 'smoke-heavy';
    if (lowRate || slow) return 'smoke';
    return 'aura';
  }

  // 表示中の状態 shown と、切り替え待ちの状態 pending（since から続いている）
  function smooth(track, raw, now) {
    if (!track) return { shown: raw, pending: raw, since: now };
    if (raw === track.shown) return { shown: raw, pending: raw, since: now };
    if (raw !== track.pending) return { shown: track.shown, pending: raw, since: now };
    if (now - track.since >= HOLD_MS) return { shown: raw, pending: raw, since: now };
    return track;
  }

  // ---------- 描画 ----------
  const W = 44, H = 64;        // 表示サイズ (CSS px)
  const SCALE = 0.5;           // 結果画面のロケット（1ドット 4px）を 1ドット 2px に縮める
  const D = 2;                 // このキャンバスでの1ドット
  const COLS = 12, ROWS = 22;  // ロケットのドット数
  const RX = W / 2;            // 機体の底の中心
  const RY = 56;
  const MARGIN = 8;            // HUD の数字との最小のすき間 (px)
  const FRAME_MS = 80;         // ドット絵なので 12fps 程度で十分

  let canvas = null, raf = 0, track = null, last = 0, t0 = 0;
  let aura = 0, smoke = 0, heavy = 0; // 実際に描く濃さ。状態の目標値へゆっくり近づける
  let halo = null;

  const reducedMotion = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // 機体のシルエットを 1〜2 ドット太らせた輪（オーラ用）。初回に一度だけ作る
  function buildHalo(doc) {
    const c = doc.createElement('canvas');
    c.width = COLS + 4;
    c.height = ROWS + 4;
    const g = c.getContext('2d');
    g.translate(2 + COLS / 2, 2 + ROWS);
    g.scale(1 / root.Rocket.DOT, 1 / root.Rocket.DOT);
    root.Rocket.drawRocket(g, 0, 0, 0, 0, 0);
    const a = g.getImageData(0, 0, c.width, c.height).data;
    const solid = (i, j) => i >= 0 && j >= 0 && i < c.width && j < c.height && a[(j * c.width + i) * 4 + 3] > 0;
    const ring = [[], []];
    for (let j = 0; j < c.height; j++) {
      for (let i = 0; i < c.width; i++) {
        if (solid(i, j)) continue;
        let d = 3;
        for (let dj = -2; dj <= 2; dj++) {
          for (let di = -2; di <= 2; di++) {
            if (solid(i + di, j + dj)) d = Math.min(d, Math.max(Math.abs(di), Math.abs(dj)));
          }
        }
        if (d <= 2) ring[d - 1].push([i - 2 - COLS / 2, j - 2 - ROWS]);
      }
    }
    return ring;
  }

  // 煙の粒。ノズルから左右に分かれて、機体の横をゆっくり上がりながら薄れる
  const PUFFS = [
    { side: -1, phase: 0.0 }, { side: 1, phase: 0.33 }, { side: -1, phase: 0.66 },
    { side: 1, phase: 0.16 }, { side: -1, phase: 0.5 }, { side: 1, phase: 0.83 }
  ];
  const PUFF_LIFE = 2.6; // 秒

  function drawSmoke(ctx, t, level, heavyLevel) {
    const count = heavyLevel > 0.5 ? 6 : 4;
    const color = heavyLevel > 0.5 ? '112,109,103' : '158,155,148';
    for (let n = 0; n < count; n++) {
      const p = PUFFS[n];
      const q = ((t / PUFF_LIFE + p.phase) % 1 + 1) % 1;
      const dx = p.side * (3 + Math.round(q * 5)) * D;
      const dy = -Math.round(q * 14) * D;
      const size = q < 0.3 ? 2 : 3;
      const alpha = level * (0.5 + 0.15 * heavyLevel) * Math.sin(Math.PI * Math.min(1, q * 1.15));
      if (alpha <= 0.01) continue;
      ctx.fillStyle = `rgba(${color},${alpha.toFixed(3)})`;
      const x = RX + dx - (size * D) / 2, y = RY + dy - size * D;
      ctx.fillRect(Math.round(x / D) * D, Math.round(y / D) * D, size * D, size * D);
    }
  }

  function draw(t) {
    if (!canvas || !root.Rocket) return;
    const dpr = root.devicePixelRatio || 1;
    if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;

    if (aura > 0.01) {
      if (!halo) halo = buildHalo(canvas.ownerDocument);
      const breathe = 0.85 + 0.15 * Math.sin(t * 2 * Math.PI / 3); // 3秒周期でわずかに濃淡
      [[halo[0], 0.42], [halo[1], 0.2]].forEach(([dots, k]) => {
        ctx.fillStyle = `rgba(240,190,70,${(aura * k * breathe).toFixed(3)})`;
        dots.forEach(([i, j]) => ctx.fillRect(RX + i * D, RY + j * D, D, D));
      });
    }
    if (smoke > 0.01) drawSmoke(ctx, t, smoke, heavy);

    ctx.save();
    ctx.translate(RX, RY);
    ctx.scale(SCALE, SCALE);
    root.Rocket.drawRocket(ctx, 0, 0, 0, 0, 0);
    ctx.restore();
  }

  // 状態ごとの目標の濃さ
  function targets() {
    const s = track ? track.shown : 'neutral';
    return { aura: s === 'aura' ? 1 : 0, smoke: s.startsWith('smoke') ? 1 : 0, heavy: s === 'smoke-heavy' ? 1 : 0 };
  }

  function settle() {
    const g = targets();
    aura = g.aura; smoke = g.smoke; heavy = g.heavy;
  }

  function frame(now) {
    raf = 0;
    if (!canvas) return;
    if (now - last >= FRAME_MS) {
      const dt = last ? Math.min(0.2, (now - last) / 1000) : 0;
      last = now;
      const g = targets();
      const ease = (v, to) => v + (to - v) * Math.min(1, dt * 2); // 0.5秒ほどでなじむ
      aura = ease(aura, g.aura); smoke = ease(smoke, g.smoke); heavy = ease(heavy, g.heavy);
      draw((now - t0) / 1000);
    }
    raf = root.requestAnimationFrame(frame);
  }

  function start(el) {
    stop();
    canvas = el;
    track = null;
    aura = smoke = heavy = 0;
    last = 0;
    t0 = root.performance ? root.performance.now() : 0;
    canvas.dataset.state = 'neutral';
    draw(0);
    if (!reducedMotion()) raf = root.requestAnimationFrame(frame);
  }

  // stats: { correct, miss, elapsedMs, totalMs, target }。now は省略時 Date.now()
  function update(stats, now) {
    if (!canvas) return;
    const prev = track ? track.shown : 'neutral';
    track = smooth(track, classify(stats), now === undefined ? Date.now() : now);
    canvas.dataset.state = track.shown;
    // 数字が伸びて HUD と重なりそうなら出さない（タイピングの邪魔をしない）
    const hud = canvas.ownerDocument.querySelector('.hud');
    const clear = !hud || hud.getBoundingClientRect().right + MARGIN <= canvas.getBoundingClientRect().left;
    canvas.style.visibility = clear ? '' : 'hidden';
    if (!raf && track.shown !== prev) { settle(); draw(0); } // 動きを減らす設定では静止画を描き直すだけ
  }

  function stop() {
    if (raf) root.cancelAnimationFrame(raf);
    raf = 0;
    canvas = null;
  }

  const api = { classify, smooth, start, update, stop, isRunning: () => raf !== 0, WARMUP_MS, WARMUP_KEYS, HOLD_MS };
  root.PlayStatus = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

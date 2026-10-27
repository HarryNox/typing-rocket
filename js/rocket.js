// 判定・軌道計算（純粋関数）と Canvas 描画
(function (root) {
  'use strict';

  const CHARS_PER_MIN = 50;
  const CLEAR_RATE = 95;  // %
  const CRASH_RATE = 80;  // %
  const KM_PER_CHAR = 2;  // 到達高度 = 文字数 × 2km
  const HOP_MAX_M = 20;   // 発射失敗時に浮く最大高さ (m)

  function targetChars(minutes) { return CHARS_PER_MIN * minutes; }

  // 正タイプ率に応じた傾き(度)。100%で0度、95%で5度、80%で35度、0%で90度（連続・単調）
  function tiltDeg(rate) {
    const r = Math.max(0, Math.min(1, rate));
    if (r >= 0.95) return (1 - r) * 100;
    if (r >= 0.80) return 5 + (0.95 - r) * 200;
    return 35 + (0.80 - r) * (55 / 0.80);
  }

  // correct=正打鍵数（=文字数）, miss=ミス打鍵数
  function judge(correct, miss, minutes) {
    const target = targetChars(minutes);
    const total = correct + miss;
    const rate = total > 0 ? correct / total : 0;
    let outcome;
    // 浮動小数の誤差を避けるため整数で比較
    if (correct < target) outcome = 'nolaunch';
    else if (correct * 100 < CRASH_RATE * total) outcome = 'crash';
    else if (correct * 100 < CLEAR_RATE * total) outcome = 'tilted';
    else outcome = 'clear';
    return { correct, miss, total, rate, target, minutes, outcome, cleared: outcome === 'clear' };
  }

  function messageFor(j) {
    switch (j.outcome) {
      case 'nolaunch':
        return { title: '発射失敗', detail: `文字数が足りません（あと ${j.target - j.correct} 文字）。` };
      case 'crash':
        return { title: '墜落', detail: `正タイプ率が ${CRASH_RATE}% 未満のため、途中でコースを外れました。` };
      case 'tilted':
        return { title: '宇宙で爆発', detail: '打ち上げは成功しましたが、正タイプ率が足りず宇宙で爆発しました。' };
      default:
        return { title: 'クリア', detail: 'ほぼまっすぐ上昇しました。' };
    }
  }

  // 高度(m) ⇔ 画面上の高さ(px)。大きな高度も収まるよう対数で圧縮
  function altToPx(m) { return 200 * Math.log10(1 + m / 10); }
  function pxToAlt(px) { return 10 * (Math.pow(10, px / 200) - 1); }

  function flightPlan(j) {
    const tilt = tiltDeg(j.rate);
    const fullAltM = j.correct * KM_PER_CHAR * 1000;
    switch (j.outcome) {
      case 'nolaunch': {
        const peakAltM = HOP_MAX_M * Math.min(1, j.correct / j.target);
        return { outcome: j.outcome, tilt, peakAltM, duration: 5.2 };
      }
      case 'crash':
        return { outcome: j.outcome, tilt, peakAltM: fullAltM * 0.4, duration: 6.7 };
      case 'tilted':
        return { outcome: j.outcome, tilt, peakAltM: fullAltM, duration: 6.4 };
      default:
        return { outcome: j.outcome, tilt, peakAltM: fullAltM, duration: 6.0 };
    }
  }

  const easeInOut = p => p * p * (3 - 2 * p);
  const easeOut = p => 1 - (1 - p) * (1 - p);
  const clamp01 = p => Math.max(0, Math.min(1, p));

  // t秒時点のロケットの姿勢。x,y は画面px（y は地面からの高さ）、angle は度（右に傾くと正）
  // alt は現在の高度、maxAlt はそこまでの最高高度 (m)
  function pose(plan, t) {
    const peakPx = altToPx(plan.peakAltM);
    const s = { x: 0, y: 0, angle: 0, flame: 0, alt: 0, maxAlt: 0, exploded: false, explodeT: 0, done: t >= plan.duration };

    if (plan.outcome === 'nolaunch') {
      const IGN = 1.5;
      if (t < IGN) {
        s.flame = 0.3 + 0.3 * Math.abs(Math.sin(t * 25)); // 点火するが出力不足
        return s;
      }
      const HOP_END = 2.5, TIP_END = 3.7;
      if (t < HOP_END) {
        const q = (t - IGN) / (HOP_END - IGN);
        s.y = peakPx * Math.sin(Math.PI * q);
        s.flame = 0.5 * (1 - q);
        s.angle = 6 * Math.sin(t * 18) * q;
      } else if (t < TIP_END) {
        const q = (t - HOP_END) / (TIP_END - HOP_END);
        s.angle = 90 * q * q;
      } else {
        s.angle = 90;
        s.exploded = true;
        s.explodeT = t - TIP_END;
      }
      s.alt = pxToAlt(s.y);
      s.maxAlt = t >= (IGN + HOP_END) / 2 ? plan.peakAltM : s.alt;
      return s;
    }

    const IGN = 1.0;
    if (t < IGN) {
      s.flame = t / IGN;
      return s;
    }

    if (plan.outcome === 'crash') {
      const UP = 2.2, VEER = 2.0;
      const tu = t - IGN;
      s.flame = 1;
      if (tu < UP) {
        const p = tu / UP;
        s.y = peakPx * easeOut(p);
        s.angle = 8 * Math.sin(t * 12) * p; // ふらつきながら上昇
      } else if (tu < UP + VEER) {
        const q = (tu - UP) / VEER;
        s.y = peakPx * (1 - q * q);
        s.x = 260 * Math.sin(q * Math.PI / 2);
        s.angle = 10 + 125 * q;
        s.flame = q < 0.6 ? 1 : 0;
      } else {
        s.x = 260;
        s.angle = 135;
        s.flame = 0;
        s.exploded = true;
        s.explodeT = tu - UP - VEER;
      }
      s.alt = pxToAlt(s.y);
      s.maxAlt = tu >= UP ? plan.peakAltM : s.alt;
      return s;
    }

    // tilted: 傾いたまま加速して上昇し、到達高度（宇宙）で爆発する。破片は無重力なのでその場に残る
    if (plan.outcome === 'tilted') {
      const UP = 3.5;
      const tu = t - IGN;
      const p = clamp01(tu / UP);
      const ramp = clamp01(tu / 0.8);
      s.angle = plan.tilt * ramp;
      s.y = peakPx * p * (0.3 + 0.7 * p);
      s.x = s.y * Math.tan(plan.tilt * Math.PI / 180) * ramp;
      if (tu < UP) {
        s.flame = 1;
        s.alt = pxToAlt(s.y);
      } else {
        s.exploded = true;
        s.explodeT = tu - UP;
        s.inSpace = true;
        s.alt = plan.peakAltM;
      }
      s.maxAlt = s.alt;
      return s;
    }

    // clear: 傾き tilt のまま上昇し、到達高度で止まる
    const FLY = 4.5;
    const p = clamp01((t - IGN) / FLY);
    const ramp = clamp01((t - IGN) / 0.8);
    s.flame = 1;
    s.y = peakPx * easeInOut(p);
    s.angle = plan.tilt * ramp;
    s.x = s.y * Math.tan(plan.tilt * Math.PI / 180) * ramp;
    s.alt = p >= 1 ? plan.peakAltM : pxToAlt(s.y);
    s.maxAlt = s.alt;
    return s;
  }

  function formatAlt(m) {
    if (m < 1000) return `${m.toFixed(1)} m`;
    return `${(m / 1000).toFixed(1)} km`;
  }

  // ---------- 描画 ----------
  const STARS = Array.from({ length: 120 }, (_, i) => {
    const r = Math.sin(i * 12.9898) * 43758.5453;
    const r2 = Math.sin(i * 78.233) * 12345.678;
    return { x: r - Math.floor(r), y: r2 - Math.floor(r2), s: (i % 3) + 1 };
  });

  function mix(a, b, k) {
    return a.map((v, i) => Math.round(v + (b[i] - v) * k));
  }

  function draw(ctx, plan, t) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const s = pose(plan, t);
    const groundY = H - 70;
    const camY = Math.max(0, s.y - (H * 0.55 - 70));
    // 宇宙で爆発するパターンは爆発が画面端で切れないよう、横方向もロケットに近く追う
    const lead = plan.outcome === 'tilted' ? W * 0.1 : W * 0.25;
    const camX = Math.sign(s.x) * Math.max(0, Math.abs(s.x) - lead);

    // 空（高度が上がるほど暗く）
    const k = clamp01(Math.log10(1 + s.alt / 100) / 3);
    const sky = `rgb(${mix([214, 226, 232], [28, 32, 40], k)})`;
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // 爆発直後は画面を揺らす（高度表示は揺らさない）
    ctx.save();
    const shake = s.exploded ? shakeOffset(s.explodeT) : [0, 0];
    ctx.translate(shake[0], shake[1]);

    // 星
    ctx.fillStyle = `rgba(255,255,255,${k})`;
    STARS.forEach(st => {
      const y = ((st.y * H + camY * 0.3 * st.s) % H + H) % H;
      const x = ((st.x * W - camX * 0.3) % W + W) % W;
      ctx.fillRect(x, y, st.s, st.s);
    });

    // 地面と発射台
    const gy = groundY + camY;
    if (gy < H) drawGround(ctx, W, H, Math.round(W / 2 - camX), Math.round(gy));

    const rx = Math.round(W / 2 + s.x - camX);
    const ry = Math.round(groundY - s.y + camY);

    // 地上で倒れた時に地面へめり込まないよう持ち上げる
    const lift = s.y === 0 ? 24 * Math.sin(s.angle * Math.PI / 180) : 0;
    if (s.exploded) {
      const a = s.angle * Math.PI / 180;
      const cx = rx + 44 * Math.sin(a);
      const cy = Math.min(ry - lift - 44 * Math.cos(a), gy - 16);
      if (s.explodeT < FUSE) {
        // 点火した TNT のように白く点滅しながら膨らむ
        const q = s.explodeT / FUSE;
        const white = Math.floor(s.explodeT / 0.075) % 2 === 0;
        drawRocket(ctx, rx, ry - lift, s.angle, 0, t, { white, scale: 1 + 0.18 * q * q, cx, cy });
      }
      if (s.inSpace) drawSpaceExplosion(ctx, cx, cy, s.explodeT);
      else drawExplosion(ctx, cx, cy, gy, s.explodeT);
    } else {
      const jitter = s.flame > 0 && s.y < 5 ? Math.round(Math.sin(t * 60) * 1.5) : 0;
      drawRocket(ctx, rx + jitter, ry - lift, s.angle, s.flame, t);
    }
    ctx.restore();

    // 高度表示。下降・墜落後や宇宙での爆発後は最高高度も並べる（結果表の「最高到達高度」と揃える）
    const lines = [`高度 ${formatAlt(s.alt)}`];
    if (formatAlt(s.maxAlt) !== formatAlt(s.alt) || s.inSpace) lines.push(`最高 ${formatAlt(s.maxAlt)}`);
    // 星と重ならないよう下地を敷く
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 180, 20 + 22 * lines.length);
    ctx.fillStyle = k > 0.5 ? '#eee' : '#222';
    ctx.font = '16px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    lines.forEach((line, i) => ctx.fillText(line, 14, 28 + 22 * i));
    if (s.exploded) drawFlash(ctx, s.explodeT);
    return s;
  }

  // ---------- ロケットと発射台（ドット絵調） ----------
  const DOT = 4; // 1ドットの大きさ(px)。爆発の粒と同じく粗い格子にする

  // 1文字 = 1ドット。'.' は透明
  const ROCKET_MAP = [
    '.....KK.....',
    '....KRDK....',
    '....KRDK....',
    '...KRRRDK...',
    '..KRRRRRDK..',
    '..KKKKKKKK..',
    '..KWWWWWSK..',
    '..KWWWWWSK..',
    '..KWKKKKSK..',
    '..KWKLBKSK..',
    '..KWKBBKSK..',
    '..KWKKKKSK..',
    '..KWWWWWSK..',
    '..KRRRRRDK..',
    '..KWWWWWSK..',
    '.KKWWWWWSKK.',
    'KRKWWWWWSKDK',
    'KRKWWWWWSKDK',
    'KRKWWWWWSKDK',
    'KRKWWWWWSKDK',
    'KKKKKKKKKKKK',
    '...KGGGGK...'
  ];
  const ROCKET_COLORS = { K: '#222', W: '#fafaf5', S: '#d6d3c7', R: '#b0432c', D: '#7e2f1f', B: '#5d7a8c', L: '#cfe0ea', G: '#6b6b6b' };
  const ROCKET_WHITE = { K: '#9a9a9a', W: '#fff', S: '#fff', R: '#fff', D: '#fff', B: '#fff', L: '#fff', G: '#fff' };
  const FLAME_ROWS = 10;

  // 鉄骨タワー（上に赤い標識灯、X字の筋交い）
  const TOWER_MAP = ['..RR..', 'KKKKKK'].concat(...Array(7).fill(['KM..MK', 'K.MM.K', 'KM..MK', 'KKKKKK']));
  const TOWER_COLORS = { K: '#222', M: '#7a7a74', R: '#b0432c' };

  function paintMap(ctx, rows, colors, x, y, size) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const c = colors[row[i]];
        if (!c) continue;
        ctx.fillStyle = c;
        ctx.fillRect(x + i * size, y + j * size, size, size);
      }
    });
  }

  // 地面（土）と発射台。ox は発射台の中心、oy は地表の y（どちらも整数 px）
  function drawGround(ctx, W, H, ox, oy) {
    ctx.fillStyle = '#b9b29f';
    ctx.fillRect(-10, oy, W + 20, H - oy + 10);
    // 土の粒。ワールド座標で固定した模様にして、カメラが動いても一緒に流れるようにする
    const i0 = Math.floor(-ox / DOT) - 3, i1 = Math.ceil((W - ox) / DOT) + 3;
    for (let i = i0; i <= i1; i++) {
      for (let j = 0; oy + j * DOT < H + 10; j++) {
        let c = null;
        if (j === 0) c = '#8a7a5a';
        else {
          const r = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
          const h = r - Math.floor(r);
          if (h > 0.93) c = '#a3946f';
          else if (h < 0.03) c = '#8a7a5a';
        }
        if (c) { ctx.fillStyle = c; ctx.fillRect(ox + i * DOT, oy + j * DOT, DOT, DOT); }
      }
    }
    // コンクリートの台座（地表と同じ高さ）。継ぎ目と、ロケットの真下に炎の逃げ溝
    for (let i = -17; i <= 11; i++) {
      for (let j = 0; j < 3; j++) {
        let c = j === 0 ? '#a19f96' : '#85837b';
        if (j > 0 && (i + 17) % 6 === 0) c = '#6a6862';
        if (j > 0 && i >= -3 && i <= 2) c = '#3a3936';
        if (i === -17 || i === 11) c = '#5e5c57';
        ctx.fillStyle = c;
        ctx.fillRect(ox + i * DOT, oy + j * DOT, DOT, DOT);
      }
    }
    paintMap(ctx, TOWER_MAP, TOWER_COLORS, ox - 16 * DOT, oy - TOWER_MAP.length * DOT, DOT);
    // ロケットへ伸びる腕
    paintMap(ctx, ['KKK', 'M..'], TOWER_COLORS, ox - 10 * DOT, oy - 15 * DOT, DOT);
  }

  // 噴射炎（ドット単位）。中心ほど明るく、行ごとに幅が揺らぐ
  function paintFlame(octx, top, flame, t) {
    const len = Math.min(FLAME_ROWS, Math.round((5 + 2 * Math.sin(t * 40)) * flame + 1.5));
    for (let r = 0; r < len; r++) {
      const wob = Math.sin(t * 31 + r * 1.7) > 0.4 ? 1 : 0;
      const hw = Math.max(1, Math.round(3 * (1 - r / len) + 0.4) - (r > 0 ? wob : 0));
      for (let dx = -hw; dx < hw; dx++) {
        const edge = dx === -hw || dx === hw - 1;
        let c = r < len * 0.45 ? '#fff3c4' : '#f6c453';
        if (edge) c = '#e08a3c';
        if (r === len - 1) c = '#b0432c';
        octx.fillStyle = c;
        octx.fillRect(6 + dx, top + r, 1, 1);
      }
    }
  }

  let rocketCanvas = null;

  // ドット絵のロケット（原点 = 機体の底、上向き）
  // 1ドット = 1px の小さな画像に描いてから、補間なしで拡大・回転して貼るので傾いてもにじまない
  // fx: 爆発直前用。white で白塗り、(cx, cy) を中心に scale 倍に膨らませる
  function drawRocket(ctx, x, y, angle, flame, t, fx) {
    const cols = ROCKET_MAP[0].length, rows = ROCKET_MAP.length;
    if (!rocketCanvas) {
      rocketCanvas = ctx.canvas.ownerDocument.createElement('canvas');
      rocketCanvas.width = cols;
      rocketCanvas.height = rows + FLAME_ROWS;
    }
    const octx = rocketCanvas.getContext('2d');
    octx.clearRect(0, 0, rocketCanvas.width, rocketCanvas.height);
    paintMap(octx, ROCKET_MAP, fx && fx.white ? ROCKET_WHITE : ROCKET_COLORS, 0, 0, 1);
    if (flame > 0) paintFlame(octx, rows, flame, t);

    ctx.save();
    if (fx) {
      ctx.translate(fx.cx, fx.cy);
      ctx.scale(fx.scale, fx.scale);
      ctx.translate(-fx.cx, -fx.cy);
    }
    ctx.translate(x, y);
    ctx.rotate(angle * Math.PI / 180);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(rocketCanvas, -cols / 2 * DOT, -rows * DOT, cols * DOT, rocketCanvas.height * DOT);
    ctx.restore();
  }

  // ---------- 爆発（四角い粒のブロック調） ----------
  // explodeT: 0〜FUSE は点滅、FUSE で白いフラッシュ、その後に粒が飛び散り煙が薄れる
  const FUSE = 0.45;

  // 固定シードの疑似乱数。毎回同じ粒の配置になり、描画もテストも再現できる
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let r = Math.imul(a ^ (a >>> 15), 1 | a);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  const PARTICLES = (() => {
    const rand = rng(20261027);
    const dir = (spread, up) => {
      const a = rand() * Math.PI * 2;
      return [Math.cos(a) * spread, Math.sin(a) * spread * 0.8 - up];
    };
    const fire = Array.from({ length: 22 }, () => {
      const [vx, vy] = dir(160 + rand() * 220, 40);
      return { vx, vy, size: 6 + Math.floor(rand() * 3) * 3, life: 0.35 + rand() * 0.3,
        color: ['#fff3c4', '#f6c453', '#e08a3c', '#b0432c'][Math.floor(rand() * 4)] };
    });
    const smoke = Array.from({ length: 30 }, () => {
      const [vx, vy] = dir(40 + rand() * 110, 25);
      return { ox: (rand() - 0.5) * 50, oy: (rand() - 0.5) * 40, vx, vy,
        delay: rand() * 0.15, life: 0.6 + rand() * 0.25, size: 10 + Math.floor(rand() * 4) * 4,
        shade: 200 + Math.floor(rand() * 5) * 12 };
    });
    const debris = Array.from({ length: 16 }, (_, i) => ({
      vx: (rand() - 0.5) * 420, vy: -(220 + rand() * 260), size: 5 + Math.floor(rand() * 3) * 2,
      color: i % 4 === 3 ? ['#fafaf5', '#b0432c'][Math.floor(rand() * 2)] : ['#8a7a5a', '#6b5d43', '#a3946f'][Math.floor(rand() * 3)]
    }));
    return { fire, smoke, debris };
  })();

  function shakeOffset(et) {
    const u = et - FUSE;
    if (u < 0 || u > 0.5) return [0, 0];
    const amp = 6 * (1 - u / 0.5);
    return [Math.round(Math.sin(u * 90) * amp), Math.round(Math.cos(u * 70) * amp * 0.7)];
  }

  // 画素格子にそろえた四角。下と右に影を付けてドット絵風にする
  function block(ctx, x, y, size, color, alpha, shadeColor) {
    const sz = Math.max(2, Math.round(size / 2) * 2);
    const px = Math.round((x - sz / 2) / 2) * 2, py = Math.round((y - sz / 2) / 2) * 2;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(px, py, sz, sz);
    if (shadeColor && sz >= 8) {
      const e = Math.max(2, Math.round(sz / 8) * 2);
      ctx.fillStyle = shadeColor;
      ctx.fillRect(px, py + sz - e, sz, e);
      ctx.fillRect(px + sz - e, py, e, sz - e);
    }
  }

  function drawExplosion(ctx, x, y, gy, et) {
    const u = et - FUSE;
    if (u < 0) return;
    ctx.save();

    // 地面の破片（土・機体のかけら）。放物線で飛び、地面で止まる
    if (gy - y < 60) {
      const G = 900;
      PARTICLES.debris.forEach(d => {
        let tt = u;
        const tLand = (-d.vy + Math.sqrt(d.vy * d.vy + 2 * G * (gy - y))) / G;
        tt = Math.min(tt, tLand);
        const px = x + d.vx * tt;
        const py = Math.min(y + d.vy * tt + 0.5 * G * tt * tt, gy - d.size / 2);
        block(ctx, px, py, d.size, d.color, 1 - clamp01((u - 0.65) / 0.35));
      });
    }

    // 白〜灰色の四角い煙。膨らみながら漂い、薄れて消える
    PARTICLES.smoke.forEach(p => {
      const v = u - p.delay;
      if (v < 0 || v > p.life) return;
      const q = v / p.life;
      const drift = easeOut(q);
      const px = x + p.ox + p.vx * drift;
      const sz = p.size * (0.6 + 1.1 * drift);
      const py = Math.min(y + p.oy + p.vy * drift - 30 * q, gy - sz / 2);
      const c = p.shade;
      block(ctx, px, py, sz, `rgb(${c},${c},${c})`, 0.95 * (1 - q * q),
        `rgb(${c - 40},${c - 40},${c - 40})`);
    });

    // 火の粉。勢いよく四方へ飛んで小さくなる
    PARTICLES.fire.forEach(p => {
      if (u > p.life) return;
      const q = u / p.life;
      const drift = easeOut(q) * p.life;
      block(ctx, x + p.vx * drift, Math.min(y + p.vy * drift, gy - 3), p.size * (1 - 0.6 * q), p.color, 1);
    });

    ctx.restore();
  }

  // 宇宙用の粒。上向きの偏りをなくして四方へ均等に広げ、土の代わりに機体の破片を飛ばす
  const SPACE_PARTICLES = (() => {
    const rand = rng(20261028);
    const dir = speed => {
      const a = rand() * Math.PI * 2;
      return [Math.cos(a) * speed, Math.sin(a) * speed];
    };
    const fire = Array.from({ length: 22 }, () => {
      const [vx, vy] = dir(160 + rand() * 220);
      return { vx, vy, size: 6 + Math.floor(rand() * 3) * 3, life: 0.35 + rand() * 0.3,
        color: ['#fff3c4', '#f6c453', '#e08a3c', '#b0432c'][Math.floor(rand() * 4)] };
    });
    const smoke = Array.from({ length: 30 }, () => {
      const [vx, vy] = dir(50 + rand() * 100);
      return { ox: (rand() - 0.5) * 40, oy: (rand() - 0.5) * 40, vx, vy,
        delay: rand() * 0.15, life: 0.8 + rand() * 0.3, size: 10 + Math.floor(rand() * 4) * 4,
        shade: 170 + Math.floor(rand() * 5) * 12 };
    });
    const hull = Array.from({ length: 14 }, () => {
      const [vx, vy] = dir(70 + rand() * 190);
      return { vx, vy, size: DOT * (1 + Math.floor(rand() * 2)), life: 1.0 + rand() * 0.3,
        color: ['#fafaf5', '#d6d3c7', '#b0432c', '#7e2f1f', '#5d7a8c', '#6b6b6b'][Math.floor(rand() * 6)] };
    });
    return { fire, smoke, hull };
  })();

  function drawSpaceExplosion(ctx, x, y, et) {
    const u = et - FUSE;
    if (u < 0) return;
    ctx.save();

    // 煙はゆっくり膨らみながら漂って薄れる（浮き上がらない）
    SPACE_PARTICLES.smoke.forEach(p => {
      const v = u - p.delay;
      if (v < 0 || v > p.life) return;
      const q = v / p.life;
      const drift = easeOut(q);
      const c = p.shade;
      block(ctx, x + p.ox + p.vx * drift, y + p.oy + p.vy * drift, p.size * (0.6 + 1.1 * drift),
        `rgb(${c},${c},${c})`, 0.9 * (1 - q * q), `rgb(${c - 40},${c - 40},${c - 40})`);
    });

    // 機体の破片。落ちずにまっすぐ流れていき、最後に消える
    SPACE_PARTICLES.hull.forEach(d => {
      if (u > d.life) return;
      const q = u / d.life;
      const drift = q * (1 - 0.3 * q) * d.life;
      block(ctx, x + d.vx * drift, y + d.vy * drift, d.size, d.color, 1 - clamp01((q - 0.7) / 0.3));
    });

    // 火の粉。勢いよく四方へ飛んで小さくなる
    SPACE_PARTICLES.fire.forEach(p => {
      if (u > p.life) return;
      const q = u / p.life;
      const drift = easeOut(q) * p.life;
      block(ctx, x + p.vx * drift, y + p.vy * drift, p.size * (1 - 0.6 * q), p.color, 1);
    });

    ctx.restore();
  }

  // 一瞬の白いフラッシュ（高度表示も含め画面全体を覆う）
  function drawFlash(ctx, et) {
    const u = et - FUSE;
    if (u < 0 || u >= 0.12) return;
    ctx.save();
    ctx.globalAlpha = 0.85 * (1 - u / 0.12);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  const api = { CHARS_PER_MIN, CLEAR_RATE, CRASH_RATE, KM_PER_CHAR, targetChars, tiltDeg, judge, messageFor, flightPlan, pose, altToPx, pxToAlt, formatAlt, draw, DOT, drawGround, drawRocket };
  root.Rocket = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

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
        return { title: '発射失敗', detail: `文字数が目標に届かず、エンジンが出力不足で発射できませんでした（あと ${j.target - j.correct} 文字）` };
      case 'crash':
        return { title: '墜落', detail: `正タイプ率が ${CRASH_RATE}% 未満のため、途中でコースを外れて墜落しました` };
      case 'tilted':
        return { title: '未クリア', detail: `打ち上げ成功！ でも正タイプ率が ${CLEAR_RATE}% 未満のため、ロケットが傾いて飛びました` };
      default:
        return { title: 'クリア！', detail: 'まっすぐ宇宙へ到達しました' };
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
      default:
        return { outcome: j.outcome, tilt, peakAltM: fullAltM, duration: 6.0 };
    }
  }

  const easeInOut = p => p * p * (3 - 2 * p);
  const easeOut = p => 1 - (1 - p) * (1 - p);
  const clamp01 = p => Math.max(0, Math.min(1, p));

  // t秒時点のロケットの姿勢。x,y は画面px（y は地面からの高さ）、angle は度（右に傾くと正）
  function pose(plan, t) {
    const peakPx = altToPx(plan.peakAltM);
    const s = { x: 0, y: 0, angle: 0, flame: 0, alt: 0, exploded: false, explodeT: 0, done: t >= plan.duration };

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
      return s;
    }

    // tilted / clear: 傾き tilt のまま上昇し、到達高度で止まる
    const FLY = 4.5;
    const p = clamp01((t - IGN) / FLY);
    const ramp = clamp01((t - IGN) / 0.8);
    s.flame = 1;
    s.y = peakPx * easeInOut(p);
    s.angle = plan.tilt * ramp;
    s.x = s.y * Math.tan(plan.tilt * Math.PI / 180) * ramp;
    s.alt = p >= 1 ? plan.peakAltM : pxToAlt(s.y);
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
    const camX = Math.sign(s.x) * Math.max(0, Math.abs(s.x) - W * 0.25);

    // 空（高度が上がるほど暗く）
    const k = clamp01(Math.log10(1 + s.alt / 100) / 3);
    const top = mix([90, 170, 240], [3, 6, 20], k);
    const bottom = mix([190, 225, 255], [15, 20, 50], k);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgb(${top})`);
    g.addColorStop(1, `rgb(${bottom})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 星
    ctx.fillStyle = `rgba(255,255,255,${k})`;
    STARS.forEach(st => {
      const y = ((st.y * H + camY * 0.3 * st.s) % H + H) % H;
      const x = ((st.x * W - camX * 0.3) % W + W) % W;
      ctx.fillRect(x, y, st.s, st.s);
    });

    // 地面と発射台
    const gy = groundY + camY;
    if (gy < H) {
      ctx.fillStyle = '#3d6b3a';
      ctx.fillRect(0, gy, W, H - gy);
      ctx.fillStyle = '#777';
      ctx.fillRect(W / 2 - 40 - camX, gy - 6, 80, 6);
      ctx.fillRect(W / 2 - 52 - camX, gy - 120, 8, 114);
    }

    const rx = W / 2 + s.x - camX;
    const ry = groundY - s.y + camY;

    if (s.exploded) {
      drawExplosion(ctx, rx, Math.min(ry, gy), s.explodeT);
    } else {
      // 地上で倒れた時に地面へめり込まないよう持ち上げる
      const lift = s.y === 0 ? 14 * Math.sin(s.angle * Math.PI / 180) : 0;
      const shake = s.flame > 0 && s.y < 5 ? Math.sin(t * 60) * 1.5 : 0;
      drawRocket(ctx, rx + shake, ry - lift, s.angle, s.flame, t);
    }

    // 高度表示
    ctx.fillStyle = k > 0.5 ? '#fff' : '#102040';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`高度 ${formatAlt(s.alt)}`, 14, 28);
    return s;
  }

  function drawRocket(ctx, x, y, angle, flame, t) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle * Math.PI / 180);
    if (flame > 0) {
      const len = (22 + 10 * Math.sin(t * 40)) * flame + 6;
      const fg = ctx.createLinearGradient(0, 0, 0, len);
      fg.addColorStop(0, '#fff6a0');
      fg.addColorStop(0.5, '#ff9a1f');
      fg.addColorStop(1, 'rgba(255,60,0,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-9, 0);
      ctx.quadraticCurveTo(0, len * 1.6, 9, 0);
      ctx.fill();
    }
    // 翼
    ctx.fillStyle = '#d33';
    ctx.beginPath();
    ctx.moveTo(-14, -22); ctx.lineTo(-24, 0); ctx.lineTo(-14, 0); ctx.closePath();
    ctx.moveTo(14, -22); ctx.lineTo(24, 0); ctx.lineTo(14, 0); ctx.closePath();
    ctx.fill();
    // 胴体
    ctx.fillStyle = '#f2f2f5';
    ctx.beginPath();
    ctx.moveTo(-14, 0); ctx.lineTo(-14, -60);
    ctx.quadraticCurveTo(0, -100, 14, -60);
    ctx.lineTo(14, 0); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#889';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // 窓
    ctx.fillStyle = '#3a8ee6';
    ctx.beginPath();
    ctx.arc(0, -52, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawExplosion(ctx, x, y, et) {
    const p = clamp01(et / 1.2);
    for (let i = 0; i < 3; i++) {
      const r = (30 + i * 22) * easeOut(p) + 8;
      ctx.fillStyle = ['rgba(255,240,150,', 'rgba(255,140,30,', 'rgba(120,120,120,'][i] + (1 - p * 0.7) * (0.9 - i * 0.2) + ')';
      ctx.beginPath();
      ctx.arc(x, y - r * 0.5, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const api = { CHARS_PER_MIN, CLEAR_RATE, CRASH_RATE, KM_PER_CHAR, targetChars, tiltDeg, judge, messageFor, flightPlan, pose, altToPx, pxToAlt, formatAlt, draw };
  root.Rocket = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

// プレイ画面下のキーボード図と指ガイド（JIS 配列の文字キー部分）
(function (root) {
  'use strict';

  const U = 40;      // 1キー分の幅（SVG座標）
  const KEY = 36;    // キーの見た目の大きさ
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // 段ごとの開始位置（キー幅単位）と並び
  const ROWS = [
    { x: 0, keys: '1234567890-^¥' },
    { x: 0.5, keys: 'qwertyuiop@[' },
    { x: 0.75, keys: 'asdfghjkl;:]' },
    { x: 1.25, keys: 'zxcvbnm,./_' }
  ];

  // 標準的なホームポジションでの担当指（L/R + 5=小指 … 2=人差し指, 1=親指）
  const FINGER_KEYS = {
    L5: '1qaz', L4: '2wsx', L3: '3edc', L2: '4rfv5tgb',
    R2: '6yhn7ujm', R3: '8ik,', R4: '9ol.', R5: '0p;/-^¥@[:]_'
  };
  const FINGER = {};
  Object.keys(FINGER_KEYS).forEach(f => { for (const k of FINGER_KEYS[f]) FINGER[k] = f; });
  FINGER.ShiftL = 'L5';
  FINGER.ShiftR = 'R5';
  FINGER.Space = 'R1';

  // シフトが要る記号は、反対側の手のシフトと組み合わせる
  const SHIFTED = { '?': '/', '!': '1' };

  // 文字 → 押すキー（1〜2個）。図にない文字は空配列
  function keysFor(ch) {
    if (ch === ' ') return ['Space'];
    const c = SHIFTED[ch] || (ch || '').toLowerCase();
    if (!FINGER[c]) return [];
    if (!SHIFTED[ch]) return [c];
    return [c, FINGER[c][0] === 'L' ? 'ShiftR' : 'ShiftL'];
  }

  function fingersFor(ch) {
    return keysFor(ch).map(k => FINGER[k]);
  }

  // 指の形: 中心x（ホーム段のキーの中心）、指先のy。下端は図の下で切れる
  const HOME = { L5: 'a', L4: 's', L3: 'd', L2: 'f', R2: 'j', R3: 'k', R4: 'l', R5: ';' };
  const TIP = { 5: 226, 4: 212, 3: 204, 2: 212 };
  const FINGER_W = 28;
  const SPREAD = 10;   // 親指の場所を空けるため、左右の手を外側へずらす量
  const THUMB = { w: 30, len: 40, tilt: 22 };
  const HEIGHT = 268;
  const WIDTH = 13.5 * U - (U - KEY);

  function el(name, attrs, parent) {
    const e = document.createElementNS(SVG_NS, name);
    Object.keys(attrs).forEach(k => e.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(e);
    return e;
  }

  // 上が半円の縦長の形（中心x=cx、上端top、下端bottom）
  function pill(cx, top, w, bottom) {
    const r = w / 2;
    return `M${cx - r},${bottom} V${top + r} A${r},${r} 0 0 1 ${cx + r},${top + r} V${bottom} Z`;
  }

  let svg = null;
  let missTimer = 0;

  function addKey(id, label, x, y, w, cls) {
    const g = el('g', { class: 'key' + (cls ? ' ' + cls : ''), 'data-key': id }, svg);
    el('rect', { x, y, width: w, height: KEY }, g);
    if (label) {
      const t = el('text', { x: x + w / 2, y: y + KEY / 2 + 1 }, g);
      t.textContent = label;
    }
    return g;
  }

  function mount(container) {
    const homeX = {};
    svg = el('svg', { viewBox: `-1 -1 ${WIDTH + 2} ${HEIGHT + 2}`, class: 'kb-svg', role: 'img', 'aria-label': 'キーボードと指の位置' });
    ROWS.forEach((row, r) => {
      [...row.keys].forEach((k, i) => {
        const x = (row.x + i) * U;
        const g = addKey(k, k.toUpperCase(), x, r * U, KEY, 'f-' + FINGER[k]);
        if (k === 'f' || k === 'j') el('rect', { class: 'home', x: x + KEY / 2 - 5, y: r * U + KEY - 7, width: 10, height: 2 }, g);
        homeX[k] = x + KEY / 2;
      });
    });
    addKey('ShiftL', 'shift', 0, 3 * U, 1.25 * U - (U - KEY), 'mod f-L5');
    addKey('ShiftR', 'shift', 12.25 * U, 3 * U, 1.25 * U - (U - KEY), 'mod f-R5');
    addKey('Eisu', '英数', 2.25 * U, 4 * U, KEY, 'mod');
    addKey('Space', '', 3.25 * U, 4 * U, 5 * U - (U - KEY), 'mod f-R1');
    addKey('Kana', 'かな', 8.25 * U, 4 * U, KEY, 'mod');

    // 手: 指は担当キーの列の下、親指はスペースの下で内側に傾ける
    const thumbX = { L1: 4.8 * U, R1: 6.6 * U };
    ['L', 'R'].forEach(side => {
      ['5', '4', '3', '2'].forEach(n => {
        const f = side + n;
        el('path', { class: 'finger', 'data-finger': f, d: pill(homeX[HOME[f]] + (side === 'L' ? -SPREAD : SPREAD), TIP[n], FINGER_W, HEIGHT + 10) }, svg);
      });
      const f = side + '1';
      el('path', {
        class: 'finger', 'data-finger': f, d: pill(0, -THUMB.len, THUMB.w, 30),
        transform: `translate(${thumbX[f]} ${HEIGHT}) rotate(${side === 'L' ? THUMB.tilt : -THUMB.tilt})`
      }, svg);
    });
    container.replaceChildren(svg);
  }

  function setClass(cls, keys, fingers) {
    svg.querySelectorAll('.' + cls).forEach(e => e.classList.remove(cls));
    keys.forEach(k => { const e = svg.querySelector(`[data-key="${k}"]`); if (e) e.classList.add(cls); });
    (fingers || []).forEach(f => svg.querySelector(`[data-finger="${f}"]`).classList.add(cls));
  }

  // 次に押すキーとその指を光らせる。null で消す
  function show(ch) {
    if (!svg) return;
    setClass('on', ch ? keysFor(ch) : [], ch ? fingersFor(ch) : []);
  }

  // ミスで押されたキーを一瞬だけ示す
  function miss(ch) {
    if (!svg) return;
    clearTimeout(missTimer);
    setClass('miss', keysFor(ch));
    missTimer = setTimeout(() => setClass('miss', []), 250);
  }

  const api = { keysFor, fingersFor, mount, show, miss };
  root.Keyboard = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

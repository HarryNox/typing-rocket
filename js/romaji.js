// ひらがな読み → ローマ字入力の判定（表記ゆれ対応）
(function (root) {
  'use strict';

  // 先頭の候補がガイド表示に使われる
  const KANA = {
    'あ': ['a'], 'い': ['i', 'yi'], 'う': ['u', 'wu', 'whu'], 'え': ['e'], 'お': ['o'],
    'か': ['ka', 'ca'], 'き': ['ki'], 'く': ['ku', 'cu', 'qu'], 'け': ['ke'], 'こ': ['ko', 'co'],
    'さ': ['sa'], 'し': ['shi', 'si', 'ci'], 'す': ['su'], 'せ': ['se', 'ce'], 'そ': ['so'],
    'た': ['ta'], 'ち': ['chi', 'ti'], 'つ': ['tsu', 'tu'], 'て': ['te'], 'と': ['to'],
    'な': ['na'], 'に': ['ni'], 'ぬ': ['nu'], 'ね': ['ne'], 'の': ['no'],
    'は': ['ha'], 'ひ': ['hi'], 'ふ': ['fu', 'hu'], 'へ': ['he'], 'ほ': ['ho'],
    'ま': ['ma'], 'み': ['mi'], 'む': ['mu'], 'め': ['me'], 'も': ['mo'],
    'や': ['ya'], 'ゆ': ['yu'], 'よ': ['yo'],
    'ら': ['ra'], 'り': ['ri'], 'る': ['ru'], 'れ': ['re'], 'ろ': ['ro'],
    'わ': ['wa'], 'を': ['wo'],
    'が': ['ga'], 'ぎ': ['gi'], 'ぐ': ['gu'], 'げ': ['ge'], 'ご': ['go'],
    'ざ': ['za'], 'じ': ['ji', 'zi'], 'ず': ['zu'], 'ぜ': ['ze'], 'ぞ': ['zo'],
    'だ': ['da'], 'ぢ': ['di'], 'づ': ['du'], 'で': ['de'], 'ど': ['do'],
    'ば': ['ba'], 'び': ['bi'], 'ぶ': ['bu'], 'べ': ['be'], 'ぼ': ['bo'],
    'ぱ': ['pa'], 'ぴ': ['pi'], 'ぷ': ['pu'], 'ぺ': ['pe'], 'ぽ': ['po'],
    'ぁ': ['xa', 'la'], 'ぃ': ['xi', 'li'], 'ぅ': ['xu', 'lu'], 'ぇ': ['xe', 'le'], 'ぉ': ['xo', 'lo'],
    'ゃ': ['xya', 'lya'], 'ゅ': ['xyu', 'lyu'], 'ょ': ['xyo', 'lyo'],
    'っ': ['xtu', 'ltu', 'xtsu', 'ltsu'], 'ゎ': ['xwa', 'lwa'],
    'ー': ['-'], '、': [','], '。': ['.'], '？': ['?'], '！': ['!']
  };

  const COMBO = {
    'きゃ': ['kya'], 'きゅ': ['kyu'], 'きょ': ['kyo'],
    'しゃ': ['sha', 'sya'], 'しゅ': ['shu', 'syu'], 'しょ': ['sho', 'syo'], 'しぇ': ['she', 'sye'],
    'ちゃ': ['cha', 'tya', 'cya'], 'ちゅ': ['chu', 'tyu', 'cyu'], 'ちょ': ['cho', 'tyo', 'cyo'], 'ちぇ': ['che', 'tye'],
    'にゃ': ['nya'], 'にゅ': ['nyu'], 'にょ': ['nyo'],
    'ひゃ': ['hya'], 'ひゅ': ['hyu'], 'ひょ': ['hyo'],
    'みゃ': ['mya'], 'みゅ': ['myu'], 'みょ': ['myo'],
    'りゃ': ['rya'], 'りゅ': ['ryu'], 'りょ': ['ryo'],
    'ぎゃ': ['gya'], 'ぎゅ': ['gyu'], 'ぎょ': ['gyo'],
    'じゃ': ['ja', 'zya', 'jya'], 'じゅ': ['ju', 'zyu', 'jyu'], 'じょ': ['jo', 'zyo', 'jyo'], 'じぇ': ['je', 'zye'],
    'ぢゃ': ['dya'], 'ぢゅ': ['dyu'], 'ぢょ': ['dyo'],
    'びゃ': ['bya'], 'びゅ': ['byu'], 'びょ': ['byo'],
    'ぴゃ': ['pya'], 'ぴゅ': ['pyu'], 'ぴょ': ['pyo'],
    'ふぁ': ['fa'], 'ふぃ': ['fi'], 'ふぇ': ['fe'], 'ふぉ': ['fo'],
    'てぃ': ['thi'], 'でぃ': ['dhi'], 'うぃ': ['wi'], 'うぇ': ['we']
  };

  const SMALL = 'ぁぃぅぇぉゃゅょ';
  const VOWELS = 'aiueo';

  function uniq(list) { return Array.from(new Set(list)); }

  function product(a, b) {
    const out = [];
    a.forEach(x => b.forEach(y => out.push(x + y)));
    return out;
  }

  // 1文字（拗音は2文字）単位の候補を作る
  function basicUnit(reading, i) {
    const c = reading[i];
    const pair = reading.slice(i, i + 2);
    if (i + 1 < reading.length && SMALL.includes(reading[i + 1]) && KANA[c]) {
      const alts = (COMBO[pair] || []).concat(product(KANA[c], KANA[reading[i + 1]]));
      return { kana: pair, alts: uniq(alts) };
    }
    if (!KANA[c]) throw new Error('未対応の文字: ' + c);
    return { kana: c, alts: KANA[c].slice() };
  }

  function tokenize(reading) {
    const units = [];
    let i = 0;
    while (i < reading.length) {
      const c = reading[i];
      if (c === 'っ' && i + 1 < reading.length && reading[i + 1] !== 'っ' && reading[i + 1] !== 'ん') {
        // 促音は次の音と合わせて1単位にする（tte / xtute 等）
        const next = basicUnit(reading, i + 1);
        const doubled = [];
        next.alts.forEach(a => {
          if (!VOWELS.includes(a[0]) && a[0] !== 'n') doubled.push(a[0] + a);
          if (a.startsWith('ch')) doubled.push('t' + a);
        });
        const alts = uniq(doubled.concat(product(KANA['っ'], next.alts)));
        units.push({ kana: 'っ' + next.kana, alts });
        i += 1 + next.kana.length;
      } else if (c === 'ん') {
        units.push({ kana: 'ん', alts: null });
        i += 1;
      } else {
        const u = basicUnit(reading, i);
        units.push(u);
        i += u.kana.length;
      }
    }
    // 「ん」は次の音を見て単独 n を許すか決める
    units.forEach((u, k) => {
      if (u.alts) return;
      const next = units[k + 1];
      const alts = ['nn', "n'", 'xn'];
      if (next && next.alts && next.alts.every(a => !/^[aiueoyn]/.test(a))) alts.unshift('n');
      u.alts = alts;
    });
    return units;
  }

  class Matcher {
    constructor(reading) {
      this.reading = reading;
      this.units = tokenize(reading);
      this.idx = 0;
      this.buf = '';
      this.typed = [];
    }

    get done() { return this.idx >= this.units.length; }

    // 正打鍵なら true、ミスなら false
    input(ch) {
      if (this.done) return false;
      const u = this.units[this.idx];
      const nb = this.buf + ch;
      const ext = u.alts.filter(a => a.startsWith(nb));
      if (ext.length) {
        this.buf = nb;
        if (ext.includes(nb) && !ext.some(a => a.length > nb.length)) this.complete();
        return true;
      }
      // 「n」のように確定済みの候補で止まっている場合は次の音へ進めて判定
      const next = this.units[this.idx + 1];
      if (u.alts.includes(this.buf) && next && next.alts.some(a => a.startsWith(ch))) {
        this.complete();
        return this.input(ch);
      }
      return false;
    }

    complete() {
      this.typed.push(this.buf);
      this.idx++;
      this.buf = '';
    }

    // ガイド表示用: 入力済み部分と残り部分
    guide() {
      const typed = this.typed.join('') + this.buf;
      let rest = '';
      if (!this.done) {
        const u = this.units[this.idx];
        const cur = u.alts.find(a => a.startsWith(this.buf)) || u.alts[0];
        rest = cur.slice(this.buf.length);
        for (let k = this.idx + 1; k < this.units.length; k++) rest += this.units[k].alts[0];
      }
      return { typed, rest };
    }

    // 入力済みのかな文字数
    kanaDone() {
      let n = 0;
      for (let k = 0; k < this.idx; k++) n += this.units[k].kana.length;
      return n;
    }
  }

  const api = { tokenize, Matcher };
  root.Romaji = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

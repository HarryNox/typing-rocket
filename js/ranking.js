// オンラインランキング: 結果画面からの登録と、ランキング画面の表示
// 表示はすべて textContent で行う（ニックネームを HTML として扱わない）
(function (root) {
  'use strict';

  const NICKNAME_MAX = 12;
  const STORE_KEY = 'typing-rocket.nickname';
  const TIMEOUT_MS = 8000;
  const OFFLINE = 'ランキングに接続できません';

  // worker/rules.js の normalizeNickname と同じ規則
  function normalizeNickname(s) {
    if (typeof s !== 'string') return null;
    const t = s.normalize('NFC').trim();
    const len = [...t].length;
    if (len < 1 || len > NICKNAME_MAX) return null;
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(t)) return null;
    return t;
  }

  // 打ち上げ成功（クリア）のときだけ登録できる。判定は worker/rules.js と同じく Rocket.judge
  const canRegister = (correct, miss, minutes) => Rocket.judge(correct, miss, minutes).cleared;

  // file:// で開いたときは API が無い
  const online = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);

  // 失敗時は { status } だけ返す。status 0 は接続できなかったとき
  async function api(path, options) {
    if (!online()) return { status: 0 };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(path, { ...options, signal: ctrl.signal, cache: 'no-store' });
      const data = await res.json().catch(() => null);
      return { status: data ? res.status : 0, data };
    } catch (e) {
      return { status: 0 };
    } finally {
      clearTimeout(timer);
    }
  }

  function loadNickname() {
    try { return localStorage.getItem(STORE_KEY) || ''; } catch (e) { return ''; }
  }

  function saveNickname(name) {
    try { localStorage.setItem(STORE_KEY, name); } catch (e) { /* 保存できなくても登録はできる */ }
  }

  function el(tag, props, children) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    if (children) e.append(...children);
    return e;
  }

  // ---------- 結果画面の登録欄 ----------
  let entryGen = 0; // 結果ごとに増やす。送信中に次の結果へ進んだら古い応答は捨てる

  // demo: デバッグ用の演出再生では登録させない
  function mountEntry(box, { minutes, correct, miss, demo }) {
    const gen = ++entryGen;
    box.replaceChildren();
    if (demo) return;
    if (!canRegister(correct, miss, minutes)) {
      box.append(el('p', { className: 'r-entry-note', textContent: '打ち上げに成功すると登録できます' }));
      return;
    }
    if (!online()) {
      box.append(el('p', { className: 'r-entry-note', textContent: OFFLINE }));
      return;
    }
    const input = el('input', {
      id: 'r-name', type: 'text', maxLength: NICKNAME_MAX, value: loadNickname(),
      placeholder: `ニックネーム（${NICKNAME_MAX}文字まで）`, autocomplete: 'nickname', spellcheck: false
    });
    const button = el('button', { type: 'submit', id: 'r-submit', textContent: '登録' });
    const msg = el('p', { className: 'r-entry-msg', id: 'r-entry-msg' });
    const form = el('form', { className: 'r-entry-form', id: 'r-entry-form' }, [
      el('label', { htmlFor: 'r-name', textContent: 'ニックネーム' }),
      el('div', { className: 'r-entry-row' }, [input, button])
    ]);
    box.append(el('h3', { textContent: `今週の${minutes}分ランキングに登録` }), form, msg);

    let sending = false;
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (sending) return;
      const nickname = normalizeNickname(input.value);
      if (nickname === null) {
        msg.textContent = `ニックネームは1〜${NICKNAME_MAX}文字で入力してください。`;
        return;
      }
      sending = true;
      button.disabled = true;
      msg.textContent = '送信中';
      const r = await api('/api/scores', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ minutes, correct, miss, nickname })
      });
      if (gen !== entryGen) return;
      sending = false;
      button.disabled = false;
      if (r.status === 201) {
        saveNickname(nickname);
        // 1回の結果につき1回だけ。登録欄を順位の表示に置き換える
        box.replaceChildren(el('p', { className: 'r-entry-done', id: 'r-entry-done' }, [
          `今週の${minutes}分ランキングで `, el('strong', { textContent: `${r.data.rank}位` }), ' です。'
        ]));
        return;
      }
      msg.textContent = r.status === 429 ? '登録は30秒に1回までです。少し待ってからもう一度押してください。'
        : r.status === 400 && r.data.error === 'invalid_nickname' ? `ニックネームは1〜${NICKNAME_MAX}文字で入力してください。`
          : r.status === 400 ? 'この記録は登録できません。'
            : OFFLINE;
    });
  }

  // ---------- ランキング画面 ----------
  const $ = id => document.getElementById(id);
  const view = { mode: 'week', minutes: 3, histWeek: null, seq: 0 };

  function rateText(correct, miss) {
    return (Math.floor(correct / (correct + miss) * 1000) / 10).toFixed(1) + '%';
  }

  function rows(entries) {
    return entries.map(e => el('tr', {}, [
      el('td', { className: 'rk-rank', textContent: `${e.rank}` }),
      el('td', { className: 'rk-name', textContent: e.nickname }),
      el('td', { className: 'rk-num', textContent: `${e.correct}` }),
      el('td', { className: 'rk-num', textContent: rateText(e.correct, e.miss) })
    ]));
  }

  function head(first, last) {
    const cols = [first, '順位', 'ニックネーム', '文字数', '正タイプ率', last].filter(Boolean);
    return el('thead', {}, [el('tr', {}, cols.map(t => el('th', { textContent: t })))]);
  }

  function selectButtons(container, attr, value) {
    container.querySelectorAll('button').forEach(b => b.classList.toggle('selected', b.dataset[attr] === String(value)));
  }

  async function loadWeek() {
    const seq = ++view.seq;
    selectButtons($('rk-minutes'), 'min', view.minutes);
    $('rk-week-msg').textContent = '読み込み中';
    $('rk-week-table').hidden = true;
    const r = await api(`/api/ranking?minutes=${view.minutes}&week=current`);
    if (seq !== view.seq) return; // 後から押したタブの結果だけ表示する
    if (r.status !== 200) {
      $('rk-week-label').textContent = '';
      $('rk-week-msg').textContent = OFFLINE;
      return;
    }
    $('rk-week-label').textContent = `期間 ${r.data.label}`;
    $('rk-week-msg').textContent = r.data.entries.length ? '' : 'まだ記録はありません。';
    $('rk-week-table').hidden = r.data.entries.length === 0;
    $('rk-week-table').replaceChildren(head(), el('tbody', {}, rows(r.data.entries)));
  }

  // 歴代: 週を問わず全期間の上位。各行の末尾に記録した週を小さく出す
  async function loadAlltime() {
    const seq = ++view.seq;
    selectButtons($('rk-at-minutes'), 'min', view.minutes);
    $('rk-at-msg').textContent = '読み込み中';
    $('rk-at-table').hidden = true;
    const r = await api(`/api/alltime?minutes=${view.minutes}`);
    if (seq !== view.seq) return;
    if (r.status !== 200) {
      $('rk-at-msg').textContent = OFFLINE;
      return;
    }
    const entries = r.data.entries;
    const trs = rows(entries);
    trs.forEach((tr, i) => tr.append(el('td', { className: 'rk-when', textContent: entries[i].weekLabel })));
    $('rk-at-msg').textContent = entries.length ? '' : 'まだ記録はありません。';
    $('rk-at-table').hidden = entries.length === 0;
    $('rk-at-table').replaceChildren(head(null, '記録した週'), el('tbody', {}, trs));
  }

  async function loadHistory(week) {
    const seq = ++view.seq;
    $('rk-hist-msg').textContent = '読み込み中';
    $('rk-hist-table').hidden = true;
    $('rk-prev').disabled = $('rk-next').disabled = true;
    const r = await api('/api/history' + (week ? `?week=${encodeURIComponent(week)}` : ''));
    if (seq !== view.seq) return;
    if (r.status !== 200) {
      $('rk-hist-label').textContent = '';
      $('rk-hist-msg').textContent = OFFLINE;
      return;
    }
    const d = r.data;
    view.histWeek = d.week;
    if (!d.week) {
      $('rk-hist-label').textContent = '';
      $('rk-hist-msg').textContent = '過去の記録はまだありません。';
      return;
    }
    $('rk-hist-label').textContent = d.label;
    $('rk-hist-msg').textContent = '';
    $('rk-prev').disabled = !d.prev;
    $('rk-next').disabled = !d.next;
    $('rk-prev').dataset.week = d.prev || '';
    $('rk-next').dataset.week = d.next || '';
    // 制限時間ごとに行をまとめ、先頭の列に「1分」などを縦に通す
    const boards = Object.keys(d.boards).map(m => {
      const trs = d.boards[m].length ? rows(d.boards[m])
        : [el('tr', {}, [el('td', { className: 'rk-none', colSpan: 4, textContent: '記録なし' })])];
      trs[0].prepend(el('th', { scope: 'rowgroup', rowSpan: trs.length, className: 'rk-min', textContent: `${m}分` }));
      return el('tbody', { className: 'rk-board' }, trs);
    });
    $('rk-hist-table').replaceChildren(head('時間'), ...boards);
    $('rk-hist-table').hidden = false;
  }

  function setMode(mode) {
    view.mode = mode;
    selectButtons($('rk-views'), 'view', mode);
    $('rk-week').hidden = mode !== 'week';
    $('rk-history').hidden = mode !== 'history';
    $('rk-alltime').hidden = mode !== 'alltime';
    if (mode === 'week') loadWeek();
    else if (mode === 'alltime') loadAlltime();
    else loadHistory(view.histWeek);
  }

  // minutes: タイトル画面で選んでいる制限時間を最初に開く
  function open(minutes) {
    view.minutes = minutes;
    view.histWeek = null;
    setMode('week');
  }

  function mountScreen() {
    $('rk-views').addEventListener('click', e => {
      const b = e.target.closest('button[data-view]');
      if (b) setMode(b.dataset.view);
    });
    for (const [id, load] of [['rk-minutes', loadWeek], ['rk-at-minutes', loadAlltime]]) {
      $(id).addEventListener('click', e => {
        const b = e.target.closest('button[data-min]');
        if (!b) return;
        view.minutes = Number(b.dataset.min);
        load();
      });
    }
    for (const id of ['rk-prev', 'rk-next']) {
      $(id).addEventListener('click', () => { if ($(id).dataset.week) loadHistory($(id).dataset.week); });
    }
  }

  const pub = { normalizeNickname, canRegister, mountEntry, mountScreen, open };
  root.Ranking = pub;
  if (typeof module !== 'undefined' && module.exports) module.exports = pub;
})(typeof window !== 'undefined' ? window : globalThis);

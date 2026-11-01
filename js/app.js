// 画面遷移・タイピング処理
(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  // デバッグ用: ?demo=<名前> で結果演出だけを再生する（README参照）
  const DEMOS = {
    nolaunch: { min: 3, correct: 100, miss: 3 },   // 文字数不足
    crash80: { min: 3, correct: 200, miss: 86 },   // 正タイプ率 約70%
    tilt: { min: 3, correct: 200, miss: 27 },      // 正タイプ率 約88%
    clear: { min: 3, correct: 220, miss: 4 }       // 正タイプ率 約98%
  };

  const state = {
    minutes: 3,
    correct: 0,
    miss: 0,
    endAt: 0,
    timer: 0,
    order: [],
    sentenceNo: 0,
    matcher: null,
    phase: 'start',   // splash → start → countdown → play → result（start ⇔ ranking）
    countdownTimer: 0,
    closeTimer: 0
  };

  function show(id) {
    ['start', 'play', 'result', 'ranking'].forEach(s => { $(s).hidden = s !== id; });
    document.body.dataset.screen = id;
    clearTimeout(state.closeTimer);
    $('close-hint').hidden = true;
    if (id === 'start') TitleScene.start($('title-scene'));
    else TitleScene.stop();
    if (id !== 'play') PlayStatus.stop(); // 集計・タイトルへ戻ると必ず止める
  }

  function setPhase(phase) {
    state.phase = phase;
    document.body.dataset.phase = phase;
  }

  function formatRate(correct, total) {
    if (total === 0) return '—';
    return (Math.floor(correct / total * 1000) / 10).toFixed(1) + '%';
  }

  function formatTime(ms) {
    const sec = Math.ceil(Math.max(0, ms) / 1000);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }

  // ---------- 開始画面 ----------
  function selectMinutes(min) {
    state.minutes = min;
    document.querySelectorAll('#time-buttons button').forEach(b => {
      b.classList.toggle('selected', Number(b.dataset.min) === min);
    });
    $('goal-chars').textContent = Rocket.targetChars(min);
  }

  // タイトルで Esc: タブを閉じる。スクリプトで開いたタブでなければブラウザが閉じさせないので、閉じ方を案内する
  function closeTab() {
    window.close();
    clearTimeout(state.closeTimer);
    state.closeTimer = setTimeout(() => {
      if (!window.closed && state.phase === 'start') $('close-hint').hidden = false;
    }, 300);
  }

  $('time-buttons').addEventListener('click', e => {
    const b = e.target.closest('button[data-min]');
    if (b && state.phase === 'start') selectMinutes(Number(b.dataset.min));
  });

  // ---------- ランキング画面 ----------
  function openRanking() {
    if (state.phase !== 'start') return;
    setPhase('ranking');
    show('ranking');
    Ranking.open(state.minutes);
  }

  function closeRanking() {
    if (state.phase !== 'ranking') return;
    setPhase('start');
    show('start');
  }

  $('ranking-btn').addEventListener('click', openRanking);
  $('rk-back').addEventListener('click', closeRanking);

  // ---------- プレイ画面 ----------
  function nextSentence() {
    if (state.sentenceNo % SENTENCES.length === 0) state.order = Order.shuffleRound(SENTENCES, state.order[SENTENCES.length - 1]);
    const s = state.order[state.sentenceNo % SENTENCES.length];
    state.sentenceNo++;
    state.matcher = new Romaji.Matcher(s.reading);
    $('s-text').textContent = s.text;
    renderSentence();
  }

  function renderSentence() {
    const m = state.matcher;
    const k = m.kanaDone();
    const g = m.guide();
    const kana = $('s-kana');
    kana.replaceChildren(span(m.reading.slice(0, k), 'done'), document.createTextNode(m.reading.slice(k)));
    $('s-romaji').replaceChildren(span(g.typed, 'done'), document.createTextNode(g.rest));
    renderKeyboard();
  }

  // ガイドに出ている綴りの次の1文字を光らせる。プレイ中以外は光らせない
  function renderKeyboard() {
    Keyboard.show(state.phase === 'play' && state.matcher ? state.matcher.guide().rest[0] : null);
  }

  function span(text, cls) {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    return el;
  }

  function renderHud() {
    $('hud-time').textContent = formatTime(state.endAt - Date.now());
    $('hud-chars').textContent = state.correct;
    $('hud-rate').textContent = formatRate(state.correct, state.correct + state.miss);
  }

  // 3, 2, 1 と1秒ずつ表示してから開始する。カウント中の打鍵は数えない
  function startCountdown() {
    if (state.phase !== 'start') return;
    state.correct = 0;
    state.miss = 0;
    state.sentenceNo = 0;
    state.endAt = Date.now() + state.minutes * 60 * 1000;
    $('hud-target').textContent = Rocket.targetChars(state.minutes);
    $('ime-warn').hidden = true;
    setPhase('countdown');
    show('play');
    PlayStatus.start($('play-status'));
    if (document.activeElement) document.activeElement.blur(); // 隠れたボタンがキーで押されないように
    nextSentence();
    renderHud();
    let n = 3;
    const step = () => {
      if (n === 0) {
        $('countdown').hidden = true;
        startGame();
        return;
      }
      $('countdown').textContent = n--;
      state.countdownTimer = setTimeout(step, 1000);
    };
    $('countdown').hidden = false;
    step();
  }

  function startGame() {
    setPhase('play');
    state.endAt = Date.now() + state.minutes * 60 * 1000;
    renderHud();
    renderKeyboard();
    state.timer = setInterval(tick, 100);
  }

  // カウント中・プレイ中にタイトルへ戻る。記録は破棄し、結果は出さない
  function quitGame() {
    if (state.phase !== 'countdown' && state.phase !== 'play') return;
    clearTimeout(state.countdownTimer);
    clearInterval(state.timer);
    $('countdown').hidden = true;
    setPhase('start');
    renderKeyboard();
    show('start');
  }

  function tick() {
    renderHud();
    const totalMs = state.minutes * 60 * 1000;
    PlayStatus.update({
      correct: state.correct, miss: state.miss,
      elapsedMs: totalMs - (state.endAt - Date.now()), totalMs, target: Rocket.targetChars(state.minutes)
    });
    if (Date.now() >= state.endAt) finishGame();
  }

  // 時間切れ、またはプレイ中の「集計する」で結果へ。目標文字数は選んだ時間のまま
  function finishGame() {
    if (state.phase !== 'play') return;
    clearInterval(state.timer);
    setPhase('result');
    renderKeyboard();
    showResult(state.correct, state.miss, state.minutes);
  }

  document.addEventListener('keydown', e => {
    if (state.phase === 'splash') {
      // ロゴ表示中のキーはスキップだけに使う（スペースで開始したり、Esc でタブを閉じたりしない）
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
      Splash.skip();
      return;
    }
    if (e.key === ' ' && state.phase !== 'result') {
      e.preventDefault(); // スクロールとボタンの押下を防ぐ。プレイ中のスペースは課題文に含まれないので無視
      if (state.phase === 'start' && !e.repeat) startCountdown();
      return;
    }
    if (e.key === 'Escape') {
      if (state.phase === 'ranking') closeRanking();
      else if (state.phase === 'start') { if (!e.repeat) closeTab(); }
      else quitGame();
      return;
    }
    if (e.key === 'Enter' && !e.isComposing && (state.phase === 'countdown' || state.phase === 'play')) {
      e.preventDefault(); // フォーカスの残ったボタンが押されないように。カウント中は何もしない
      if (!e.repeat) finishGame();
      return;
    }
    if (state.phase !== 'play') return;
    if (e.isComposing || e.key === 'Process') {
      $('ime-warn').hidden = false;
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    e.preventDefault();
    const ok = state.matcher.input(e.key.toLowerCase());
    if (ok) {
      state.correct++;
    } else {
      state.miss++;
      Keyboard.miss(e.key);
      const box = document.querySelector('.sentence');
      box.classList.remove('flash');
      void box.offsetWidth; // アニメーションを再生し直す
      box.classList.add('flash');
    }
    if (state.matcher.done) nextSentence();
    else renderSentence();
    renderHud();
  });

  $('start-btn').addEventListener('click', startCountdown);
  $('quit-btn').addEventListener('click', quitGame);
  $('finish-btn').addEventListener('click', finishGame);

  // ---------- 結果画面 ----------
  let raf = 0;

  function showResult(correct, miss, minutes, demo) {
    const j = Rocket.judge(correct, miss, minutes);
    const plan = Rocket.flightPlan(j);
    const msg = Rocket.messageFor(j);
    show('result');
    document.body.dataset.outcome = j.outcome;
    $('result-panel').hidden = true;
    $('result-panel').className = 'result-panel ' + (j.cleared ? 'clear' : 'fail');
    $('r-title').textContent = msg.title;
    $('r-detail').textContent = msg.detail;
    $('r-chars').textContent = j.correct;
    $('r-target').textContent = j.target;
    $('r-rate').textContent = formatRate(j.correct, j.total);
    $('r-miss').textContent = j.miss;
    $('r-alt').textContent = Rocket.formatAlt(plan.peakAltM);
    Ranking.mountEntry($('r-entry'), { minutes, correct: j.correct, miss: j.miss, demo: !!demo });

    const ctx = $('sky').getContext('2d');
    const t0 = performance.now();
    cancelAnimationFrame(raf);
    const frame = now => {
      const t = (now - t0) / 1000;
      const s = Rocket.draw(ctx, plan, t);
      if (s.done) {
        $('result-panel').hidden = false;
        document.body.dataset.animDone = '1';
      } else {
        raf = requestAnimationFrame(frame);
      }
    };
    document.body.dataset.animDone = '';
    raf = requestAnimationFrame(frame);
  }

  $('retry-btn').addEventListener('click', () => {
    cancelAnimationFrame(raf);
    setPhase('start');
    show('start');
  });

  // ---------- 初期化 ----------
  Keyboard.mount($('kb'));
  Ranking.mountScreen();
  const params = new URLSearchParams(location.search);
  const demo = DEMOS[params.get('demo')];
  if (demo) {
    const num = (key, def) => (params.has(key) ? Number(params.get(key)) : def);
    const min = num('min', demo.min);
    selectMinutes(min);
    $('splash').hidden = true;
    setPhase('result');
    showResult(num('correct', demo.correct), num('miss', demo.miss), min, true);
  } else {
    // タイトルを裏で用意しておき、ロゴが消えたらそのまま操作できるようにする
    setPhase('splash');
    show('start');
    Splash.start($('splash'), () => setPhase('start'));
  }
})();

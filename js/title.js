// 開始画面の飾り: 発射台で待機するドット絵ロケット（結果画面と同じ描画を使う）
(function (root) {
  'use strict';

  const DOT = Rocket.DOT;
  const SKY = '#d6e2e8';

  // 小さな雲。W = 白、S = 影
  const CLOUD_MAPS = [
    ['...WWW....', '.WWWWWWW..', 'WWWWWWWWWW', '.SSSSSSSS.'],
    ['..WW...', 'WWWWWW.', 'SSSSSSS']
  ];
  const CLOUD_COLORS = { W: '#fafaf5', S: '#bfccd3' };

  function paint(ctx, rows, colors, x, y) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const c = colors[row[i]];
        if (!c) continue;
        ctx.fillStyle = c;
        ctx.fillRect(x + i * DOT, y + j * DOT, DOT, DOT);
      }
    });
  }

  // lampOn: タワー上の標識灯。点滅させるのはこれだけ
  function draw(canvas, lampOn) {
    // 表示サイズに合わせて描く（ドットがにじまないよう等倍）
    const W = Math.round(canvas.clientWidth), H = Math.round(canvas.clientHeight);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = SKY;
    ctx.fillRect(0, 0, W, H);

    const snap = v => Math.round(v / DOT) * DOT;
    paint(ctx, CLOUD_MAPS[0], CLOUD_COLORS, snap(W * 0.08), snap(H * 0.14));
    paint(ctx, CLOUD_MAPS[1], CLOUD_COLORS, snap(W * 0.68), snap(H * 0.3));

    const ox = snap(W * 0.55), oy = H - snap(Math.min(40, H * 0.22));
    Rocket.drawGround(ctx, W, H, ox, oy);
    Rocket.drawRocket(ctx, ox, oy, 0, 0, 0);
    if (!lampOn) {
      ctx.fillStyle = '#6e3a2e';
      ctx.fillRect(ox - 14 * DOT, oy - 30 * DOT, 2 * DOT, DOT);
    }
  }

  let timer = 0, current = null, on = true;

  function start(canvas) {
    stop();
    current = canvas;
    on = true;
    draw(canvas, on);
    TitleDrift.start(document.getElementById('title-drift'));
    if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    timer = setInterval(() => { on = !on; draw(canvas, on); }, 900);
  }

  function stop() {
    clearInterval(timer);
    timer = 0;
    TitleDrift.stop();
    current = null;
  }

  root.addEventListener('resize', () => { if (current) draw(current, on); });

  root.TitleScene = { start, stop, isRunning: () => current !== null };
})(window);

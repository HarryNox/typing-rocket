// 出題順: 1周ごとに全文をシャッフルし、周の変わり目で同じ文が続かないようにする
(function (root) {
  'use strict';

  // items をシャッフルした新しい配列を返す。先頭が prev（直前に出した文）なら別の位置と入れ替える
  function shuffleRound(items, prev, random = Math.random) {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    if (a.length > 1 && a[0] === prev) {
      const j = 1 + Math.floor(random() * (a.length - 1));
      [a[0], a[j]] = [a[j], a[0]];
    }
    return a;
  }

  const api = { shuffleRound };
  root.Order = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

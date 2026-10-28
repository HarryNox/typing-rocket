// ランキング API（/api/ 配下）。それ以外のパスは静的アセットを返す
import {
  ALLTIME_N, HISTORY_N, MAX_MINUTES, MIN_MINUTES, RATE_LIMIT_MS, TOP_N,
  isWeekKey, validateScore, weekKey, weekLabel, weekShortLabel
} from './rules.js';

const MAX_BODY_BYTES = 1024;

const ORDER = 'correct DESC, miss ASC, id ASC'; // rules.js の compareScores と同じ並び

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

const fail = (status, error) => json({ error }, status);

const entry = (row, i) => ({ rank: i + 1, nickname: row.nickname, correct: row.correct, miss: row.miss });

// GET /api/ranking?minutes=3&week=current
async function ranking(env, url, now) {
  const minutes = Number(url.searchParams.get('minutes'));
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return fail(400, 'invalid_minutes');
  const current = weekKey(now);
  const w = url.searchParams.get('week') || 'current';
  const week = w === 'current' ? current : w;
  if (!isWeekKey(week) || week > current) return fail(400, 'invalid_week');
  const { results } = await env.DB.prepare(
    `SELECT nickname, correct, miss FROM scores WHERE week = ? AND minutes = ? ORDER BY ${ORDER} LIMIT ?`
  ).bind(week, minutes, TOP_N).all();
  return json({ week, label: weekLabel(week), current: week === current, minutes, entries: results.map(entry) });
}

// GET /api/alltime?minutes=3
// 週を問わず（今週も含む）全期間の上位。各行に記録した週を付ける
async function alltime(env, url, now) {
  const minutes = Number(url.searchParams.get('minutes'));
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return fail(400, 'invalid_minutes');
  const current = weekKey(now);
  const { results } = await env.DB.prepare(
    `SELECT week, nickname, correct, miss FROM scores WHERE minutes = ? ORDER BY ${ORDER} LIMIT ?`
  ).bind(minutes, ALLTIME_N).all();
  return json({
    minutes,
    entries: results.map((r, i) => ({ ...entry(r, i), week: r.week, weekLabel: weekShortLabel(r.week, current) }))
  });
}

// GET /api/history?week=YYYY-MM-DD（省略時は記録のある直近の過去の週）
// 各制限時間の1〜3位と、記録のある前後の週を返す
async function history(env, url, now) {
  const current = weekKey(now);
  let week = url.searchParams.get('week');
  if (week === null || week === '') {
    const row = await env.DB.prepare('SELECT MAX(week) AS w FROM scores WHERE week < ?').bind(current).first();
    week = row && row.w;
    if (!week) return json({ week: null, label: null, prev: null, next: null, boards: {} });
  } else if (!isWeekKey(week) || week >= current) {
    return fail(400, 'invalid_week');
  }
  const [rows, prev, next] = await env.DB.batch([
    env.DB.prepare(
      `SELECT minutes, nickname, correct, miss FROM (
         SELECT minutes, nickname, correct, miss,
                ROW_NUMBER() OVER (PARTITION BY minutes ORDER BY ${ORDER}) AS rn
         FROM scores WHERE week = ?
       ) WHERE rn <= ? ORDER BY minutes, rn`
    ).bind(week, HISTORY_N),
    env.DB.prepare('SELECT MAX(week) AS w FROM scores WHERE week < ?').bind(week),
    env.DB.prepare('SELECT MIN(week) AS w FROM scores WHERE week > ? AND week < ?').bind(week, current)
  ]);
  const boards = {};
  for (let m = MIN_MINUTES; m <= MAX_MINUTES; m++) {
    boards[m] = rows.results.filter(r => r.minutes === m).map(entry);
  }
  return json({ week, label: weekLabel(week), prev: prev.results[0].w, next: next.results[0].w, boards });
}

async function hashIp(ip) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('typing-rocket:' + ip));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// POST /api/scores {minutes, correct, miss, nickname}
async function postScore(env, request, now) {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) return fail(415, 'json_required');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return fail(413, 'too_large');
  let body;
  try { body = JSON.parse(text); } catch { return fail(400, 'invalid_json'); }
  const v = validateScore(body);
  if (!v.ok) return fail(400, v.error);

  // 同じIPからは RATE_LIMIT_MS に1回まで。前回から間が空いているときだけ更新される
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const limit = await env.DB.prepare(
    `INSERT INTO rate_limits (ip_hash, last_at) VALUES (?1, ?2)
     ON CONFLICT (ip_hash) DO UPDATE SET last_at = excluded.last_at WHERE rate_limits.last_at <= ?3`
  ).bind(await hashIp(ip), now, now - RATE_LIMIT_MS).run();
  if (limit.meta.changes === 0) return fail(429, 'rate_limited');

  const { minutes, correct, miss, nickname } = v.value;
  const week = weekKey(now);
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO scores (week, minutes, nickname, correct, miss, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id'
    ).bind(week, minutes, nickname, correct, miss, now),
    env.DB.prepare('DELETE FROM rate_limits WHERE last_at < ?').bind(now - RATE_LIMIT_MS)
  ]);
  const id = inserted.results[0].id;
  // 自分より上に並ぶ記録の数 + 1 が順位
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM scores WHERE week = ?1 AND minutes = ?2
       AND (correct > ?3 OR (correct = ?3 AND miss < ?4) OR (correct = ?3 AND miss = ?4 AND id < ?5))`
  ).bind(week, minutes, correct, miss, id).first();
  return json({ week, label: weekLabel(week), minutes, rank: row.n + 1, nickname }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const now = Date.now();
    const route = `${request.method} ${url.pathname}`;
    try {
      switch (route) {
        case 'GET /api/ranking': return await ranking(env, url, now);
        case 'GET /api/history': return await history(env, url, now);
        case 'GET /api/alltime': return await alltime(env, url, now);
        case 'POST /api/scores': return await postScore(env, request, now);
      }
      const known = ['/api/ranking', '/api/history', '/api/alltime', '/api/scores'].includes(url.pathname);
      return known ? fail(405, 'method_not_allowed') : fail(404, 'not_found');
    } catch (e) {
      console.error(e);
      return fail(500, 'server_error');
    }
  }
};

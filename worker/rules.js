// ランキングの規則（純粋関数）。Worker と単体テストから使う
import Rocket from '../js/rocket.js'; // クリア判定はゲーム側の judge をそのまま使う

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 5;
export const MAX_KEYS_PER_MIN = 600;     // これを超える打鍵数は物理的にありえないとみなす
export const NICKNAME_MAX = 12;
export const TOP_N = 10;                 // 今週のランキングの表示件数
export const HISTORY_N = 3;              // 過去の記録の表示件数
export const ALLTIME_N = 10;             // 歴代ランキングの表示件数
export const RATE_LIMIT_MS = 30 * 1000;  // 同一IPからの登録間隔

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 日本時間の暦日（1970-01-01 からの日数）
function jstDay(ms) { return Math.floor((ms + JST_OFFSET_MS) / DAY_MS); }

function dayToYmd(day) {
  const d = new Date(day * DAY_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

function dayToKey(day) {
  const { y, m, d } = dayToYmd(day);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// 週の区切りは毎週月曜 0:00（日本時間）。週キーはその月曜の日付 'YYYY-MM-DD'
export function weekKey(ms) {
  const day = jstDay(ms);
  const sinceMonday = (day + 3) % 7; // 1970-01-01 は木曜
  return dayToKey(day - sinceMonday);
}

// 'YYYY-MM-DD' が実在する月曜なら日数を返す。それ以外は null
function keyToDay(key) {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const ms = Date.parse(key + 'T00:00:00Z');
  if (Number.isNaN(ms)) return null;
  const day = ms / DAY_MS;
  if (dayToKey(day) !== key || (day + 3) % 7 !== 0) return null;
  return day;
}

export function isWeekKey(key) { return keyToDay(key) !== null; }

export function shiftWeek(key, weeks) { return dayToKey(keyToDay(key) + weeks * 7); }

// 期間の表示: 2026/10/26〜11/1（年をまたぐときは終わりにも年を付ける）
export function weekLabel(key) {
  const day = keyToDay(key);
  const a = dayToYmd(day), b = dayToYmd(day + 6);
  const end = a.y === b.y ? `${b.m}/${b.d}` : `${b.y}/${b.m}/${b.d}`;
  return `${a.y}/${a.m}/${a.d}〜${end}`;
}

// 歴代ランキングの各行に添える週: 10/26週（今週と年が違えば 2025/12/29週）
export function weekShortLabel(key, currentKey) {
  const a = dayToYmd(keyToDay(key));
  const md = `${a.m}/${a.d}週`;
  return a.y === dayToYmd(keyToDay(currentKey)).y ? md : `${a.y}/${md}`;
}

// 前後の空白を除き、1〜12文字・制御文字なしなら整えた文字列を返す。だめなら null
export function normalizeNickname(s) {
  if (typeof s !== 'string') return null;
  const t = s.normalize('NFC').trim();
  const len = [...t].length;
  if (len < 1 || len > NICKNAME_MAX) return null;
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(t)) return null;
  return t;
}

const isCount = v => Number.isSafeInteger(v) && v >= 0;

// 登録内容の検証。{ ok: true, value } か { ok: false, error }
export function validateScore(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' };
  const { minutes, correct, miss } = body;
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return { ok: false, error: 'invalid_minutes' };
  if (!isCount(correct) || !isCount(miss)) return { ok: false, error: 'invalid_count' };
  if (correct + miss > MAX_KEYS_PER_MIN * minutes) return { ok: false, error: 'impossible_count' };
  // 登録できるのは打ち上げ成功（クリア）の記録だけ。0打鍵も文字数不足でここで落ちる
  if (!Rocket.judge(correct, miss, minutes).cleared) return { ok: false, error: 'not_cleared' };
  const nickname = normalizeNickname(body.nickname);
  if (nickname === null) return { ok: false, error: 'invalid_nickname' };
  return { ok: true, value: { minutes, correct, miss, nickname } };
}

// 並び順: 文字数の多い順 → 正タイプ率の高い順 → 先に登録した順（id の小さい順）
export function compareScores(a, b) {
  if (a.correct !== b.correct) return b.correct - a.correct;
  const r = b.correct * (a.correct + a.miss) - a.correct * (b.correct + b.miss);
  if (r !== 0) return r;
  return a.id - b.id;
}

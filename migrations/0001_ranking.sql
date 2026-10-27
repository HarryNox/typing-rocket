-- 週ごとのランキング。データは消さず、週キー（日本時間の月曜の日付）で区別する
CREATE TABLE scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week TEXT NOT NULL,                                   -- 'YYYY-MM-DD'（その週の月曜, JST）
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 5),
  nickname TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK (correct >= 0),        -- 文字数（正打鍵）
  miss INTEGER NOT NULL CHECK (miss >= 0),
  created_at INTEGER NOT NULL                           -- 登録時刻 (ms)
);

-- 並び順: 文字数の多い順 → 正タイプ率の高い順（文字数が同じならミスの少ない順と同じ）→ 登録順
CREATE INDEX scores_board ON scores (week, minutes, correct DESC, miss ASC, id ASC);

-- 連続投稿の制限。IP はハッシュ化して保存する
CREATE TABLE rate_limits (
  ip_hash TEXT PRIMARY KEY,
  last_at INTEGER NOT NULL
);

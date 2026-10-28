-- 歴代ランキング（週を問わず制限時間ごとの上位）用。並び順は scores_board と同じ
CREATE INDEX scores_alltime ON scores (minutes, correct DESC, miss ASC, id ASC);

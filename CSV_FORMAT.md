# スイスドロー CSV データ仕様

このツールは以下 3 種類の CSV を扱います。

- `participants.csv` (参加者マスタ)
- `matches.csv` (対戦結果)
- `standings.csv` (集計結果)

## 1. participants.csv

ヘッダー:

```csv
player_id,player_name,start_round,drop_round,initial_match_points
```

- `player_id`: 参加者ID (例: `P001`)
- `player_name`: 参加者名
- `start_round`: 参加開始ラウンド (通常参加は `1`)
- `drop_round`: 棄権前の最後の参加ラウンド (第1回戦前の棄権は `0`、棄権していない場合は空欄)
- `initial_match_points`: 途中参加時などに最初から持たせる勝ち点

例:

```csv
player_id,player_name,start_round,drop_round,initial_match_points
P001,田中太郎,1,,0
P002,鈴木花子,1,,0
P003,佐藤次郎,2,,3
```

## 2. matches.csv

ヘッダー:

```csv
round,table_no,player1_id,player2_id,result,player1_forfeit,player2_forfeit,is_bye,pairing_warning
```

- `round`: ラウンド番号
- `table_no`: テーブル番号
- `player1_id`: プレイヤー1 ID
- `player2_id`: プレイヤー2 ID (`BYE` の場合は空欄可)
- `result`: `win1` / `win2` / `draw` / `double_loss`
- `player1_forfeit`: プレイヤー1がこの対戦を棄権 (`true/false`)
- `player2_forfeit`: プレイヤー2がこの対戦を棄権 (`true/false`)
- `is_bye`: BYE 戦か (`true/false`)
- `pairing_warning`: `rematch` / `repeat_bye` / 空欄

例:

```csv
round,table_no,player1_id,player2_id,result,player1_forfeit,player2_forfeit,is_bye,pairing_warning
1,1,P001,P002,draw,false,false,false,
1,2,P003,,win1,false,false,true,
2,1,P001,P003,win1,false,false,false,rematch
```

## 3. standings.csv

ヘッダー:

```csv
player_id,player_name,wins,draws,losses,match_points,omw_percent
```

- `wins`: 勝ち数
- `draws`: 引き分け数
- `losses`: 負け数
- `match_points`: 勝ち3点 / 分け1点 / 負け0点
  - `participants.csv` の `initial_match_points` を含んだ合計値
- `omw_percent`: OMW% (小数点2桁のパーセント値)

例:

```csv
player_id,player_name,wins,draws,losses,match_points,omw_percent
P001,田中太郎,1,1,0,4,58.33
P002,鈴木花子,0,1,0,1,66.67
P003,佐藤次郎,1,0,1,3,50.00
```

## OMW% の計算仕様

1. 各参加者の MWP を計算する

`MWP = (3 * 勝 + 1 * 分) / (3 * 試合数)`

2. MWP の下限を 33% (`0.33`) に補正する
3. 各参加者について、対戦相手の補正後 MWP の平均を `OMW%` とする
4. `BYE` は相手に含めない

## このツールでの入出力挙動

- インポート
  - `participants.csv` と `matches.csv` をそれぞれ取り込み可能
  - 1列のみの簡易CSV (`player_name`) も取り込み可能
- エクスポート
  - ボタン1回で `participants.csv`, `matches.csv`, `standings.csv` の3ファイルを出力

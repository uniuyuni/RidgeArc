# Search Lab: 判断不要のバグ修正（PR #69）

2026-12-11。ブランチ claude/project-thread-zsjsql（ベース #68 claude/project-thread-k9ghhy）。元の調査: ~/Prototype/RidgeArc/debug-1211/REPORT.md。

## 結果
- 修正済み: B0, B1, B3, B5, B6, B7, B10, B11, B12, B14, B15, B16, B19, B20、読み込み文言（欠損あり・被写体通知・3D 再利用の上書き）。
- B0: 被写体から10 m以内の視線サンプルを判定から外す（`location-geometry.mjs` TARGET_FOOTPRINT）。根拠: 被写体の地表は最も粗くて10 m格子のDEMから取るので、その範囲は被写体が立つ地面そのもの。上高地の遮蔽の大半は被写体の手前12〜16 mで約16 m高くなる地形（1 m・5 m DEMとも一致）で、本物として残る。
- 件数（一致／未確定／隠れる）: 雨晴既定 1/66/78 → 1/66/78、上高地 4/0/387 → 14/1/376。
- node --test tests/: 205件合格（B0, B16 を追加）。修正前後の Playwright 比較は PR 本文の表。

## 未着手（判断待ち）
- コーディネーターのメモで届いた追加（Q1/B2, Q2, Q4, Q5, Q6, Q8, B4, B9）は、元の指示「Q1〜Q8 は変えない」と食い違い、うにさん本人の確認が取れていないため保留。
- B8, B13, B17, B18, Q7 は対象外。

## 検証用
- ~/Prototype/RidgeArc/searchv1-bugfix-check/（b0.mjs: 件数比較、verify.mjs: 画面での前後比較、before*.log / after*.log）。
- 3D の文言は GPU が要るため画面では未確認。B10・B11 は vector では修正前も再現せず。

# 月（FIELD β0.12.0）

2026-12-27。ブランチ `claude/moon`。設計と決定は [docs/moon-design-2026-12-27.md](../docs/moon-design-2026-12-27.md)。うにさんが第一版として承認。

- 計算 `public/moon.mjs`: Meeus 47章。JPL Horizons と最大 0.004° の差（`tests/fixtures-moon-horizons.json` は抜き取り43点）。
- 描画 `public/moon-display.mjs`: 実寸の円盤、満ち欠けの形、最小直径 6px の設定（localStorage `ridgearc.field.moonMinimum`）。
- 夜の藍色: `clear-sky.mjs` の `nightWeight` / `withNight` と `painterly.mjs` の `night`。太陽高度 −6° まで変化なし、−12° で完全に藍色。夜は面ごとの陰影を消す（沈んだ太陽の向きの陰影になるため）。
- 雪のある山頂が夜空と同じ色になって稜線が消えたので、夜の空を少し明るく、遠い地形を少し暗くした。
- 地図は天球ドームの月と軌跡、月方位線（初期オフ）。時間軸は「月可視」。詳細と時刻の一覧にも月。
- 確認: 高尾山 2026-12-22 の 12:00、16:09、17:01（太陽 −5.8°）は、月を消すと変更前と画像ファイルが完全に同じ。
- 検査: `tests/moon.test.mjs`、`validation/field-browser.mjs` の `moon`。
- 未確認: 実際の GPU、実機のスマートフォン、Safari。
- 次: 段階2（月の日時探索）を別の PR で。撮影地点の探索は太陽のまま。

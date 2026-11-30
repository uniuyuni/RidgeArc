# 天体・日照・放射・気象

[光と地点探索](../../../docs/field-geography-light-location-2026-11-28.md)、[日照](../../../docs/field-light-validation-2026-11-27.md)、[風景照明](../../../docs/field-scene-validation-2026-11-27.md)、[精度計画](../../../docs/accuracy-validation.md)、[第4回](../../../docs/technical-design-council-04.md)・[第5回](../../../docs/technical-design-council-05.md)。正本コードは [light-engine](../../../public/light-engine.mjs)、[scene-light-engine](../../../public/scene-light-engine.mjs)、[clear-sky](../../../public/clear-sky.mjs)。

- 観測者からの円盤可視性、被写体への直射、天空光を個別に計算・評価する。丹沢湖実景では湖面が先に暗化し、遮蔽後も空の光が残った。資料上、正確な撮影位置・視点高・完全遮蔽時刻は未確定、再出現は未観測。公開物から写真・元GMLの再評価はできない。
- 円盤中心だけの照明判定は棄却。合成例の太陽中心高度0°で入射積分は約0.000985、中心角近似は0。固定方向走査の合成一致は任意方向・曲率・欠損入力の保証を与えない。[照明参照](../../../validation/light_reference.py)。
- 気象・雲海・霧・透明度・潮位は独立研究。[気象参照](../../../validation/weather_reference.py) の地球影・光路の合成反例を入口にする。独立した実予報接続・校正・費用と公開条件の確認は保留。寒色プリセットは実測積雪の代用にしない。
- 完成判定は独立天文参照に対する角度・接触時刻、部分遮蔽、短時間の再出現、地形欠損時の判定に加え、固定露出で実写との照明を比較できること。入力時刻と座標が未確定の実景は、定量回帰の正解から外し定性評価に使う。

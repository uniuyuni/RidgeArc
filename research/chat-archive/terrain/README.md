# 地形・メッシュ・地物

[情報保持原則](../../../docs/terrain-information-preservation-2026-11-29.md)、[統合設計](../../../docs/field-mesh-integration-2026-11-29.md)、[Terrain Lab実験の原記録](../../../docs/terrain-lab-01.md)、[表現・圧縮研究](../../../docs/terrain-representation-research.md)。入口は [Terrain Lab](../../../public/terrain-lab/index.html) と [FIELD](../../../public/field/index.html)。同じ描画条件で比較する [実DEM検証](../../../validation/terrain-lab-live-parity.mjs)。

- 採用した原則は、取得済み標高を活用し、元格子・取得解像度・補間方式を保持すること。穴を粗DEMで補う際は有効三角形を使い、補完・未取得・実測の区別を保持する。手動LODと形状保護を分離。表示用水域材質、推定建物・橋を解析に混ぜない。
- 実機で近景壁の消失を確認した経緯、正標高の川が陸色に見える問題、OverpassタイムアウトとGSI鉄道中心線への切り替え、全周取得後の粗面と水たまり様領域の報告は既存HANDOFFとTerrain Lab記録を参照。固定視点と旧方式も比較基準として有用。屋根高・橋桁形状の推定と実景精度は未確立。
- [基準CI](https://github.com/uniuyuni/RidgeArc/actions/runs/46402867478) の比較ZIPを [台帳](../ASSET_MANIFEST.md) の場所に保全。旧版と現Labは624,780画素で差分0、FIELDと同条件Labの不透明地形130,744画素で差分0。後者では324,592画素が比較対象外。観測点36.81668,137.03949、被写体36.81457,137.04533。全周・形状保護なしの標準比較で、残存近景欠損31,629とフォールバック継ぎ目1を記録。
- 完成判定は実DEMの欠損を保ったまま海・内陸水域と近景接続を確認し、形状と遮蔽の回帰を比較すること。元標高の参照と補間の由来、誤差、通信量・時間、端末FPSとメモリを同条件で記録する。保存符号候補のUInt16局所量子化・LERC比較や圧縮実験原本回収は独立課題。

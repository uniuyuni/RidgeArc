# 再現・検証と原本移行

実装基準 `3f2e285ef659baad422077ec2947a4c4e7097b42` を独立した作業コピーでチェックアウトする。[FIELD CI定義](../../../.github/workflows/field-tests.yml) はNode 22。今回のローカルNode 24.22.3で `node --test tests/*.test.mjs` は183件すべて合格。基準CIは node-tests、browser、live-dem、coast-reference、lab-live-parity が成功。Cloudflare buildとpreviewも成功。モバイル、性能、地点自由移動の手動確認、実写比較は別途必要。

- CIと同じ環境では `npm install --no-save --no-package-lock playwright@1.56.1 leaflet@1.9.4 pngjs@7.0.0` を作業コピーで実行する。Chromiumがなければ `npx playwright install chromium`。ワークフロー記載の `node validation/field-browser.mjs`、`node validation/terrain-lab-browser.mjs`、`node validation/field-browser.mjs --live`、`node validation/coast-reference.mjs`、`node validation/terrain-lab-live-parity.mjs` を目的ごとに実行する。実タイル検証は外部配信に依存。
- 手動比較は `python3 -m http.server 8000 --directory public` で起動し、`/field/?renderer=mesh&searchLab=1` または `/terrain-lab/` を開く。比較日時・座標・高さ・向き・画角・ビューポート・キャッシュ・地形取得状況を記録する。
- 合成実験の実行環境は各 `validation/*_reference.py` のimportと元資料から復元し、Pythonと依存版を実行記録へ。入力を取り直して結果が一致しても、原本の復元とは扱わない。

## ローカル原本の移行

`research:RidgeArc/` の指定実体は `~/ResearchData/RidgeArc`。今回のCodexからアクセスと読み戻しを確認した。旧Chat実行環境からのアクセスは未確認。認証情報・非公開画像はGitの作業コピーへ置かない。

1. 一時領域に原本を取得し、由来、実験ID、バイト数、`shasum -a 256` を記録。ZIPは `unzip -t` を行う。
2. `rclone copyto --immutable "$source" "$destination"` でコピーする。保存先は `research:RidgeArc/chat-archive/<theme>/` 以下の `archives/`、`datasets/{raw,originals,synthetic,ground-truth}/`、または `experiments/<id>/`。非公開の実験コードや結果は実験単位で `src/`、`results/`、`masks/`、`metrics.json`、`config.json`、`README.md` に置く。既存名と内容が衝突した場合は別の実験IDを使う。
3. `rclone cat "$destination" | shasum -a 256` と `rclone lsjson --stat "$destination"` で照合し台帳を更新。原本に対する移動・削除・上書きを行わない。再実行結果は新しい実験IDに保存し、失敗ログも保全する。

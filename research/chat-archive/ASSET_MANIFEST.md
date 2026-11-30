# 資産台帳

点検日 2026-11-30。原本として読めたファイルだけにサイズとSHA-256を付与。Git管理済みのコード・資料はテーマ別の正本リンクから取得する。

| 原本 | 保存先（research:RidgeArc/ 以下） | サイズ | SHA-256 | 由来・条件 |
|---|---|---:|---|---|
| SunRidge_要件定義書_v0.1.docx | chat-archive/product/archives/SunRidge_要件定義書_v0.1.docx | 40266 | `339f45bbf172746d6e98c00f1940935657a71f198771960766781fc2e7f0c50b` | ローカルDownloads。2026-11-21構想保存版。初期要件の履歴 |
| lab-live-parity.zip | chat-archive/terrain/experiments/ci-46402867478/results/lab-live-parity.zip | 491108 | `d411c6b9406c5b1a649a4108e4c6552205b53f264e76a0be6b1110e90126d7d9` | Actions run 46402867478、artifact 15370832417。PNG・差分・JSON・条件はZIP内と[地形ノート](terrain/README.md) |

上記2件の保管先を読み戻し、SHA-256一致を確認した。CI ZIPは展開検査済み。Git正本には合成実験の生成・比較コード、テスト、GSI山名カタログがある。取得した実DEMタイルのバイト列はCI ZIPに含まれない。

## 未回収・未検証

| 範囲 | 状態と次の照合先 |
|---|---|
| 参照チャットの過去本文と添付 | 会話「続行する探索」の取得結果は4ターン、添付一覧0、次ページなし。Search Labのユーザー判断を記録。別途、一覧から「RidgeArc設計継続」（添付0）と「丹沢湖ルート調査」（添付1）を確認。履歴一覧は通常・アーカイブ済みの両方を確認。旧実行環境へのアクセスは未確認 |
| ChatGPT Library | ブラウザではログインが必要だった。ユーザー提供のZIPは下記に回収。Library全体の網羅性は未確認 |
| 丹沢湖実写・RAW・元GML | HANDOFFで非公開と明記。ルート調査の添付は下記に回収。実地検証で使った元写真・RAW・GMLは未特定。所有者の撮影保管先・元の標高入手先で確認し、公開せずローカル移行 |
| 圧縮の独立再現コード、元データ、CSV/JSON・ログ | HANDOFFが独立コードの欠落を明記。過去の作業環境・資料の添付を確認。観測値の出典と計算設定が判明するまで追試値で代用しない |
| Search Lab手動試用の画像、計測、UIの未コミット試作、失敗時マスク、合成データや正解の過去出力 | Gitの検証コードと記録は参照済み。今回のローカル保管庫開始時は空、PrototypeとDownloadsのプロジェクト名候補を確認。別作業コピーや旧チャット由来の正確な原本名・サイズ・ハッシュは未確定 |
| その他の過去CI出力・外部DEM | リポジトリの成果物一覧で取得可能だった12件のZIPは回収済み。期限切れ・既に削除された出力や未アップロードのログは未回収。実DEM取得先は実験コードに記録、取得日時とタイル版固定には別途スナップショットが必要 |

再発見時は取得元、原本名、サイズ、SHA-256、関連実験、公開範囲を追記する。失敗例にも同じ記録を付ける。

## 追加回収

「丹沢湖ルート調査」のユーザー添付 `1000006545.jpg`（289166バイト、SHA-256 `f95c0b4da1713b5208695b410f6466713b1777a13043106a29fd8e7e1f5e8979`）を `research:RidgeArc/chat-archive/terrain/datasets/originals/tanzawa-route/1000006545.jpg` へコピーし、読み戻し照合済み。チャットが提供したJPEGで、撮影原本または丹沢湖の実地検証画像との同一性は未確認。

過去の Actions 比較成果物11件。全件のZIP展開検査とコピー後のSHA-256照合済み。各runの実行条件・差分画像・JSONはZIP内を参照。

| 成果物名（ID） | Actions run | 実装コミット | バイト数 | SHA-256 | 保管先 |
|---|---|---|---:|---|---|
| lab-live-parity (15314418891) | 46272613170 | `e95194c71a900d7b13675a97402b155e533f50ff` | 161429 | `5d16202d0cf5186a039f9280796ca679d084e199384a1ff51cbc5435e190e646` | `research:RidgeArc/chat-archive/ci/experiments/run-46272613170/results/15314418891-lab-live-parity.zip` |
| lab-live-parity (15315031648) | 46272939868 | `c2ae3452ef396c5e3831643963d6f6cd9d9ad6a6` | 491085 | `bf88c170ab70ac8d02e79bd3e71e8a2b3e5e66ecd2195271105e60482ad62121` | `research:RidgeArc/chat-archive/ci/experiments/run-46272939868/results/15315031648-lab-live-parity.zip` |
| lab-live-parity (15331573304) | 46315129031 | `b37a6356b1b0221ad61c6d1ffe2a40d66c5d0433` | 491091 | `f2855ddb2c8ef06bd54b96007dc46b7eb0d6daf4d45856b5a6107505d781cfc5` | `research:RidgeArc/chat-archive/ci/experiments/run-46315129031/results/15331573304-lab-live-parity.zip` |
| lab-live-parity (15334565178) | 46320915955 | `160b499a2290311e611e4e816b27ed9fa1ad94ce` | 491088 | `663484a5d09e36d14f4a93ad5c89502b6b72f390981bdbcc8627d62f699cff70` | `research:RidgeArc/chat-archive/ci/experiments/run-46320915955/results/15334565178-lab-live-parity.zip` |
| lab-live-parity (15335443088) | 46324951720 | `aa6c583375b5481f01440609fec87b501843b998` | 491095 | `e8e9d8a6003f682193adfda10d8518e9b93c279fca163cb33d2907d5aa8ec9ea` | `research:RidgeArc/chat-archive/ci/experiments/run-46324951720/results/15335443088-lab-live-parity.zip` |
| lab-live-parity (15336293639) | 46327818727 | `e0977785a7b439891c48abbf94aa0f369c16e376` | 491085 | `35975fa6a24bef9c293aa5061236a082416adeac69e11adb4ed64ff4aa69b827` | `research:RidgeArc/chat-archive/ci/experiments/run-46327818727/results/15336293639-lab-live-parity.zip` |
| lab-live-parity (15337208018) | 46330063324 | `1623cf675c6fb74ee4cbfc8f3f504ab3a3e3756c` | 491098 | `8df3b3c28481593384a92a232e4704f5068b316b105c9547c24a6a116b00f573` | `research:RidgeArc/chat-archive/ci/experiments/run-46330063324/results/15337208018-lab-live-parity.zip` |
| lab-live-parity (15340091272) | 46335552832 | `c654055f0255fa5cd5624a2488f40f26f2dd2134` | 491110 | `f6e7963fc76446b2793154944a79e1e09cffa52d7a08efd561b82841e9dfbb3c` | `research:RidgeArc/chat-archive/ci/experiments/run-46335552832/results/15340091272-lab-live-parity.zip` |
| lab-live-parity (15343541069) | 46343360888 | `0fc7268af824dff3a5bfd502a50c142ccac372f6` | 491135 | `cad1c0c565f09cd744453637364e81bfc3b895a068b9a09c8e425dde867feafc` | `research:RidgeArc/chat-archive/ci/experiments/run-46343360888/results/15343541069-lab-live-parity.zip` |
| lab-live-parity (15363735288) | 46390015885 | `cc5d1d2fa32d38e0db756f4f9ba07fb0ad7e8420` | 491111 | `1e81d60c8ce8166b0af6243046cc7cf6bd40c0af8dc0d94dd9a4046eea73d80d` | `research:RidgeArc/chat-archive/ci/experiments/run-46390015885/results/15363735288-lab-live-parity.zip` |
| lab-live-parity (15364346248) | 46391504363 | `0c1765528c4c5d65055e131603dadf65ed4848a4` | 491126 | `7524ea08d2e0fdfb521599ee83661c5dbb40f48df09baa0f69e384932d23c0e0` | `research:RidgeArc/chat-archive/ci/experiments/run-46391504363/results/15364346248-lab-live-parity.zip` |

## ユーザー提供の Library ZIP

画像54点（PNG 51点、JPEG 3点）。ZIP全エントリーのCRCを検査済み。画面の目視確認でRidgeArcの地形描画・異常の記録候補、天球ビューと地図UIの構想図、生成・アイコン案、実写の候補を確認。JPEGは `_DSF8860.JPG`、`_DSF8858.JPG`、`_DSF8746.JPG`。撮影元・実験条件・実地検証との同一性は未確認。ソースコード、RAW、GML、計測表は収録されていない。生成案は実景の正解に用いない。画像バイト列は元ZIPに保持し、索引には各エントリー名・サイズ・SHA-256と目視分類を収録。

- `research:RidgeArc/chat-archive/library/archives/名称未設定フォルダ.zip`（47318045バイト、SHA-256 `9e03437ad7976ad68c7d5b44784b9466692ce11c51b68493a6a2df19493a19bf`）
- `research:RidgeArc/chat-archive/library/archives/inventory.tsv`（9773バイト、SHA-256 `903527562c0fb55d3b27c2fab34f6b5142c572fc6a396c3dd6cc0a0b22f54ed2`）

# 限界サラリーマン はっぴーらいふ

新婚のサラリーマンが、朝の目覚ましから深夜のゴミ出しまでを乗り切るリズムゲームです（Vite + TypeScript）。各ステージでは曲が流れ、譜面の音符が拍どおりに次々とやってきます。

[GitHub Pagesで遊ぶ](https://k-yumoto-ist.github.io/genkai-happy-life/)

## 開発

Node.js 24 を使用します。

- 依存関係のインストールは `npm ci`
- 開発サーバーの起動は `npm run dev`
- 型チェックは `npm run typecheck`
- 本番用ビルドは `npm run build`、ビルド結果の確認は `npm run preview`

## 操作
- タップ / クリック / Space: ACTION（音符に合わせて叩く。長押し、お辞儀、連打の音符もある）
- ACTION ボタンの色は緑が押す、赤が待つ。操作のタイミングで縁が光る。
- 裏拍が初めて出るときは見本を 1 小節聴き、次の小節で同じリズムを叩く。見本は判定されない。
- 曲に重なる短い打音が操作の目印。長押しやお辞儀には終わりの音があり、間の空いた裏拍には小さな前振りが入る。
- 標準では下の帯に音符が流れるレーンが出る（左の線に重なったら叩く）。ハード以上は文言と拍の点だけ
- Esc または Ⅱ ボタン: 一時停止
- タイトル画面で主人公の名前（16文字まで）と難易度を選べる
## URL パラメータ
- `?seed=N`: 乱数（特別弁当、トイレの扉の位置）を固定する
- `?debug=1`: FPS と場面を表示する
- `?offset=ms`: ステージ中の音と画面のタイミングを微調整（-200〜200 ms）。音が画面より遅く聞こえる場合は `?offset=30`、先に聞こえる場合は `?offset=-30` から試せます。
## ファイル構成
- `src/main.ts`: 進行、入力、判定の帯、場面の描画
- `src/data.ts`: ステージ、珍事件、エンディング、難易度の定義
- `src/rhythm/conductor.ts`: 拍の時計（ステップと ms の変換）
- `src/rhythm/charts.ts`: ステージの譜面、プレイ時間の上限
- `src/rhythm/engine.ts`: 音符ごとの判定（標準 ±110ms、ぴったり ±40ms）
- `src/audio.ts`: AudioContext、ミュート、効果音、BGM の切り替え
- `src/audio/band.ts` / `src/audio/songs.ts`: WebAudio で合成するバンドの音源と曲
- `src/draw.ts`: 図形、人物、小物の描画部品（論理座標 640×400）
- `src/qa.ts`: 動作確認用のフック

## GitHub Pages

初回はリポジトリの Settings → Pages → Build and deployment で、Source に GitHub Actions を選びます。`main` への変更または Actions タブの「Deploy to GitHub Pages」の手動実行で、ビルドしたゲームを公開します。

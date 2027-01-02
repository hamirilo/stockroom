# Stockroom

集めたものを何でもストックしておける、ローカルの保管庫アプリ（Tauri 2 / Mac・Windows）。
種類の違うものを 1 つのライブラリにしまい、フォルダ・タグ・評価・検索で同じように整理して、必要なときに取り出す。

扱うのは画像と動画。見た目で探して選ぶことに絞っている（ファイル・テキスト・ブックマークは外した。[docs/FILE_APP.md](docs/FILE_APP.md)）。旧名は Image Library。
フォントは別のアプリ（Typecase、[docs/FONT_APP.md](docs/FONT_APP.md)）で扱う。

## 主な機能

- **取り込み**：ドラッグ&ドロップ・貼り付け・ブラウザ拡張（Chrome / Edge）・受け取りフォルダから。同じファイルは重複として除く
- **一覧**：標準・Pinterest 風・グリッド・リスト。サイドバーの［画像｜動画］で絞り込む
- **整理**：入れ子フォルダ・タグ・★評価・お気に入り・ピン留め・メモ・色分け、スマートフォルダ、親子の紐づけ（動画にサムネイル案を付けるなど。設定で有効にする）
- **検索・絞り込み**：名前・メモ・タグで検索（除外・OR・語句）、形式・縦横・大きさ（px）・追加日・容量で絞り込み
- **重複の整理**：見た目が似ている画像をまとめて、残す 1 枚を選ぶ
- **シェルフ**：書き出し前のファイルや見比べたい画像を一時的に置いておく。画像は並べて比較できる
- **Claude から整理**（MCP）：タグ付け・フォルダ分けなどを Claude に頼める（削除はできず、元に戻せる）
- **フォルダの共有**：同じ Wi-Fi・社内 LAN の人や自分のスマホに、フォルダを見るだけで共有する（URL・QR コード）

詳しい使い方・キー操作・ライブラリの構造とバックアップは [docs/FEATURES.md](docs/FEATURES.md)。

## インストール

[Releases](https://github.com/hamirilo/stockroom/releases) から入手する。

- **macOS（Apple Silicon 専用）**：`.dmg` を開いて「アプリケーション」へコピー → 起動して、インターネットからダウンロードしたことの確認が出たら「開く」。
  「開発元を検証できない」と出る版（Apple の署名と公証を付ける前のもの）は、「完了」→ **システム設定 › プライバシーとセキュリティ** の「このまま開く」。
  ターミナルで `xattr -dr com.apple.quarantine "/Applications/Stockroom.app"` を実行しても良い
- **Windows**：コード署名をしていないので、初回インストール時だけ警告が出る。`-setup.exe` を実行 → SmartScreen が出たら「詳細情報」→「実行」

2 回目以降はアプリ内で更新する（起動時に確認。手動では設定（⌘,）→「一般」の「アップデート」→「アップデートを確認」）。何が変わったかは [Releases](https://github.com/hamirilo/stockroom/releases) の各版のページにある（更新のダイアログと設定の「更新内容」からも開ける）。

### Image Library から更新した場合

アプリ内アップデートでそのまま移れる。設定は初回の起動時に引き継がれ、Windows では古い Image Library はインストーラが取り除く。次の 3 つだけは手作業が要る。

- **macOS**：アプリが `Image Library.app` の名前のまま置き換わるので、Finder で `Stockroom.app` に名前を変える（または `.dmg` から入れ直す）
- **ブラウザ拡張**：設定（⌘,）→「連携」→「拡張機能のフォルダを用意して表示」で出るフォルダを Chrome で読み込み直し、古い拡張機能は削除する
- **Claude Desktop**：設定（⌘,）→「連携」の「Claude と連携」に出る設定を貼り直し、古い `image-library` の項目を消す（Claude Code はそのまま使える）

## 開発

前提：Node.js 22+、Rust（stable）、[Tauri の前提環境](https://tauri.app/start/prerequisites/)

```bash
bun install
bun run tauri dev      # アプリを起動
bun run test           # Rust のユニットテスト + 型チェック
```

ブラウザ用のモック・構成・リリースの手順は [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## ドキュメント

| | |
|---|---|
| [FEATURES.md](docs/FEATURES.md) | 機能と使い方、キー操作、ライブラリの構造、バックアップ |
| [DEVELOPMENT.md](docs/DEVELOPMENT.md) | 開発環境、ソースの構成、リリース |
| [LIMITS.md](docs/LIMITS.md) | 機能を絞ったビルド（扱う種類・拡張と Claude・アプリ内アップデートを環境変数で外す） |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | 共通基盤と種類ごとのコードの境界 |
| [MCP.md](docs/MCP.md) | Claude との連携 |
| [FROM_APPS.md](docs/FROM_APPS.md) | ほかのアプリ（Feedability）から受け取る（やめた。経緯） |
| [SETTINGS.md](docs/SETTINGS.md) | 設定画面とライブラリごとの設定 |
| [VIEW_PREFS.md](docs/VIEW_PREFS.md) | 表示（フォルダ・タグ・「すべて」など）ごとに覚える並び順・グループ・レイアウトと、既定の見せ方 |
| [MENUS.md](docs/MENUS.md) | メニューの構成 |
| [UI.md](docs/UI.md) | 画面の原則（表示を切り替えても操作の位置を不必要に変えない） |
| [NOTIFICATIONS.md](docs/NOTIFICATIONS.md) | 知らせ方（その場・HUD・トースト・OS の通知・ダイアログの使い分け、トーストの秒数） |
| [NAVIGATION.md](docs/NAVIGATION.md) | サイドバーとツールバーの役割（場所・絞り込み・表示） |
| [KINDS.md](docs/KINDS.md) | 種類で絞る：サイドバーの範囲（場所と組み合わせて使う） |
| [FONT_APP.md](docs/FONT_APP.md) | フォントを別のアプリ（Typecase）にした経緯と、残したデータの扱い |
| [FILE_APP.md](docs/FILE_APP.md) | 画像と動画に絞った経緯（ファイル・テキスト・ブックマークを外した）と、ファイル管理のアプリの検討 |
| [GROUP_TOC.md](docs/GROUP_TOC.md) | グループ分けの目次（いま見ている区切りの表示と、区切りへのジャンプ） |
| [SHELF.md](docs/SHELF.md) | シェルフの定義（集めたものを順番どおりに使う）と、選択バーとの分け方 |
| [COMPARE.md](docs/COMPARE.md) | 画像の比較（シェルフの画像を並べ、一緒に拡大して見比べる） |
| [VIDEO.md](docs/VIDEO.md) | 動画（MP4・MOV・WebM）：取り込み・サムネイル・再生 |
| [LINKS.md](docs/LINKS.md) | 親子の紐づけ：動画にサムネイル案を付ける、ライブラリごとに有効・無効 |
| [OPEN_EXTERNAL.md](docs/OPEN_EXTERNAL.md) | 外部アプリで開く：見るときは原本を読み取り専用で、編集するときはコピーを書き出して渡す |
| [EXIF.md](docs/EXIF.md) | 撮影日・カメラ情報（EXIF）と元ファイルの作成日・更新日、撮影日での並べ替え |
| [EXPORT.md](docs/EXPORT.md) | ライブラリ全体の書き出し（すべてのファイルをフォルダ構成どおりに） |
| [CONVERT.md](docs/CONVERT.md) | 書き出すときの変換（形式・大きさ・ファイル名）。設計 |
| [RENAME.md](docs/RENAME.md) | 名前の一括変更。設計 |
| [WATCH.md](docs/WATCH.md) | 受け取りフォルダ：決めたフォルダを見張って取り込む |
| [ROADMAP.md](docs/ROADMAP.md) | 今後の予定 |

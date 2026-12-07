# Tauri Apps モノレポ エージェント規約

グローバル規約が適用される。本書は単一の Cargo ワークスペースおよび単一のルート npm マニフェスト（exFAT 互換のためシンボリックリンクを使わない `package.json` / `package-lock.json`）で管理する 4 つの Tauri デスクトップアプリの索引である。

リリース状況: プレリリース（各アプリの v1.0.0 公開準備中・未配布）。

## アプリケーション一覧

- `polaris/` — Windows 向け VRChat ログ常駐バックアップ（`polaris` パッケージ、ヘッドレス）。`polaris/AGENTS.md` を参照。
- `stellarecord/` — VRChat ログの圧縮保管・SQLite 解析・ビューア・ランチャー（`stella_record_ui` パッケージ、React 19 + Vite 8 + `rusqlite 0.38`）。`stellarecord/AGENTS.md` を参照。
- `mira/` — VRChat 活動ジャーナル・カレンダー（`mira` パッケージ／内部ライブラリ `mira_lib`、React 19 + Vite 8 + `rusqlite 0.38`）。`mira/AGENTS.md` を参照。
- `stargazer/` — VRChat イベントの抽選・キャストマッチングアプリ（`stargazer` パッケージ／内部ライブラリ `stargazer_lib`、React 19 + Vite 8 + `rusqlite 0.38`）。`stargazer/AGENTS.md` を参照。

## 共通設定の一次情報

- Rust ツールチェーン・書式・ワークスペース・ライセンス抽出: `rust-toolchain.toml`（`1.100.1`）、`rustfmt.toml`、`Cargo.toml`、`Cargo.lock`、`about.toml`（全 4 パッケージ共通で `cargo fmt --all --check` と `unwrap_used` / `expect_used` / `panic` / `todo` 禁止を適用）。
- Node.js・フロントエンド静的検査・整形・TypeScript・Vite 共通設定: `.node-version`（Node.js 24）、`package.json`、`package-lock.json`、`biome.jsonc`、`tsconfig.base.json`、`tsconfig.node.base.json`、`vite.base.ts`。
- 改行コード・エディタ既定値: `.gitattributes`（既定 LF、`stellarecord/src-tauri/tests/fixtures/cross_app_producer.txt -text` で CRLF の SHA-256 バイト列を保持）、`.editorconfig`。
- 共通ドキュメント: `README.md`（全 4 アプリの公開紹介、技術構成、ビルド・検証コマンド）。
- CI ワークフロー: `.github/workflows/ci.yml`。

## 制約

- 各アプリのプロダクションコードやドキュメントを変更する前に、対象アプリの `<app>/AGENTS.md` を必ず読む。
- 各アプリの内部メモや進行中タスク・過去記録は `<app>/.AgentWorkSpace/`（`task/`・`old/`）、ユーザー向けレビュー資料は `<app>/.AgentWorkSpace/review/` に置く（`.claude/` は作成しない）。公開する `<app>/docs/spec.md` は 1 ファイルの基本設計レベルに保ち、実装の一次情報はプロダクションソースコードとする。
- Biome はリポジトリルートから `npm run check`（自動修正は `npm run check:write`、単一アプリ対象は `npx biome check <app>`）で実行し、`biome.jsonc` の `overrides` 解決が外れるサブディレクトリやリポジトリ外からは実行しない。
- 個人ユーザー名、端末固有の絶対パス、認証情報、トークンを Git 管理下のファイルへ記載しない。

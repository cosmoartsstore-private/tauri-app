# Stargazer エージェント規約

グローバル規約およびルート `AGENTS.md` が適用される。本書には Stargazer 固有の参照先と制約のみを記載する。

リリース状況: プレリリース（v1.0.0 公開準備中・未配布）。

## 次に読む資料

- 全 4 アプリの製品概要: `../README.md`
- 基本設計（構成、業務フロー、機能方針、3 DB 分離・バックアップ方針、導入と削除、制約）: `docs/spec.md`

`.AgentWorkSpace/` 配下は Git 管理外のローカル作業資料であり公開仕様ではないため、作業に必要な範囲のみ参照する。

## 制約

- プロダクションコードは React 19 / TypeScript フロントエンド（`src/assets/` の静的素材を含む）を `src/` に、Tauri / Rust バックエンド（`stargazer` / `stargazer_lib`）を `src-tauri/` に置く。
- 現行スキーマ定義の一次情報は `src-tauri/src/db/connection.rs` であり、フロントエンド側リポジトリへ DDL を重複定義しない。
- SQLite の読書きはすべて型付き Rust Tauri コマンド（`rusqlite`）経由で実行し、複数文の更新は Rust コマンド内トランザクションで処理して、イベント共有データと取込セッション固有データを分離する。基本設計の詳細は `docs/spec.md` を参照する。
- ヘルプ画面に掲載している画面を変更した場合は、`src/assets/guide-screenshots/` の画像を更新し、リリース前に注釈位置を確認する。
- JavaScript 依存関係の導入はモノレポルートから `npm ci --ignore-scripts` のみで行う。
- フロントエンドの lint / format はルート `biome.jsonc`（TS / TSX の自動整形は無効）、Rust ツールチェーンは `rust-toolchain.toml`（`1.100.1`）で管理する。全体検証はルートで `npm run verify` を実行し、Stargazer 単体はルートから `npx biome check stargazer`、`npm --prefix stargazer run test` / `build`、および `cargo fmt` / `clippy` / `test -p stargazer` を実行する。
- `npm --prefix stargazer run tauri build` は配布物生成が作業範囲に含まれる場合のみ実行する（`npm --prefix stargazer run build` はフロントエンドバンドルのみをコンパイルする）。
- 公開情報は `../README.md` と基本設計レベルの `docs/spec.md` に置き、内部資料（手動テストデータ、設計メモ、残課題）は `.AgentWorkSpace/`（進行中は `task/`、完了済みは `old/`、レビュー用は `review/`）に置く。リポジトリルートへ検証成果物を追加しない。

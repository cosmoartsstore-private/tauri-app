# Polaris エージェント規約

グローバル規約およびルート `AGENTS.md` が適用される。本書には Polaris 固有の参照先と制約のみを記載する。

リリース状況: プレリリース（v1.0.0 公開準備中・未配布）。

## 次に読む資料

- 全 4 アプリの製品概要: `../README.md`
- 基本設計（役割、監視・バックアップ方針、保存領域、導入と削除、制約）: `docs/spec.md`

## 制約

- プロダクション挙動の一次情報は `src-tauri/src/main.rs`（定数は `src-tauri/src/constants.rs`、補助処理は `src-tauri/src/utils.rs`、型付き日本語メッセージは `src-tauri/src/messages.rs`）である。Polaris はフロントエンド、WebView、IPC ハンドラ、SQLite DB を持たない。
- Rust ツールチェーンは `1.100.1`（`x86_64-pc-windows-msvc`）固定とし、リリースビルドではワークスペース `[profile.release]`（`lto = true`、`codegen-units = 1`、`strip = true`、`debug = false`）および `src-tauri/build.rs` の MSVC `/DEBUG:NONE` を使用する。
- Tauri の設定および依存関係（`tauri 2.13`、`tauri-build 2.8`、`@tauri-apps/cli 2.13`）はビルドと NSIS パッケージ生成のための構成であり、実行時の常駐ランタイムサービスとして記載しない。
- 導入前・削除前のインストーラーフックは実行中プロセスを終了させる（`taskkill /F /IM "polaris.exe"`）。通常アンインストール時は `Data/archive` を保持する。
- 内部メモや進行中タスク・過去記録は `.AgentWorkSpace/`（`task/`・`old/`）に置き、公開情報は `../README.md` と基本設計レベルの `docs/spec.md` に記載する。

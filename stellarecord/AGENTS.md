# StellaRecord エージェント規約

グローバル規約およびルート `AGENTS.md` が適用される。本書には StellaRecord 固有の参照先と制約のみを記載する。

リリース状況: プレリリース（v1.0.0 公開準備中・未配布）。

## 次に読む資料

- 全 4 アプリの製品概要: `../README.md`
- 基本設計（構成、設計方針、機能概要、データ構成・アプリ間境界、導入と削除、制約）: `docs/spec.md`

## 制約

- プロダクション挙動の一次情報は `src/` と `src-tauri/src/` であり、IPC 登録は `src-tauri/src/lib.rs`、SQLite DDL は `src-tauri/src/db/schema.rs` に置く。
- 起動時取り込み同意と Windows 自動起動の設定は分離して維持する。手動一括取り込み、差分取り込み、取り消し時のトランザクション結果の違いを保持する。
- 通常アンインストールでは導入ファイル、ショートカット、アンインストール登録、Windows `Run` 登録、`Data/db`、`Data/logs`、`Data/EBWebView`、バンドルデータディレクトリ、`StellaRecord` レジストリキーを削除し、`Data/archive`（圧縮ログ）、`Polaris` レジストリキー、外部 `DbPath` / `ArchivePath` の参照先は保持する。`/UPDATE` ではアプリデータと設定をすべて保持し、通常の GUI 再導入では過去の起動時取り込み同意を初期化して再確認する。`apps` テーブルや設定をログから再構築可能とは記載しない。
- ビューアを閉じた操作や通常のアプリ終了から、ワーカーの中断や完了待ちが行われると推測して記載しない。
- 内部メモや進行中タスク・過去記録は `.AgentWorkSpace/`（`task/`・`old/`）、ユーザー向けレビュー資料は `.AgentWorkSpace/review/` に置き、公開情報は `../README.md` と基本設計レベルの `docs/spec.md` に記載する。

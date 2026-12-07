# Mira エージェント規約

グローバル規約およびルート `AGENTS.md` が適用される。本書には Mira 固有の参照先と制約のみを記載する。

リリース状況: プレリリース（v1.0.0 公開準備中・未配布）。

## 次に読む資料

- 全 4 アプリの製品概要: `../README.md`
- 基本設計（構成、設計方針、機能概要、データ構成・StellaRecord 境界、導入と削除）: `docs/spec.md`
- 画面レイアウト基本設計: `docs/basic-design.html`

## 制約

- プロダクション挙動の一次情報は `src/`（React 19 + TypeScript、`src/app/App.tsx`）と `src-tauri/src/` であり、IPC 登録は `src-tauri/src/lib.rs`、Mira SQLite の DDL とマイグレーションは `src-tauri/src/db/migrations.rs` に置く。
- アプリ共有状態は `src/stores/store.ts`（`Store<T>`）と `src/stores/useStore.ts`（React 向け `useStore` フック）で管理し、ルート `biome.jsonc` で強制している Bulletproof React 単方向 import 境界（`messages → types / config → utils → lib → stores | hooks → components → features → app`、純粋層からの `@tauri-apps/*` 直接参照禁止、`testing/` 参照禁止、および feature 間クロス参照禁止）を維持する。
- StellaRecord DB（`stellarecord.db`）の活動データ参照は読取専用（`SQLITE_OPEN_READ_ONLY` + `PRAGMA query_only = ON` + `PRAGMA read_uncommitted = OFF`）を徹底し、書込みは `src-tauri/src/commands/stellarecord.rs` の明示的な `apps` テーブル登録・解除コマンドに限定する。
- ワークスペース共通の Rust Clippy ポリシー（`../Cargo.toml` の `unwrap_used`、`expect_used`、`panic`、`todo` = `deny`）、`cargo fmt` 厳格検査、およびリリース時の `.pdb` 抑止（`debug = false`、`strip = true`、`src-tauri/build.rs` の MSVC `/DEBUG:NONE`）を維持する。
- 通常アンインストール（`src-tauri/windows/installer.nsi`）では `Data/db/mira.db` と `Data/archive` を保持し、`Data/logs`、`Data/EBWebView`、バンドル AppData ミラー、ショートカット、レジストリ登録を削除する。
- 内部メモや進行中タスク・過去記録は `.AgentWorkSpace/`（`task/`・`old/`）、ユーザー向けレビュー資料は `.AgentWorkSpace/review/` に置き、公開情報は `../README.md` と基本設計レベルの `docs/spec.md` に記載する。

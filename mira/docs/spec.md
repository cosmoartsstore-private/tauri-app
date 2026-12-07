# Mira 基本設計書

本書は Mira の目的、全体構成、設計方針と安全境界、主要機能の基準、データ構成と保存方針、導入と削除時の保持方針、および既知の制約を定義する。画面レイアウトは [画面レイアウト基本設計（HTML）](basic-design.html)、製品全体の概要は [ルート README](../../README.md) を参照する。

## 1. 目的と対象範囲

Mira は VRChat の活動履歴をタイムライン、日次メモ、写真ギャラリー、カレンダー、予定リマインダーで振り返る Windows 向けの活動ジャーナルアプリである。VRChat の生ログ自体は解析せず、姉妹アプリ StellaRecord が正規化した SQLite DB の活動データを読取専用で参照する。

VRChat 生ログの直接解析、`apps` テーブル自己登録以外の StellaRecord DB 書込み、マルチユーザー・サーバー運用、Windows 以外の OS 対応、コード署名、自動更新、DB 暗号化は対象外とする。

## 2. 全体構成と設計方針

```mermaid
flowchart LR
    StellaDB["StellaRecord DB<br/>（活動データは読取専用<br/>apps のみ別接続で書込）"] --> Mira["Mira<br/>React 画面 / Rust バックエンド"]
    Photos["VRChat 写真フォルダ<br/>（読取許可範囲限定）"] -.-> Mira
    Mira <--> MiraDB["Mira 専用 DB<br/>Data/db/mira.db"]
```

フロントエンドは Bulletproof React 構成の単方向 import 境界（共有モジュール群 → `features` → `app`、および feature 間のクロス参照禁止）を静的検査で強制し、共有ストア経由で画面状態を同期する。バックグラウンド解析ワーカーは持たず、DB 操作は要求ごとに短時間ロックで処理する。多重起動は抑止し、二重起動時は既存ウィンドウの最小化を解除して前面へ復帰させる。

StellaRecord DB の活動データ参照接続は読取専用（`SQLITE_OPEN_READ_ONLY`、`query_only`、`read_uncommitted = OFF`）を徹底し、`apps` テーブルへの自己登録・解除だけ独立した別接続で書き込む。ファイルアクセスは Rust 側へ閉じ、画像配信の許可範囲は `$PICTURE/VRChat` 配下の PNG / JPG に限定する。外部通信は書体表示に用いる Google Fonts 取得だけに限定する。

## 3. 起動と状態管理

1. 起動時に未送信のレビュー既読キー再送、起動情報と設定の取得を実行する。
2. バックエンド起動処理として、表示時間帯の異常値補正、30 日経過した通知閉鎖履歴と孤立履歴の自動掃除、繰り返し予定の状態修復を行う。
3. 未読の起動時通知やレビューがあれば案内を表示し、リマインダー監視と StellaRecord の `apps` 自己登録を開始する。
4. 初期画面としてホーム（週間タイムライン）を表示する。StellaRecord DB が未検出・未接続の場合は空状態と再接続 UI を表示する。

## 4. 主要機能の基本仕様

### 4.1 週間タイムラインと日次フォーカスビュー

月曜始まり 7 日分の縦レーンに訪問ブロックと予定ピンを描画する。各訪問の色はワールド名から固定 12 色パレットを決定論的に割り当ててキャッシュする。表示時間帯は過去 30 日間の活動範囲から自動算出し、明示設定があればそちらを優先する。範囲外の訪問は件数バッジへ集約する。

活動日の選択、カレンダーポップアップからの遷移、またはリマインダー通知のクリックで 2 カラムの日次フォーカスビューへ切り替わる。フォーカスビューでは時間軸ズーム、訪問単位での写真絞込み、同席ユーザー一覧の確認を行える。

### 4.2 日次メモ・マーカー・めもきっと・写真ギャラリー

- 日次メモ: 入力停止後 1 秒で自動保存し、日本語 IME 変換中は保存を待機する。画面切替・終了時は未保存分を即時保存する。文字数上限（既定 1,000 文字、設定範囲 1〜100,000）を超過した分は文字境界で切り詰める。
- マーカー: その日に観測した人名・ワールド名の自動マーカーと、4 色（赤・青・緑・橙）の手動マーカーはいずれも Unicode 文字位置で管理する。メモの空保存や短縮時は同一トランザクションで範囲外の手動マーカーを削除・丸め処理する。
- めもきっと: その日に観測したワールド名と同席ユーザー名をステッカー一覧として提示し、選択でメモ末尾へ改行追記して即時保存する（文字数上限を超える場合は追記しない）。
- 写真ギャラリー: VRChat Camera 写真を最大 7 枚サムネイル表示し、超過分を含めて Lightbox で原寸閲覧できる。

### 4.3 カレンダー・予定・リマインダー通知

月曜始まりの 7 列カレンダーに活動日ドット、内蔵ロジックで算出した日本の祝日、および登録予定を表示する。予定は単発または毎週繰り返しで登録でき、同一タイトルかつ同一日時の重複登録は拒否する。既存予定の編集では開始日時を変更した場合だけ通知済み状態を初期化する。

リマインダーは画面表示中 30 秒・非表示時 5 分間隔で確認し、予定時刻の指定分数前から 60 分後までの取りこぼし救済に対応する。連続失敗時は待機間隔を段階的に延ばし、15 回連続失敗で自動停止を通知する。通知取得と通知済み更新を同一トランザクションで処理して二重発火を防ぎ、有効時は内蔵チャイム音を再生する。

### 4.4 スナップショットと設定・StellaRecord 連携

四半期と年間の予定件数・メモ記入日数・総文字数を集計するスナップショット機能を備え、既読保存に失敗した場合はローカルキューへ退避して次回起動時に再送する。現行ではオンボーディング完了フラグを切り替える画面が未実装のため、起動時の自動提示は抑止されており、封筒開封・季節演出は開発ビルド限定画面にのみ接続されている。

設定画面からは手書き風書体（4 種）と適用範囲、メモ最大文字数、ページ遷移演出、スナップショット表示、タイムライン表示時間帯（開始・終了を 1 トランザクションで同時更新）、リマインダー既定分数・通知音、および StellaRecord ランチャーへの登録・解除を変更できる。

## 5. データ構成と保存・バックアップ方針

Mira SQLite DB（`<InstallLocation>\Data\db\mira.db`、未設定時は実行ファイル隣 `Data\db\mira.db`、さらに未解決時は `%LOCALAPPDATA%\CosmoArtsStore\Mira\Data\db\mira.db`）の DDL とマイグレーションの一次情報は `mira/src-tauri/src/db/migrations.rs` である。Mira DB は WAL モードと外部キー制約を有効にして開き、`PRAGMA user_version`（現行 `1`）で初期化する。

```mermaid
erDiagram
    mira_journal_entries ||--o{ mira_manual_markers : "date (CASCADE)"
    mira_scheduled_events {
        INTEGER id PK
        TEXT title
        DATETIME scheduled_at
    }
    mira_world_colors {
        TEXT world_name PK
        TEXT color_hex
    }
    mira_settings {
        TEXT key PK
        TEXT value
    }
    mira_dismissed_events {
        TEXT source_ref PK
        DATETIME dismissed_at
    }
```

| テーブル | 役割 | 主なキー・関係と設計方針 |
| --- | --- | --- |
| `mira_journal_entries` | 日次メモ | 日付（`YYYY-MM-DD`）主キーで 1 日 1 行。設定上限を超える本文は文字境界で切り詰める |
| `mira_manual_markers` | 手動色付きマーカー | `mira_journal_entries(date)` へ連鎖削除付き外部キー。Unicode 文字位置の半開区間と 4 色を保持する |
| `mira_scheduled_events` | ユーザー登録予定 | 単発および毎週繰り返し予定を管理する。同一 `(title, scheduled_at)` の重複登録をユニーク制約で防ぐ |
| `mira_world_colors` | ワールド表示色キャッシュ | ワールド名主キー。決定論的ハッシュで算出した 12 色パレット値を初回参照時にキャッシュする |
| `mira_settings` | アプリ全体設定 | key-value 形式。書体、メモ上限、演出、表示時間帯、リマインダー既定値、レビュー既読状態を保持する |
| `mira_dismissed_events` | 起動時通知の閉鎖履歴 | 予定識別子主キー。30 日経過分と予定が存在しない孤立キーは起動時に自動削除する |

`localStorage` はレビュー既読送信失敗時の再送キュー（上限 100 件）だけに限定する。StellaRecord DB からの活動データ参照は `visits`、`with_users`、`find_users`、`screenshots`、`visit_summary` の 5 オブジェクトに限定し、`apps` テーブルのみ独立した読み書き接続で自己登録・解除を行う（StellaRecord 側構造は [StellaRecord 基本設計書](../../stellarecord/docs/spec.md) を参照）。

専用のバックアップ・復元 UI は備えていない。保全する場合は Mira を完全に終了してから `<InstallLocation>\Data\db\mira.db`（WAL モードのため残存する `-wal` と `-shm` を含む）をコピーし、復元時も停止状態で同じ `Data\db\` へ配置する。

## 6. インストールとアンインストール

管理者権限不要の NSIS インストーラー（`currentUser`、日本語 UI、既定 `%LOCALAPPDATA%\CosmoArtsStore\Mira`）で導入し、`Program Files` と `Windows` 配下への配置は拒否する。強制終了フックは置かず、起動中チェックで導入可否を判定する。

| 対象 | 通常アンインストール | `/UPDATE` 付きアンインストール |
| --- | --- | --- |
| 実行ファイル、同梱アイコン、`uninstall.exe`、`Uninstall\Mira` 登録 | 削除 | 削除（後続導入で再配置） |
| `Data\db`（`mira.db` / `-wal` / `-shm`）、`Data\archive` | 保持 | 保持 |
| `Data\logs`、`Data\EBWebView`、AppData 内領域 | 削除 | 保持 |
| ショートカット、自動起動登録、`HKCU\Software\CosmoArtsStore\Mira` | 削除 | 保持 |
| `Data` およびインストール先フォルダ本体 | 空の場合のみ削除 | インストール先のみ空なら削除 |

StellaRecord の `apps` テーブル登録行はアンインストーラーから自動削除しない。また、既定以外のフォルダへ導入した場合、`%LOCALAPPDATA%\CosmoArtsStore\Mira\Data\logs\panic.log` はアンインストール時の削除対象に含まれない。

## 7. 既知の制約

StellaRecord 側にワールド固有 ID がないためワールド名を識別子として扱っており、ワールド名が変更されると別ワールド扱いとなる。8 書体は Google Fonts から読み込むため、オフライン環境では OS の既定書体へフォールバックする。

起動時に確定する表示状態や SQLite のローカル時刻は起動中の OS タイムゾーン変更へ自動追従しないため、変更後は再起動が必要である。StellaRecord DB の参照先は StellaRecord 本体と同じく `DbPath` を優先し、未設定または不在時のみ `<InstallLocation>\Data\db\stellarecord.db` を参照する。

オンボーディング完了操作の UI が未実装のため起動時の自動レビュー提示は抑止されており、コード署名と自動更新機能は実装していない。

# CosmoArtsStore Tauri Apps (`tauri-app`)

VRChat のログ保全・解析・振り返りと、イベント運営の抽選・キャストマッチングをローカル環境だけで完結させる Windows 向けデスクトップアプリ群。Polaris、StellaRecord、Mira、Stargazer の 4 アプリを 1 つのモノレポで開発・管理。

外部アカウントの登録、クラウド同期、テレメトリ送信はなし。Tauri v2 と Rust を軸に、起動の軽さと手元データの安全性を重視した設計。

[アプリ一覧と連携](#アプリ一覧と連携) | [Polaris](#polaris) | [StellaRecord](#stellarecord) | [Mira](#mira) | [Stargazer](#stargazer) | [共通の設計方針](#共通の設計方針) | [動作環境と導入](#動作環境と導入) | [技術構成とビルド](#技術構成とビルド) | [ドキュメント](#ドキュメント) | [ライセンス](#ライセンス)

## アプリ一覧と連携

4 つのアプリはそれぞれ独立した役割を持ち、必要なものだけを選んで導入可能。ログの保全から日々の振り返りまでを段階的に組み合わせる使い方も想定。

| アプリ | 役割 | 主な利用者 | 単体利用 |
| --- | --- | --- | --- |
| [Polaris](#polaris) | VRChat ログの常駐自動バックアップ | 遊んだ記録を消さずに残したい人 | 可 |
| [StellaRecord](#stellarecord) | ログの圧縮保管・解析・高速ビューア・ランチャー | 過去の訪問やログを整理・検索したい人 | 可（Polaris と組むと自動退避に対応） |
| [Mira](#mira) | 活動ジャーナル・カレンダー・予定リマインダー | 写真やメモで VRChat の日々を振り返りたい人 | 起動は可（履歴表示に StellaRecord が必要） |
| [Stargazer](#stargazer) | イベント応募者の管理・抽選・キャストマッチング | VRChat イベントの主催・運営スタッフ | 可（任意で StellaRecord ランチャーへ登録・解除） |

```mermaid
flowchart LR
    VRChat["VRChat 出力ログ"] -->|終了を検知して退避| Polaris["Polaris<br/>常駐バックアップ"]
    Polaris -->|生ログを読み込み| Stella["StellaRecord<br/>圧縮保管・解析・ビューア"]
    VRChat -.->|フォルダ指定で直接読み込みも可| Stella
    Stella -->|活動履歴・写真を参照| Mira["Mira<br/>ジャーナル・カレンダー"]
    TSV["イベント応募 TSV"] --> Stargazer["Stargazer<br/>抽選・キャストマッチング"]
    Stargazer -->|結果出力・全データ保全| Out["TSV / PNG / ZIP バックアップ"]
    Stargazer -.->|任意でランチャー登録・解除| Stella
```

---

## Polaris

**VRChat がログを消す前に、バックグラウンドで自動退避する常駐バックアップツール**

### 提供する価値と目的

VRChat が出力するログファイルは、起動を繰り返すうちに古いものから自動削除・上書きされる仕組み。Polaris を常駐させておけば、手動コピーを意識しなくても遊んだ記録をそのまま手元へ保全可能。元ログには読み取り専用でアクセスするため、VRChat 側のファイルを壊したり書き換えたりすることはなし。

### 実現の仕組み

画面やブラウザエンジン（WebView）を一切持たない純 Rust 製の軽量な常駐プロセスとして Windows へのサインイン時に自動起動。VRChat のプロセス終了を監視し、ファイルへの書き込みが落ち着いたことを確認してから一時ファイル経由で安全にコピーを確定。サイズが変わっていない保存済みログはスキップし、重複起動も防止。通常のアンインストールを行っても、保存済みのログコピーは削除せずそのまま保持。

詳しくは [Polaris 基本設計書](polaris/docs/spec.md) を参照。

---

## StellaRecord

**膨大な VRChat ログを小さく保管し、検索・閲覧・姉妹アプリ連携の基盤にするログ管理アプリ**

![StellaRecord ログ解析ダッシュボード](stellarecord/docs/graphics/screenshots/05_analyze_dashboard.png)

### 提供する価値と目的

長期間たまった VRChat のテキストログは容量を圧迫し、後から「いつどのワールドへ行き、誰と過ごしたか」を探すのも手間。StellaRecord はログを省容量の圧縮アーカイブとして安全に保管しつつ、訪問履歴、同席ユーザー、通知、写真撮影、OSC などの出来事をデータベース化。整理したデータベースはアプリ内のテーブルプレビューで一覧できるほか、姉妹アプリ Mira の参照先にもなり、よく使う関連ツールをまとめて起動できるランチャー機能も搭載。

### 実現の仕組み

Rust バックエンドで生ログを 1 ファイルずつ tar + zstd 形式（`.tar.zst`）のアーカイブへ圧縮し、内容のハッシュ値で取り込み済みかを判定しながら SQLite データベースへ解析結果を蓄積。起動時の差分取り込みや手動一括取り込みに対応し、途中で取り消した場合も今回のデータベース更新をまとめて元に戻す仕組み。

ログビューアでは仮想スクロールで長いログも軽快に描画し、複数カテゴリの絞り込み、文字サイズの拡大・縮小、ファイル内検索、ワールド名・入退室ユーザー名・通知本文・動画 URL / タイトルの強調表示に対応。アーカイブの容量メーターで消費量を把握できるほか、圧縮済みファイルと内容が完全に一致する元ログだけを選んで削除する整理機能も搭載。

詳しくは [プレビュー素材（静止画 12 枚・動画 2 本）](stellarecord/docs/graphics/README.md)、[StellaRecord 基本設計書](stellarecord/docs/spec.md) を参照。

---

## Mira

**VRChat の滞在記録をタイムライン・写真・メモ・カレンダーで振り返る活動ジャーナル**

![Mira 週間タイムライン](mira/docs/graphics/screenshots/01_home_week_timeline.png)

### 提供する価値と目的

ログやデータベースだけでは見返しにくい日々の出来事を、「その日どの時間帯にどのワールドを巡り、誰と会い、どんな写真を撮ったか」という日記帳の形で楽しめる設計。週間タイムラインと 1 日ごとの詳細画面を行き来しながらメモを残せるほか、日本の祝日を含む月別カレンダー、毎週繰り返しの予定リマインダーまで 1 つのアプリ内でタブを切り替えて利用可能。

### 実現の仕組み

StellaRecord が作成したデータベースの活動データを読み取り専用で参照しつつ（ランチャー登録時のみ `apps` テーブルへ書き込み）、ユーザーが書いたメモ、4 色の手動マーカー、予定、書体設定は Mira 専用の SQLite データベースへ分けて保存。そのため元の活動ログを書き換える心配はなし。

フロントエンドは StellaRecord や Stargazer と同じ React 19 + TypeScript + Vite 8 + Tauri v2 構成で統一。その日に観測したワールド名やユーザー名はメモ内で自動ハイライトされ、ステッカー一覧からクリックしてメモへ追記する「めもきっと」、コルクボード風の VRChat 写真ギャラリー、手書き風の日本語フォント切替を搭載。なお、書体表示用の Web フォント取得にのみ Google Fonts を利用。

詳しくは [プレビュー素材（静止画 9 枚・動画 2 本）](mira/docs/graphics/README.md)、[画面レイアウト基本設計（ローカルで開く HTML）](mira/docs/basic-design.html)、[Mira 基本設計書](mira/docs/spec.md) を参照。

---

## Stargazer

**応募受付から抽選・キャスト割当・結果出力までを 1 台で完結させるイベント運営支援アプリ**

![Stargazer マッチング結果](stargazer/docs/graphics/screenshots/05_matching_result.png)

### 提供する価値と目的

VRChat イベントの運営では応募フォームの結果から名簿を整え、重複応募や要注意人物を確認し、応募者の希望を考慮しつつキャストごとの NG を避けながらテーブルへ割り振る作業が大きな負担。Stargazer はイベント単位でキャスト名簿、出席状況、NG・要注意人物、告知用の投稿テンプレート、過去の抽選・マッチング履歴を管理し、表計算ソフトの手作業による見落としや組み合わせミスを防止。

### 実現の仕組み

Google フォームなどから書き出した UTF-8 TSV を取り込むと列の対応を自動で推定・記憶し、X ID の書式不備や重複、要注意人物を抽選前に警告。確定当選者の設定と無作為抽選を経て、4 種類の方式（抽選のみ、ランダム、ローテーション、グループ制マッチング）からイベント形式に合う割当を選択可能。

マッチング計算ではバックグラウンドの Web Worker 上で Hungarian Algorithm を実行し、画面操作を止めずに希望順位のスコア最大化とキャスト別 NG の回避を両立。確定した結果はキャスト別・テーブル別の見やすい表として確認でき、TSV やスクロール全領域の PNG 画像へ書き出し可能。イベント共有データと端末設定は ZIP 形式で一括バックアップ・復元でき、作業中の一時セッションは開始画面へ戻る操作やイベント切替・アプリ終了時に破棄。

詳しくは [プレビュー素材（静止画 13 枚・動画 2 本）](stargazer/docs/graphics/README.md)、[Stargazer 基本設計書](stargazer/docs/spec.md) を参照。

---

## 共通の設計方針

### ローカル完結とプライバシー保護

外部サーバーへのデータ送信、アカウント認証、利用状況の収集はなし。例外は Mira の書体表示に使う Google Fonts 取得と、利用者が画面で操作した外部リンクやアプリの起動のみ。

### 軽量な Windows ネイティブ動作

ブラウザ本体を丸ごと同梱する方式を避け、OS 標準の WebView2 を使う Tauri v2 と Rust で小さな配布サイズと軽快な動作を両立。常駐監視を担う Polaris は画面も WebView も持たない単一実行ファイル。

### データを消さない安全な導入と削除

4 アプリすべてで管理者権限の不要な NSIS インストーラーを採用。通常のアンインストールを行っても、再生成できないログアーカイブ（Polaris / StellaRecord の `Data\archive`）、Mira の日記データ、Stargazer のイベントデータは削除せず手元に保持（StellaRecord の既定 DB・ランチャー登録・設定は初期化）。

## 動作環境と導入

| 項目 | 内容 |
| --- | --- |
| 対応 OS | Windows 10 または Windows 11（64 bit / x64） |
| 必須ランタイム | Microsoft Edge WebView2 Runtime（GUI 3 アプリ。未導入時はインストーラーが自動インストール） |
| 推奨画面解像度 | Stargazer は Full HD（1920×1080）の最大化表示を基準 |
| 導入方式 | NSIS インストーラー（管理者権限不要、既定は `%LOCALAPPDATA%\CosmoArtsStore\<アプリ名>`）。`Program Files` と `Windows` 配下は選択不可 |
| 配布上の補足 | 配布用インストーラーは未公開（ソースビルドが必要）。コード署名と自動更新機能は未同梱 |

各アプリのインストール・更新・アンインストール時の保持範囲やバックアップ方針は、それぞれの `docs/spec.md` に記載。

## 技術構成とビルド

すべてのアプリを単一の Cargo ワークスペースと単一のルート `package.json` で管理。

| アプリ | フロントエンド | バックエンド・主要技術 |
| --- | --- | --- |
| Polaris | なし（ヘッドレス） | Rust（Win32 API、`winreg`、`tracing`）+ Tauri Bundler（NSIS 生成用） |
| StellaRecord | React 19 + TypeScript + Vite 8 + CSS Modules | Tauri v2 + Rust + SQLite（`rusqlite`）+ `tar` / `zstd` |
| Mira | React 19 + TypeScript + Vite 8 + CSS Custom Properties | Tauri v2 + Rust + SQLite（`rusqlite`、StellaRecord DB の活動データは読取専用・ランチャー登録のみ書込み） |
| Stargazer | React 19 + TypeScript + Vite 8 + Radix UI + Web Worker（`munkres-js`） | Tauri v2 + Rust + SQLite（`rusqlite`）+ `zip` |

ソースから開発起動・検証・インストーラー生成を行うには、Windows 上に Node.js 24、Rust `1.100.1`、Visual Studio Build Tools（MSVC C++）、Windows SDK を用意したうえで、リポジトリルートから以下を実行。

```powershell
# 依存関係の導入
npm ci --ignore-scripts

# 開発起動の例（stellarecord / mira / stargazer）
npm --prefix stellarecord run tauri dev

# 全体検証（lint・テスト・ビルド・rustfmt・Clippy・Rust テスト）
npm run verify

# NSIS インストーラー生成の例（出力先: target/release/bundle/nsis/）
npm --prefix stellarecord run tauri build
```

Rust 側は全 4 クレート共通で厳格な Clippy ルール（`unwrap_used` / `expect_used` / `panic` / `todo` 禁止）とリリース時の `.pdb` 出力抑止を適用。フロントエンド側はルート `biome.jsonc` でアプリごとのレイヤ境界を強制し、GitHub Actions（[.github/workflows/ci.yml](.github/workflows/ci.yml)）で Frontend と Windows Rust の自動検証を実行。

## ドキュメント

各アプリ配下の `docs/spec.md` にアプリの指針・全体構成・設計境界・データ方針を 1 ファイルで集約。実装の一次情報は各アプリのソースコード。

| アプリ / 範囲 | 基本設計書 | プレビュー・補助資料 |
| --- | --- | --- |
| モノレポ共通 | なし | [.github/workflows/ci.yml](.github/workflows/ci.yml) |
| Polaris | [基本設計書](polaris/docs/spec.md) | なし（ヘッドレス） |
| StellaRecord | [基本設計書](stellarecord/docs/spec.md) | [プレビュー素材](stellarecord/docs/graphics/README.md) |
| Mira | [基本設計書](mira/docs/spec.md) | [プレビュー素材](mira/docs/graphics/README.md) / [画面レイアウト基本設計（ローカルで開く HTML）](mira/docs/basic-design.html) |
| Stargazer | [基本設計書](stargazer/docs/spec.md) | [プレビュー素材](stargazer/docs/graphics/README.md) |

## ライセンス

Proprietary (Copyright (c) CosmoArtsStore. All rights reserved.)

CosmoArtsStore 独自の著作物に対する無断での再配布、改変、リバースエンジニアリングは不可。同梱または利用している第三者 OSS・フォント・アイコン等には、それぞれの原ライセンスのみが適用。

本アプリ群は VRChat Inc. とは無関係の非公式ツール。VRChat および関連する商標・ロゴは VRChat Inc. の商標または登録商標。

### 第三者素材と OSS

各アプリでは Tauri、React、Vite、TypeScript、Vitest、Biome、Radix UI、TanStack Virtual、Lucide React、rusqlite、tar、zstd、zip、windows-rs などのオープンソースソフトウェアを利用。表記義務のある第三者パッケージの著作権表示、ライセンス全文、および MPL-2.0 対象クレートのソースコード入手先は、各アプリのインストール先フォルダへ同梱する `THIRD_PARTY_LICENSES.txt`（[Polaris](polaris/src-tauri/THIRD_PARTY_LICENSES.txt) / [StellaRecord](stellarecord/src-tauri/THIRD_PARTY_LICENSES.txt) / [Mira](mira/src-tauri/THIRD_PARTY_LICENSES.txt) / [Stargazer](stargazer/src-tauri/THIRD_PARTY_LICENSES.txt)）へ集約。同梱・利用している主な第三者素材は以下のとおり。

| アプリ | 素材 | 出典 | ライセンス |
| --- | --- | --- | --- |
| StellaRecord | 同梱フォント `M PLUS 1`（可変フォント） | [@fontsource-variable/m-plus-1](https://github.com/coz-m/MPLUS_FONTS) | SIL Open Font License 1.1 |
| StellaRecord | 同梱フォント `JetBrains Mono` | [@fontsource/jetbrains-mono](https://github.com/JetBrains/JetBrainsMono) | SIL Open Font License 1.1 |
| StellaRecord | UI 用 SVG アイコン | Material Design Icons（Pictogrammers） | Apache License 2.0 |
| StellaRecord / Mira | `stellarecord/src/assets/avatar.jpg` / `mira/src/assets/avatar.jpg` | プロフィール画像（作者所有・許諾済み） | All rights reserved by author |
| Mira | `mira/src/assets/textures/wood-wall.jpg` | [ambientCG Wood026](https://ambientcg.com/view?id=Wood026) | CC0 1.0 Public Domain |
| Mira | `mira/src/assets/textures/cork-board.jpg` | [ambientCG Cork001](https://ambientcg.com/view?id=Cork001) | CC0 1.0 Public Domain |
| Mira | Web フォント 8 書体（Allura / Cormorant Garamond / Italianno / Noto Sans JP / Yomogi / Yusei Magic / Kiwi Maru / Hachi Maru Pop） | Google Fonts（CDN 読込・非同梱） | SIL Open Font License 1.1 |
| Stargazer | UI 用 SVG アイコン | [Lucide Icons](https://lucide.dev/)（`lucide-react` 同梱） | ISC License（Feather 由来部分は MIT） |

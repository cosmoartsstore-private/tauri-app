//! Rust 側の利用者向けエラー・完了メッセージおよび表示ラベルの型付き定義。

pub mod db {
    pub const LOCK_MIRA_FAILED: &str = "Mira DB のロック取得に失敗しました";
    pub const LOCK_STELLARECORD_FAILED: &str = "StellaRecord DB のロック取得に失敗しました";
}

pub mod calendar {
    pub const INVALID_SCHEDULED_AT: &str = "日時の形式が不正です";
    pub const ACTIVE_DAYS_LOAD_FAILED: &str = "カレンダーの活動日取得に失敗しました";
    pub const EVENTS_LOAD_FAILED: &str = "予定一覧の取得に失敗しました";
    pub const TITLE_REQUIRED: &str = "タイトルは必須です";
    pub const INVALID_REMIND_MINUTES: &str = "通知時間の指定が不正です";
    pub const INVALID_RECURRENCE_KIND: &str = "繰り返し種別が不正です";
    pub const DUPLICATE_EVENT: &str = "同名同時刻の予定が既に登録されています";
    pub const ADD_EVENT_FAILED: &str = "予定の追加に失敗しました";
    pub const REMOVE_EVENT_FAILED: &str = "予定の削除に失敗しました";
    pub const UPDATE_EVENT_FAILED: &str = "予定の更新に失敗しました";

    pub fn event_not_found(id: i64) -> String {
        format!("予定 (id={id}) が見つかりません")
    }
}

pub mod journal {
    pub const INVALID_WEEK_START: &str = "週開始日の形式が不正です";
    pub const INVALID_DATE: &str = "日付の形式が不正です";
    pub const SAVE_MEMO_FAILED: &str = "メモの保存に失敗しました";
    pub const INVALID_MARKER_RANGE: &str = "マーカー範囲が不正です";
    pub const INVALID_MARKER_COLOR: &str = "マーカー色が不正です";
    pub const MARKER_END_EXCEEDS_MEMO: &str = "マーカー終端がメモ長を超えています";
    pub const SAVE_MARKER_FAILED: &str = "マーカーの保存に失敗しました";
    pub const REMOVE_MARKER_FAILED: &str = "マーカーの削除に失敗しました";
    pub const LOAD_VISITS_FAILED: &str = "訪問データの取得に失敗しました";
    pub const LOAD_PEOPLE_FAILED: &str = "同席プレイヤーの取得に失敗しました";
    pub const LOAD_PHOTOS_FAILED: &str = "スクリーンショットの取得に失敗しました";
}

pub mod reminder {
    pub const START_FAILED: &str = "リマインダー処理を開始できませんでした";
    pub const STATE_LOAD_FAILED: &str = "リマインダーの状態取得に失敗しました";
    pub const LOAD_FAILED: &str = "リマインダーの取得に失敗しました";
    pub const UPDATE_FAILED: &str = "リマインダーの更新に失敗しました";
    pub const SAVE_FAILED: &str = "リマインダーの保存に失敗しました";
}

pub mod settings {
    pub const SAVE_SETTING_FAILED: &str = "設定の保存に失敗しました";
    pub const SAVE_VIEW_HOUR_RANGE_FAILED: &str = "表示時間帯の保存に失敗しました";

    pub fn unknown_key(key: &str) -> String {
        format!("不明な設定キーです: {key}")
    }

    pub fn invalid_bool(key: &str) -> String {
        format!("設定値 ({key}) は 0 または 1 で指定してください")
    }

    pub fn invalid_integer(key: &str) -> String {
        format!("設定値 ({key}) は整数で指定してください")
    }

    pub fn view_hour_out_of_range(key: &str) -> String {
        format!("{key} は 0〜30 の範囲で指定してください")
    }

    pub fn invalid_time_order(start: u32, end: u32) -> String {
        format!("開始時刻 ({start}) は終了時刻 ({end}) より前にしてください")
    }

    pub fn memo_max_length_out_of_range(key: &str, parsed: u32) -> String {
        format!("{key} は 1〜100000 の範囲で指定してください (入力値: {parsed})")
    }

    pub fn remind_default_out_of_range(key: &str, max: i64, parsed: i64) -> String {
        format!("{key} は 0〜{max} の範囲で指定してください (入力値: {parsed})")
    }

    pub fn view_hour_range_out_of_range(start: u32, end: u32) -> String {
        format!("表示時間帯は 0〜30 の範囲で指定してください (開始: {start} / 終了: {end})")
    }
}

pub mod snapshot {
    pub const UNSUPPORTED_KEY: &str = "未対応の集計キーです";

    pub fn annual_label(year: i32) -> String {
        format!("{year}年 年間レビュー")
    }

    pub fn quarter_label(year: i32, quarter: u8, start_m: u8, end_m: u8) -> String {
        format!("{year}年 Q{quarter} スナップショット ({start_m}月-{end_m}月)")
    }
}

pub mod startup {
    pub const DISMISS_FAILED: &str = "通知の dismiss に失敗しました";
    pub const MARK_REVIEW_SEEN_FAILED: &str = "レビュー既読の保存に失敗しました";
}

pub mod stellarecord {
    pub const NOT_INSTALLED: &str = "StellaRecord がインストールされていません";
    pub const DB_OPEN_FAILED: &str = "StellaRecord のデータベースを開けませんでした";
    pub const DB_PREPARE_FAILED: &str = "StellaRecord のデータベース準備に失敗しました";
    pub const EXE_PATH_FAILED: &str = "実行パスを取得できませんでした";
    pub const TABLE_PREPARE_FAILED: &str = "アプリ登録テーブルの準備に失敗しました";
    pub const ALREADY_REGISTERED: &str = "StellaRecord に既に登録済みです (差分なし)";
    pub const REGISTER_FAILED: &str = "StellaRecord への登録に失敗しました";
    pub const REGISTERED: &str = "StellaRecord に登録しました";
    pub const UNREGISTER_SKIPPED_NO_DB: &str = "DB が存在しないため削除不要です";
    pub const UNREGISTER_FAILED: &str = "StellaRecord からの登録解除に失敗しました";
    pub const UNREGISTERED: &str = "StellaRecord から登録解除しました";
}

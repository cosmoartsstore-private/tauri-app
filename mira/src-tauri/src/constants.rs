//! アプリ全体の識別子、保存先、設定値の上限・既定値などの共通定数。

use std::time::Duration;

pub const APP_NAME: &str = "Mira";
pub const APP_DESCRIPTION: &str = "VRChat活動ジャーナル";
pub const PUBLISHER_NAME: &str = "CosmoArtsStore";

pub const MIRA_REGISTRY_KEY: &str = r"Software\CosmoArtsStore\Mira";
pub const STELLARECORD_REGISTRY_KEY: &str = r"Software\CosmoArtsStore\StellaRecord";
pub const INSTALL_LOCATION_VALUE: &str = "InstallLocation";
pub const DB_PATH_VALUE: &str = "DbPath";

pub const DATA_DIRECTORY: &str = "Data";
pub const DATABASE_DIRECTORY: &str = "db";
pub const WEBVIEW_DATA_DIRECTORY: &str = "EBWebView";
pub const MIRA_DB_FILE: &str = "mira.db";
pub const STELLARECORD_DB_FILE: &str = "stellarecord.db";

pub const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(5);
pub const CURRENT_SCHEMA_VERSION: i64 = 1;

pub const MAX_SINGLE_INSTANCE_ARGS: usize = 100;
pub const MAX_SINGLE_INSTANCE_ARG_LEN: usize = 1024;

/// `remind_minutes_before` で許容する上限値 (24 時間 = 1440 分)。
pub const REMIND_MIN_MAX: i64 = 1440;

/// メモ最大文字数の既定値 (`mira_settings.memo_max_length` 未設定時のフォールバック)。
pub const DEFAULT_MEMO_MAX_LENGTH: i64 = 1000;
pub const MAX_MEMO_LENGTH: u32 = 100_000;

pub const MAX_VIEW_HOUR: u32 = 30;
pub const DEFAULT_VIEW_HOUR_START: u32 = 0;
pub const DEFAULT_VIEW_HOUR_END: u32 = 24;
pub const DEFAULT_REMIND_MINUTES_BEFORE: i64 = 10;
pub const DEFAULT_ACTIVITY_RANGE: (u8, u8) = (12, 26);

/// 手動マーカーで許可された色 (UI のカラーピッカー選択肢と同期)。
pub const ALLOWED_MARKER_COLORS: &[&str] = &["red", "blue", "green", "orange"];

/// `set_setting` で受け入れる既知キーの一覧。
/// `last_snapshot_seen` / `last_annual_seen` は `mark_review_seen` 専用のため除外する。
pub const ALLOWED_SETTING_KEYS: &[&str] =
    &["font_family", "font_scope", "memo_max_length", "transition_enabled", "snapshot_enabled", "onboarding_completed", "reminder_sound_enabled", "view_hour_start", "view_hour_end", "remind_minutes_before_default"];

/// 真偽値として解釈する設定キー (値域 `"0"` / `"1"` のみ許容)。
pub const BOOL_SETTING_KEYS: &[&str] = &["transition_enabled", "snapshot_enabled", "onboarding_completed", "reminder_sound_enabled"];

/// フロントエンド側 `ERROR_CODE_MESSAGES` で文言変換するエラーコード。
pub const STELLA_UNAVAILABLE_ERROR_CODE: &str = "STELLA_UNAVAILABLE";

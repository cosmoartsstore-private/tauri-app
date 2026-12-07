//! フロントエンドとの IPC 境界でやり取りするデータ構造定義。

use serde::Serialize;

/// 指定月のカレンダー表示用データ。
#[derive(Serialize)]
pub struct MonthData {
    pub year: u16,
    pub month: u8,
    pub active_days: Vec<u8>,
    pub events: Vec<CalendarEvent>,
}

/// カレンダーに表示する予定イベント。
#[derive(Serialize, Clone)]
pub struct CalendarEvent {
    pub id: i64,
    pub title: String,
    pub scheduled_at: String,
    pub remind_minutes_before: i64,
    /// 繰り返し種別 (現状 `"weekly"` または `None`)。編集モーダルの初期値判定に使う。
    pub recurrence_kind: Option<String>,
}

/// 同席プレイヤー (同名別 `vrchat_id` を区別するため `user_id` を保持)。
#[derive(Serialize, Clone)]
pub struct VisitPlayer {
    pub user_id: String,
    pub name: String,
}

/// ワールド訪問ブロック (タイムライン表示用)。
///
/// `StellaRecord` の `visit_summary` ビューは `world_id` (`wrld_xxx`) を
/// 保持していない (`visits` テーブル自体に列が無い) ため、Mira は `world_name`
/// 基準で色を固定する。ワールドが改名された場合は別ワールド扱いになる制約あり。
#[derive(Serialize, Clone)]
pub struct VisitBlock {
    pub world_name: String,
    pub color_hex: String,
    pub start_hour: f32,
    pub end_hour: f32,
    pub duration_min: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub players: Option<Vec<VisitPlayer>>,
}

/// 1 日分のレーンデータ (週表示用)。
#[derive(Serialize)]
pub struct DayLane {
    pub date: String,
    pub weekday: String,
    pub visits: Vec<VisitBlock>,
    pub has_activity: bool,
}

/// 週間レーン表示に必要なデータ一式。
#[derive(Serialize)]
pub struct WeekLaneData {
    pub lanes: Vec<DayLane>,
    pub hour_start: u8,
    pub hour_end: u8,
}

/// 同席ユーザーのチップ表示用データ。
#[derive(Serialize)]
pub struct PersonChip {
    pub user_id: String,
    pub display_name: String,
    pub co_visit_count: u32,
}

/// メモ内の自動検出マーカー範囲。`start` / `end` は Unicode scalar (char) 位置で返す。
#[derive(Serialize)]
pub struct MarkerSpan {
    pub start: usize,
    pub end: usize,
    pub kind: String,
    pub text: String,
}

/// スクリーンショットのエントリ。
#[derive(Serialize, Clone)]
pub struct PhotoEntry {
    pub file_path: String,
    pub hour: f32,
}

/// ユーザーが手動で付けたマーカー。`start` / `end` は Unicode scalar (char) 位置。
#[derive(Serialize, Clone)]
pub struct ManualMarker {
    pub id: i64,
    pub start: usize,
    pub end: usize,
    pub color: String,
}

/// めもきっとのチップ 1 枚。`category` は `"world"` または `"person"`。
#[derive(Serialize)]
pub struct MemokittoChip {
    pub label: String,
    pub category: String,
}

/// 日別フォーカス画面の全データ。
#[derive(Serialize)]
pub struct DayFocusData {
    pub date: String,
    pub date_label: String,
    pub visits: Vec<VisitBlock>,
    pub total_duration_min: u32,
    pub people_count: u32,
    pub photos: Vec<PhotoEntry>,
    pub photo_count: u32,
    pub memo: Option<String>,
    pub memo_markers: Vec<MarkerSpan>,
    pub manual_markers: Vec<ManualMarker>,
    pub memokitto: Vec<MemokittoChip>,
}

/// リマインダー通知対象のイベント情報。
#[derive(Serialize, Clone)]
pub struct ReminderEvent {
    pub id: i64,
    pub title: String,
    pub scheduled_at: String,
    pub event_type: String,
    pub minutes_until: i64,
}

/// アプリ全体の設定値。
#[allow(clippy::struct_excessive_bools)]
#[derive(Serialize)]
pub struct MiraSettings {
    pub font_family: String,
    pub font_scope: String,
    pub memo_max_length: u32,
    pub transition_enabled: bool,
    pub snapshot_enabled: bool,
    pub onboarding_completed: bool,
    pub reminder_sound_enabled: bool,
    pub view_hour_start: u32,
    pub view_hour_end: u32,
    /// 既定のリマインド分数 (DB ベースで保持)。
    pub remind_minutes_before_default: i64,
}

/// スナップショット集計結果。
#[derive(Serialize)]
pub struct SnapshotSummary {
    pub key: String,
    pub label: String,
    pub period_start: String,
    pub period_end: String,
    pub event_count: i32,
    pub memo_day_count: i32,
    pub memo_char_total: i32,
}

/// 起動時通知の予定アイテム。
#[derive(Serialize, Clone)]
pub struct ScheduleNotification {
    pub id: i64,
    pub title: String,
    pub scheduled_at: String,
    pub event_type: String,
    /// dismiss 比較用の安定キー。非繰り返しは `"<id>"`、週次は `"<id>_YYYY-MM-DD"`。
    pub source_ref: String,
}

/// アプリ起動直後にフロントへ一括で返す初期状態。
#[derive(Serialize)]
pub struct StartupInfo {
    pub stella_connected: bool,
    pub pending_notifications: Vec<ScheduleNotification>,
    /// 振り返り演出のトリガキー (例: `"annual_2025"`, `"snapshot_2026-Q1"`)。なければ `None`。
    pub pending_review: Option<String>,
    pub onboarding_needed: bool,
}

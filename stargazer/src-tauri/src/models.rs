// Tauri コマンドおよびバックアップ処理でやり取りする入出力データモデル。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[allow(clippy::struct_field_names)]
pub(crate) struct DataBackupDeviceSettings {
    pub(crate) stargazer_theme_id: Option<String>,
    pub(crate) stargazer_theme_customization: Option<String>,
    pub(crate) stargazer_import_column_mappings: Option<String>,
    pub(crate) stargazer_applicant_display_columns: Option<String>,
    #[serde(rename = "stargazer:lastLocation")]
    pub(crate) stargazer_last_location: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DataBackupManifest {
    pub(crate) format: String,
    pub(crate) format_version: u32,
    pub(crate) created_at: String,
    pub(crate) application_version: String,
    pub(crate) events: Vec<String>,
    pub(crate) settings: DataBackupDeviceSettings,
}

#[derive(Serialize)]
pub(crate) struct PreparedDataRestoreOutput {
    pub(crate) restore_token: String,
    pub(crate) settings: DataBackupDeviceSettings,
}

#[derive(Serialize)]
pub(crate) struct DataRestoreOutput {
    pub(crate) settings: DataBackupDeviceSettings,
    pub(crate) cleanup_warning: Option<String>,
}

pub(crate) struct PendingDataRestore {
    pub(crate) restore_token: String,
    pub(crate) staging_data_root: PathBuf,
    pub(crate) events: Vec<String>,
    pub(crate) settings: DataBackupDeviceSettings,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RawExtraInput {
    pub(crate) key: String,
    pub(crate) value: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ApplicantInput {
    pub(crate) name: Option<String>,
    pub(crate) x_id: String,
    pub(crate) vrc_url: Option<String>,
    pub(crate) casts: Vec<String>,
    pub(crate) cast_ids: Vec<Option<i64>>,
    pub(crate) preference_mode: String,
    pub(crate) is_guaranteed: bool,
    pub(crate) raw_extra: Vec<RawExtraInput>,
}

#[derive(Deserialize)]
pub(crate) struct ApplicantCastPreferencesInput {
    pub(crate) cast_ids: Vec<Option<i64>>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SessionWorkflowStateInput {
    pub(crate) matching_type_code: String,
    pub(crate) lottery_count: i64,
    pub(crate) rotation_count: i64,
    pub(crate) total_tables: i64,
    pub(crate) users_per_table: i64,
    pub(crate) casts_per_rotation: i64,
    pub(crate) reserve_same_day_slots: bool,
    pub(crate) same_day_slot_count: i64,
    pub(crate) same_day_slot_unit: String,
}

#[derive(Deserialize)]
pub(crate) struct NgUserInput {
    pub(crate) username: Option<String>,
    #[serde(rename = "accountId")]
    pub(crate) account_id: Option<String>,
    pub(crate) notes: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct CastInput {
    pub(crate) name: String,
    pub(crate) is_present: bool,
    pub(crate) contact_urls: Vec<String>,
    pub(crate) ng_entries: Vec<NgUserInput>,
    pub(crate) aliases: Vec<String>,
    pub(crate) group_name: Option<String>,
    pub(crate) photo_data_url: Option<String>,
    pub(crate) memo: Option<String>,
}

/**
 * 部分更新では「変更しない」と「NULLまたは空配列へ更新する」を区別する必要がある。
 * update_* がfalseの項目は既存値を維持し、trueの項目だけ対応する値を適用する。
 */
#[derive(Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub(crate) struct CastPatchInput {
    pub(crate) update_is_present: bool,
    pub(crate) is_present: bool,
    pub(crate) update_group_name: bool,
    pub(crate) group_name: Option<String>,
    pub(crate) update_photo_data_url: bool,
    pub(crate) photo_data_url: Option<String>,
    pub(crate) update_memo: bool,
    pub(crate) memo: Option<String>,
    pub(crate) update_contact_urls: bool,
    pub(crate) contact_urls: Vec<String>,
    pub(crate) update_ng_entries: bool,
    pub(crate) ng_entries: Vec<NgUserInput>,
    pub(crate) update_aliases: bool,
    pub(crate) aliases: Vec<String>,
}

/** metaの部分更新で「変更しない」とNULLへの更新を区別する。 */
#[derive(Deserialize)]
pub(crate) struct EventMetaPatchInput {
    pub(crate) update_notes: bool,
    pub(crate) notes: Option<String>,
    pub(crate) update_photo_data_url: bool,
    pub(crate) photo_data_url: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct EventMetaOutput {
    pub(crate) notes: Option<String>,
    pub(crate) photo_data_url: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct SharedCastNameRowOutput {
    pub(crate) id: i64,
    pub(crate) name: String,
}

#[derive(Serialize)]
pub(crate) struct ApplicantRowOutput {
    pub(crate) id: i64,
    pub(crate) x_id: String,
    pub(crate) name: Option<String>,
    pub(crate) vrc_url: Option<String>,
    pub(crate) preference_mode: String,
    pub(crate) is_guaranteed: i64,
}

#[derive(Serialize)]
pub(crate) struct ApplicantCastPrefRowOutput {
    pub(crate) applicant_id: i64,
    pub(crate) preference_order: i64,
    pub(crate) cast_name: String,
    pub(crate) cast_id: Option<i64>,
}

#[derive(Serialize)]
pub(crate) struct ApplicantExtraRowOutput {
    pub(crate) applicant_id: i64,
    pub(crate) field_key: String,
    pub(crate) field_value: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct LoadApplicantsOutput {
    pub(crate) shared_casts: Vec<SharedCastNameRowOutput>,
    pub(crate) applicants: Vec<ApplicantRowOutput>,
    pub(crate) cast_prefs: Vec<ApplicantCastPrefRowOutput>,
    pub(crate) extras: Vec<ApplicantExtraRowOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CastAttendanceHistoryRowOutput {
    pub(crate) recorded_at: String,
    pub(crate) cast_name: String,
    pub(crate) attendance_count: i64,
}

#[derive(Serialize)]
pub(crate) struct CastRowOutput {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) group_name: Option<String>,
    pub(crate) is_attend: i64,
    pub(crate) photo_data_url: Option<String>,
    pub(crate) memo: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct CastAliasRowOutput {
    pub(crate) cast_id: i64,
    pub(crate) alias: String,
}

#[derive(Serialize)]
pub(crate) struct CastUrlRowOutput {
    pub(crate) cast_id: i64,
    pub(crate) url: String,
}

#[derive(Serialize)]
pub(crate) struct CastNgRowOutput {
    pub(crate) cast_id: i64,
    pub(crate) username: Option<String>,
    pub(crate) userid: Option<String>,
    pub(crate) notes: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct GetAllCastsOutput {
    pub(crate) casts: Vec<CastRowOutput>,
    pub(crate) aliases: Vec<CastAliasRowOutput>,
    pub(crate) urls: Vec<CastUrlRowOutput>,
    pub(crate) ng_entries: Vec<CastNgRowOutput>,
}

#[derive(Serialize)]
pub(crate) struct CautionUserRowOutput {
    pub(crate) username: String,
    pub(crate) account_id: String,
    pub(crate) notes: Option<String>,
    pub(crate) ng_cast_count: i64,
    pub(crate) registered_at: String,
}

#[derive(Deserialize)]
pub(crate) struct CautionUserUpsertInput {
    pub(crate) username: String,
    pub(crate) account_id: String,
    pub(crate) update_notes: bool,
    pub(crate) notes: Option<String>,
    pub(crate) update_ng_cast_count: bool,
    pub(crate) ng_cast_count: i64,
    pub(crate) registered_at: String,
}

#[derive(Serialize)]
pub(crate) struct LotteryResultRowOutput {
    pub(crate) is_guaranteed: i64,
    pub(crate) x_id: String,
}

#[derive(Serialize)]
pub(crate) struct SessionWorkflowRowOutput {
    pub(crate) matching_type_code: String,
    pub(crate) lottery_count: i64,
    pub(crate) rotation_count: i64,
    pub(crate) total_tables: i64,
    pub(crate) users_per_table: i64,
    pub(crate) casts_per_rotation: i64,
    pub(crate) reserve_same_day_slots: i64,
    pub(crate) same_day_slot_count: i64,
    pub(crate) same_day_slot_unit: String,
    pub(crate) condition_revision: i64,
    pub(crate) is_lottery_result_current: i64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LotteryResultInput {
    pub(crate) x_id: String,
    pub(crate) is_guaranteed: bool,
}

/** 保存済み抽選だけで新しい作業セッションを再構築できる固定スナップショット。 */
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SavedLotterySnapshot {
    pub(crate) applicants: Vec<ApplicantInput>,
    pub(crate) workflow: SessionWorkflowStateInput,
    pub(crate) winners: Vec<LotteryResultInput>,
}

/** イベント共有DBに保存した抽選結果の見出し。 */
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EventSavedLotteryResultSummary {
    pub(crate) saved_result_id: i64,
    pub(crate) label: String,
    pub(crate) matching_type_code: String,
    pub(crate) lottery_count: i64,
    pub(crate) guaranteed_count: i64,
    pub(crate) winner_count: i64,
    pub(crate) created_at: String,
}

/** イベント共有DBに保存したマッチング結果の見出し。 */
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EventSavedMatchingResultSummary {
    pub(crate) saved_result_id: i64,
    pub(crate) label: String,
    pub(crate) matching_type_code: String,
    pub(crate) winner_count: i64,
    pub(crate) created_at: String,
}

/** 履歴詳細で表示する固定スナップショット。 */
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EventSavedMatchingResultDetail {
    pub(crate) saved_result_id: i64,
    pub(crate) label: String,
    pub(crate) matching_type_code: String,
    pub(crate) winner_count: i64,
    pub(crate) created_at: String,
    pub(crate) snapshot: serde_json::Value,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotUserInput {
    pub(crate) name: String,
    pub(crate) x_id: String,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotNgEntryInput {
    #[serde(deserialize_with = "deserialize_required_nullable")]
    pub(crate) username: Option<String>,
    #[serde(deserialize_with = "deserialize_required_nullable")]
    pub(crate) account_id: Option<String>,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotCastInput {
    pub(crate) id: i64,
    pub(crate) name: String,
    pub(crate) is_present: bool,
    pub(crate) ng_entries: Vec<MatchingSnapshotNgEntryInput>,
}

pub(crate) fn deserialize_required_nullable<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotAssignmentInput {
    pub(crate) cast_id: i64,
    pub(crate) rank: i64,
    pub(crate) rotation_index: i64,
    pub(crate) score: f64,
    pub(crate) is_ng_warning: bool,
    #[serde(deserialize_with = "deserialize_required_nullable")]
    pub(crate) ng_reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotApplicantInput {
    pub(crate) user: MatchingSnapshotUserInput,
    pub(crate) matches: Vec<MatchingSnapshotAssignmentInput>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotTableSlotInput {
    pub(crate) table_index: i64,
    #[serde(deserialize_with = "deserialize_required_nullable")]
    pub(crate) user: Option<MatchingSnapshotUserInput>,
    pub(crate) matches: Vec<MatchingSnapshotAssignmentInput>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingSnapshotScoreSummaryInput {
    pub(crate) total_score: f64,
    pub(crate) average_score: f64,
    pub(crate) first_choice_count: i64,
    pub(crate) second_choice_count: i64,
    pub(crate) third_choice_count: i64,
    pub(crate) flat_preference_count: i64,
    pub(crate) unpreferred_count: i64,
    pub(crate) ng_warning_count: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MatchingResultSnapshotInput {
    pub(crate) casts: Vec<MatchingSnapshotCastInput>,
    pub(crate) applicants: Vec<MatchingSnapshotApplicantInput>,
    pub(crate) table_slots: Vec<MatchingSnapshotTableSlotInput>,
    pub(crate) score_summary: MatchingSnapshotScoreSummaryInput,
}

#[allow(clippy::struct_field_names)]
pub(crate) struct ValidatedLotteryResultCounts {
    pub(crate) lottery_count: i64,
    pub(crate) guaranteed_count: i64,
    pub(crate) winner_count: i64,
}

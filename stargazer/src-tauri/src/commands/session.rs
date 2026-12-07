// 作業セッション管理・応募者操作・抽選結果およびマッチング結果保存の Tauri コマンド。

use crate::db::session_store::{
    delete_applicant_in_connection, persist_applicants_in_connection, persist_session_workflow_state_in_connection, replace_applicant_guarantees_in_connection, resolve_applicant_cast_preferences,
    update_applicant_cast_preferences_in_connection, validate_session_workflow_state,
};
use crate::db::{
    create_initialized_directory_atomically, open_event_shared_db, open_session_db, open_session_read_only_db, open_session_write_connection, open_shared_write_connection, reject_session_with_saved_result, sqlite_error,
    write_session_in_progress_marker, SESSION_REQUIRED_TABLES, SESSION_SCHEMA, SESSION_SCHEMA_QUERIES,
};
use crate::logic::lottery_matching::{read_validated_saved_lottery_result, replace_lottery_results_in_connection, save_lottery_result_in_connections, save_matching_result_in_connections};
use crate::messages;
use crate::models::{
    ApplicantCastPrefRowOutput, ApplicantCastPreferencesInput, ApplicantExtraRowOutput, ApplicantInput, ApplicantRowOutput, LoadApplicantsOutput, LotteryResultInput, LotteryResultRowOutput, SessionWorkflowRowOutput,
    SessionWorkflowStateInput, SharedCastNameRowOutput,
};
use crate::platform::paths::{
    discard_session_directory, ensure_no_work_session, lock_work_session_lifecycle, now_local_timestamp, session_dir, session_in_progress_marker_path, validate_event_name, validate_timestamp, with_event_db_lock,
    STARTUP_SESSION_CLEANUP_ERROR,
};
use rusqlite::OptionalExtension;
use std::path::Path;

/** 起動時に前回の作業セッションを完全削除できなかった場合だけ、再起動案内と原因を返す。 */
#[tauri::command]
pub(crate) fn get_startup_session_cleanup_error() -> Option<String> {
    STARTUP_SESSION_CLEANUP_ERROR.get().and_then(|error| error.as_ref()).map(|error| messages::get_startup_session_cleanup_error::session_begin_failed(&error))
}

/** 接続を閉じた現在の作業セッションだけを、イベント共有結果へ影響させず破棄する。 */
#[tauri::command]
pub(crate) fn discard_session(event_name: String, timestamp: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    validate_timestamp(&timestamp)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    with_event_db_lock(&event_name, || {
        let directory = session_dir(&event_name, &timestamp);
        if !directory.exists() {
            return Ok(());
        }
        if !session_in_progress_marker_path(&event_name, &timestamp).is_file() {
            return Err(messages::discard_session::SESSION_MISSING.to_string());
        }
        let (_, conn) = open_session_read_only_db(&event_name, &timestamp)?;
        drop(conn);
        discard_session_directory(&directory, &timestamp)
    })
}

/** 応募データ保存まで成功した一件だけを、現在の作業セッションとして公開する。 */
#[tauri::command]
pub(crate) fn create_import_session_atomic(event_name: String, users: Vec<ApplicantInput>) -> Result<String, String> {
    validate_event_name(&event_name)?;
    if users.is_empty() {
        return Err(messages::create_import_session_atomic::APPLICANT_MISSING.to_string());
    }
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    with_event_db_lock(&event_name, || open_event_shared_db(&event_name).map(|_| ()))?;
    ensure_no_work_session()?;
    let timestamp = now_local_timestamp();
    validate_timestamp(&timestamp)?;
    let final_dir = session_dir(&event_name, &timestamp);
    let relative_db_path = Path::new("db").join("stargazer.db");
    create_initialized_directory_atomically(&final_dir, &relative_db_path, SESSION_SCHEMA, messages::create_import_session_atomic::SESSION_TEXT, SESSION_REQUIRED_TABLES, SESSION_SCHEMA_QUERIES, |conn| {
        persist_applicants_in_connection(conn, &users).map_err(|e| sqlite_error(messages::create_import_session_atomic::APPLICANT_SAVE_FAILED, e))?;
        write_session_in_progress_marker(conn)
    })?;
    Ok(timestamp)
}

/** 保存済み抽選の自己完結スナップショットから、後続マッチング用セッションを作成する。 */
#[tauri::command]
pub(crate) fn create_session_from_saved_lottery_atomic(event_name: String, saved_result_id: i64) -> Result<String, String> {
    validate_event_name(&event_name)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    let (snapshot, _) = with_event_db_lock(&event_name, || {
        let (_, shared_conn) = open_event_shared_db(&event_name)?;
        read_validated_saved_lottery_result(&shared_conn, saved_result_id)
    })?;
    ensure_no_work_session()?;
    let timestamp = now_local_timestamp();
    validate_timestamp(&timestamp)?;
    let final_dir = session_dir(&event_name, &timestamp);
    let relative_db_path = Path::new("db").join("stargazer.db");
    create_initialized_directory_atomically(&final_dir, &relative_db_path, SESSION_SCHEMA, messages::create_session_from_saved_lottery_atomic::SESSION_TEXT, SESSION_REQUIRED_TABLES, SESSION_SCHEMA_QUERIES, |conn| {
        persist_applicants_in_connection(conn, &snapshot.applicants).map_err(|e| sqlite_error(messages::create_session_from_saved_lottery_atomic::SAVE_LOTTERY_APPLICANT_RESTORE_FAILED, e))?;
        persist_session_workflow_state_in_connection(conn, &snapshot.workflow).map_err(|e| sqlite_error(messages::create_session_from_saved_lottery_atomic::SAVE_LOTTERY_RESTORE_FAILED, e))?;
        let condition_revision = conn
            .query_row("SELECT condition_revision FROM session_workflow_state WHERE id = 1", [], |row| row.get::<_, i64>(0))
            .map_err(|e| sqlite_error(messages::create_session_from_saved_lottery_atomic::RESTORE_LOTTERY_VERIFY_FAILED, e))?;
        replace_lottery_results_in_connection(conn, &snapshot.winners, condition_revision).map_err(|e| sqlite_error(messages::create_session_from_saved_lottery_atomic::SAVE_LOTTERY_WINNER_RESTORE_FAILED, e))?;
        conn.execute("UPDATE session_workflow_state SET is_lottery_read_only = 1 WHERE id = 1", []).map_err(|e| sqlite_error(messages::create_session_from_saved_lottery_atomic::RESTORE_LOTTERY_RESTORE_FAILED, e))?;
        write_session_in_progress_marker(conn)
    })?;
    Ok(timestamp)
}

/** 取込セッション DB が存在し現行 schema と一致することを検証する。 */
#[tauri::command]
pub(crate) fn verify_session_db(event_name: String, timestamp: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    validate_timestamp(&timestamp)?;
    with_event_db_lock(&event_name, || {
        let _ = open_session_db(&event_name, &timestamp)?;
        Ok(())
    })
}

/** 現在セッションの応募者・希望キャスト・追加列と、名前解決用の共有キャスト一覧を読み込む。 */
#[tauri::command]
pub(crate) fn load_applicants(event_name: String, timestamp: String) -> Result<LoadApplicantsOutput, String> {
    validate_event_name(&event_name)?;
    validate_timestamp(&timestamp)?;
    with_event_db_lock(&event_name, || {
        let (_, shared_conn) = open_event_shared_db(&event_name)?;
        let (_, session_conn) = open_session_db(&event_name, &timestamp)?;
        let read_err = |e| sqlite_error(messages::load_applicants::APPLICANT_READ_FAILED, e);

        let shared_casts = {
            let mut stmt = shared_conn.prepare("SELECT id, name FROM casts").map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(SharedCastNameRowOutput { id: row.get(0)?, name: row.get(1)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        let applicants = {
            let mut stmt = session_conn.prepare("SELECT id, x_id, name, vrc_url, preference_mode, is_guaranteed FROM applicants ORDER BY id").map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(ApplicantRowOutput { id: row.get(0)?, x_id: row.get(1)?, name: row.get(2)?, vrc_url: row.get(3)?, preference_mode: row.get(4)?, is_guaranteed: row.get(5)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        let cast_prefs = {
            let mut stmt = session_conn
                .prepare(
                    "SELECT applicant_id, preference_order, cast_name, cast_id
                     FROM applicant_casts
                     ORDER BY applicant_id, preference_order, id",
                )
                .map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(ApplicantCastPrefRowOutput { applicant_id: row.get(0)?, preference_order: row.get(1)?, cast_name: row.get(2)?, cast_id: row.get(3)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        let extras = {
            let mut stmt = session_conn
                .prepare(
                    "SELECT applicant_id, field_key, field_value
                     FROM applicant_extra
                     ORDER BY applicant_id, id",
                )
                .map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(ApplicantExtraRowOutput { applicant_id: row.get(0)?, field_key: row.get(1)?, field_value: row.get(2)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        Ok(LoadApplicantsOutput { shared_casts, applicants, cast_prefs, extras })
    })
}

/** 現在セッションの抽選結果を保存順で取得する。 */
#[tauri::command]
pub(crate) fn get_lottery_results(event_name: String, timestamp: String) -> Result<Vec<LotteryResultRowOutput>, String> {
    validate_event_name(&event_name)?;
    validate_timestamp(&timestamp)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_session_db(&event_name, &timestamp)?;
        let read_err = |e| sqlite_error(messages::get_lottery_results::LOTTERY_RESULT_READ_FAILED, e);
        let mut stmt = conn
            .prepare(
                "SELECT lr.is_guaranteed, a.x_id
                 FROM lottery_results lr
                 INNER JOIN applicants a ON a.id = lr.applicant_id
                 ORDER BY lr.id",
            )
            .map_err(read_err)?;
        let rows = stmt.query_map([], |row| Ok(LotteryResultRowOutput { is_guaranteed: row.get(0)?, x_id: row.get(1)? })).map_err(read_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)
    })
}

/** 現在セッションの条件と抽選結果鮮度を1行取得する。 */
#[tauri::command]
pub(crate) fn get_session_workflow_row(event_name: String, timestamp: String) -> Result<Option<SessionWorkflowRowOutput>, String> {
    validate_event_name(&event_name)?;
    validate_timestamp(&timestamp)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_session_db(&event_name, &timestamp)?;
        conn.query_row(
            "SELECT
               matching_type_code,
               lottery_count,
               rotation_count,
               total_tables,
               users_per_table,
               casts_per_rotation,
               reserve_same_day_slots,
               same_day_slot_count,
               same_day_slot_unit,
               condition_revision,
               CASE
                 WHEN EXISTS (SELECT 1 FROM lottery_results)
                  AND lottery_result_revision = condition_revision
                 THEN 1 ELSE 0
               END AS is_lottery_result_current
             FROM session_workflow_state
             WHERE id = 1",
            [],
            |row| {
                Ok(SessionWorkflowRowOutput {
                    matching_type_code: row.get(0)?,
                    lottery_count: row.get(1)?,
                    rotation_count: row.get(2)?,
                    total_tables: row.get(3)?,
                    users_per_table: row.get(4)?,
                    casts_per_rotation: row.get(5)?,
                    reserve_same_day_slots: row.get(6)?,
                    same_day_slot_count: row.get(7)?,
                    same_day_slot_unit: row.get(8)?,
                    condition_revision: row.get(9)?,
                    is_lottery_result_current: row.get(10)?,
                })
            },
        )
        .optional()
        .map_err(|e| sqlite_error(messages::get_session_workflow_row::WORKFLOW_READ_FAILED, e))
    })
}

/** 応募者一覧の全置換を Rust 側の単一 SQLite transaction で実行する。 */
#[tauri::command]
pub(crate) fn persist_applicants_atomic(event_name: String, timestamp: String, users: Vec<ApplicantInput>) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_session_write_connection(&event_name, &timestamp)?;
        reject_session_with_saved_result(&event_name, &conn)?;
        persist_applicants_in_connection(&mut conn, &users).map_err(|e| sqlite_error(messages::persist_applicants_atomic::APPLICANT_SAVE_FAILED, e))
    })
}

/** 応募者1件の希望キャストを現在の名簿から選び直して保存する。 */
#[tauri::command]
pub(crate) fn update_applicant_cast_preferences_atomic(event_name: String, timestamp: String, applicant_id: i64, preferences: ApplicantCastPreferencesInput) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let shared_conn = open_shared_write_connection(&event_name)?;
        let resolved_preferences = resolve_applicant_cast_preferences(&shared_conn, &preferences).map_err(|e| sqlite_error(messages::update_applicant_cast_preferences_atomic::CAST_VERIFY_FAILED, e))?;
        drop(shared_conn);

        let mut session_conn = open_session_write_connection(&event_name, &timestamp)?;
        reject_session_with_saved_result(&event_name, &session_conn)?;
        update_applicant_cast_preferences_in_connection(&mut session_conn, applicant_id, &resolved_preferences).map_err(|e| sqlite_error(messages::update_applicant_cast_preferences_atomic::CAST_SAVE_FAILED, e))
    })
}

/** 応募者1件を安定IDで削除し、残りの応募者は置換しない。 */
#[tauri::command]
pub(crate) fn delete_applicant_atomic(event_name: String, timestamp: String, applicant_id: i64) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_session_write_connection(&event_name, &timestamp)?;
        reject_session_with_saved_result(&event_name, &conn)?;
        delete_applicant_in_connection(&mut conn, applicant_id).map_err(|e| sqlite_error(messages::delete_applicant_atomic::APPLICANT_DELETE_FAILED, e))
    })
}

/** 現在セッションの抽選・マッチング条件を保存する。 */
#[tauri::command]
pub(crate) fn persist_session_workflow_state_atomic(event_name: String, timestamp: String, state: SessionWorkflowStateInput) -> Result<(), String> {
    validate_event_name(&event_name)?;
    validate_session_workflow_state(&state)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_session_write_connection(&event_name, &timestamp)?;
        reject_session_with_saved_result(&event_name, &conn)?;
        persist_session_workflow_state_in_connection(&mut conn, &state).map_err(|e| sqlite_error(messages::persist_session_workflow_state_atomic::LOTTERY_MATCHING_SAVE_FAILED, e))
    })
}

/** 現在セッションの確定当選者選択を保存する。 */
#[tauri::command]
pub(crate) fn replace_applicant_guarantees_atomic(event_name: String, timestamp: String, guaranteed_x_ids: Vec<String>) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_session_write_connection(&event_name, &timestamp)?;
        reject_session_with_saved_result(&event_name, &conn)?;
        replace_applicant_guarantees_in_connection(&mut conn, &guaranteed_x_ids).map_err(|e| sqlite_error(messages::replace_applicant_guarantees_atomic::WINNER_SAVE_FAILED, e))
    })
}

/** 現在セッションの抽選結果全置換を Rust 側の単一 SQLite transaction で実行する。 */
#[tauri::command]
pub(crate) fn replace_lottery_results_atomic(event_name: String, timestamp: String, rows: Vec<LotteryResultInput>, expected_condition_revision: i64) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_session_write_connection(&event_name, &timestamp)?;
        reject_session_with_saved_result(&event_name, &conn)?;
        replace_lottery_results_in_connection(&mut conn, &rows, expected_condition_revision).map_err(|e| sqlite_error(messages::replace_lottery_results_atomic::LOTTERY_RESULT_SAVE_FAILED, e))
    })
}

/** 現在の抽選結果をイベント共有DBへ保存し、保存結果IDを返す。 */
#[tauri::command]
pub(crate) fn save_lottery_result_atomic(event_name: String, timestamp: String, label: String) -> Result<i64, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut session_conn = open_session_write_connection(&event_name, &timestamp)?;
        let mut shared_conn = open_shared_write_connection(&event_name)?;
        save_lottery_result_in_connections(&mut session_conn, &mut shared_conn, &label)
    })
}

/** 現在表示しているマッチング結果をイベント共有DBへ固定結果として保存する。 */
#[tauri::command]
pub(crate) fn save_matching_result_atomic(event_name: String, timestamp: String, label: String, matching_type_code: String, winner_count: i64, snapshot: serde_json::Value) -> Result<i64, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut session_conn = open_session_write_connection(&event_name, &timestamp)?;
        let mut shared_conn = open_shared_write_connection(&event_name)?;
        save_matching_result_in_connections(&mut session_conn, &mut shared_conn, &label, &matching_type_code, winner_count, &snapshot)
    })
}

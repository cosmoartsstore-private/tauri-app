// イベント管理・キャスト管理・出席管理・要注意人物・保存済み結果参照の Tauri コマンド。

use crate::db::session_store::{delete_cast_in_connection, insert_cast_in_connection, parse_x_username, record_cast_attendance_in_connection, rename_cast_in_connection, update_cast_fields_in_connection};
use crate::db::{create_event_shared_db, open_event_shared_db, open_event_shared_read_only_db, open_shared_write_connection, read_event_meta_value, sqlite_error};
use crate::logic::lottery_matching::{read_validated_matching_snapshot, read_validated_saved_lottery_result};
use crate::messages;
use crate::models::{
    CastAliasRowOutput, CastAttendanceHistoryRowOutput, CastInput, CastNgRowOutput, CastPatchInput, CastRowOutput, CastUrlRowOutput, CautionUserRowOutput, CautionUserUpsertInput, EventMetaOutput, EventMetaPatchInput,
    EventSavedLotteryResultSummary, EventSavedMatchingResultDetail, EventSavedMatchingResultSummary, GetAllCastsOutput,
};
use crate::platform::paths::{ensure_event_name_is_unique_ignoring_ascii_case, event_dir, list_event_names_at, lock_work_session_lifecycle, resolve_data_root, validate_event_name, with_event_db_lock};
use rusqlite::OptionalExtension;

#[tauri::command]
pub(crate) fn list_events() -> Result<Vec<String>, String> {
    list_event_names_at(&resolve_data_root()).map_err(|e| messages::list_events::event_failed(&e))
}

/** イベント共有 DB が存在し現行 schema と一致することを検証する。 */
#[tauri::command]
pub(crate) fn verify_event_shared_db(event_name: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let _ = open_event_shared_db(&event_name)?;
        Ok(())
    })
}

/** イベント共有DBから、内部整合を確認できた保存済み抽選結果を取得する。 */
#[tauri::command]
pub(crate) fn list_event_saved_lottery_results(event_name: String) -> Result<Vec<EventSavedLotteryResultSummary>, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let result_ids = {
            let mut stmt = conn
                .prepare(
                    "SELECT id FROM saved_results
                     WHERE result_type = 'lottery'
                     ORDER BY created_at DESC, id DESC",
                )
                .map_err(|e| sqlite_error(messages::list_event_saved_lottery_results::SAVED_LOTTERY_RESULT_READ_FAILED, e))?;
            let values = stmt
                .query_map([], |row| row.get::<_, i64>(0))
                .map_err(|e| sqlite_error(messages::list_event_saved_lottery_results::SAVED_LOTTERY_RESULT_READ_FAILED, e))?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| sqlite_error(messages::list_event_saved_lottery_results::SAVED_LOTTERY_RESULT_READ_FAILED, e))?;
            values
        };
        result_ids.into_iter().map(|saved_result_id| read_validated_saved_lottery_result(&conn, saved_result_id).map(|(_, summary)| summary)).collect()
    })
}

/** イベント共有DBから、内部整合を確認できた保存済みマッチング結果を取得する。 */
#[tauri::command]
pub(crate) fn list_event_saved_matching_results(event_name: String) -> Result<Vec<EventSavedMatchingResultSummary>, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let rows = {
            let mut stmt = conn
                .prepare(
                    "SELECT id, label, matching_type_code, winner_count, created_at, snapshot_json
                     FROM saved_results
                     WHERE result_type = 'matching'
                     ORDER BY created_at DESC, id DESC",
                )
                .map_err(|e| sqlite_error(messages::list_event_saved_matching_results::SAVED_MATCHING_RESULT_READ_FAILED, e))?;
            let values = stmt
                .query_map([], |row| Ok((EventSavedMatchingResultSummary { saved_result_id: row.get(0)?, label: row.get(1)?, matching_type_code: row.get(2)?, winner_count: row.get(3)?, created_at: row.get(4)? }, row.get::<_, String>(5)?)))
                .map_err(|e| sqlite_error(messages::list_event_saved_matching_results::SAVED_MATCHING_RESULT_READ_FAILED, e))?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| sqlite_error(messages::list_event_saved_matching_results::SAVED_MATCHING_RESULT_READ_FAILED, e))?;
            values
        };
        rows.into_iter().map(|(summary, snapshot_json)| read_validated_matching_snapshot(&summary.matching_type_code, summary.winner_count, &snapshot_json).map(|_| summary)).collect()
    })
}

/** 保存済みマッチング結果1件を、現在の作業セッションから独立して取得する。 */
#[tauri::command]
pub(crate) fn get_event_saved_matching_result(event_name: String, saved_result_id: i64) -> Result<EventSavedMatchingResultDetail, String> {
    validate_event_name(&event_name)?;
    if saved_result_id <= 0 {
        return Err(messages::get_event_saved_matching_result::SAVE_MATCHING_RESULT_SAVE_FAILED.to_string());
    }
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let row = conn
            .query_row(
                "SELECT label, matching_type_code, winner_count, snapshot_json, created_at
                 FROM saved_results
                 WHERE id = ?1 AND result_type = 'matching'",
                [saved_result_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?, row.get::<_, String>(3)?, row.get::<_, String>(4)?)),
            )
            .optional()
            .map_err(|e| sqlite_error(messages::get_event_saved_matching_result::SAVED_MATCHING_RESULT_READ_FAILED, e))?
            .ok_or_else(|| messages::get_event_saved_matching_result::SAVE_MATCHING_RESULT_MISSING.to_string())?;
        let snapshot = read_validated_matching_snapshot(&row.1, row.2, &row.3)?;
        Ok(EventSavedMatchingResultDetail { saved_result_id, label: row.0, matching_type_code: row.1, winner_count: row.2, created_at: row.4, snapshot })
    })
}

/** 現在イベントのキャスト出席履歴を現在のキャスト名で読み込む。 */
#[tauri::command]
pub(crate) fn get_cast_attendance_history(event_name: String) -> Result<Vec<CastAttendanceHistoryRowOutput>, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let read_err = |e| sqlite_error(messages::get_cast_attendance_history::ATTENDANCE_READ_FAILED, e);
        let mut stmt = conn
            .prepare(
                "SELECT MAX(ca.recorded_at) AS recorded_at,
                        c.name AS cast_name,
                        COUNT(*) AS attendance_count
                 FROM cast_attendance ca
                 JOIN casts c ON c.id = ca.cast_id
                 GROUP BY DATE(ca.recorded_at), c.id, c.name
                 ORDER BY recorded_at DESC, c.name",
            )
            .map_err(read_err)?;
        let rows = stmt.query_map([], |row| Ok(CastAttendanceHistoryRowOutput { recorded_at: row.get(0)?, cast_name: row.get(1)?, attendance_count: row.get(2)? })).map_err(read_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)
    })
}

/** 出席者が0人の日を含む、保存済みの記録日を新しい順で返す。 */
#[tauri::command]
pub(crate) fn get_cast_attendance_record_dates(event_name: String) -> Result<Vec<String>, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let read_err = |e| sqlite_error(messages::get_cast_attendance_record_dates::ATTENDANCE_DATES_READ_FAILED, e);
        let mut stmt = conn.prepare("SELECT recorded_at FROM attendance_record_dates ORDER BY recorded_at DESC").map_err(read_err)?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0)).map_err(read_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)
    })
}

/** 指定日付の出席記録が存在するかを返す。 */
#[tauri::command]
pub(crate) fn has_cast_attendance_for_date(event_name: String, date: String) -> Result<bool, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let exists = conn
            .query_row("SELECT EXISTS(SELECT 1 FROM attendance_record_dates WHERE recorded_at = ?1)", [&date], |row| row.get::<_, i64>(0))
            .map_err(|e| sqlite_error(messages::has_cast_attendance_for_date::ATTENDANCE_VERIFY_FAILED, e))?;
        Ok(exists > 0)
    })
}

/** 現在イベントのキャスト一覧と別名義・連絡先・NGを単一接続から読み込む。 */
#[tauri::command]
pub(crate) fn get_all_casts(event_name: String) -> Result<GetAllCastsOutput, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let read_err = |e| sqlite_error(messages::get_all_casts::CAST_READ_FAILED, e);

        let casts = {
            let mut stmt = conn.prepare("SELECT id, name, group_name, is_attend, photo_data_url, memo FROM casts ORDER BY id").map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(CastRowOutput { id: row.get(0)?, name: row.get(1)?, group_name: row.get(2)?, is_attend: row.get(3)?, photo_data_url: row.get(4)?, memo: row.get(5)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        let aliases = {
            let mut stmt = conn.prepare("SELECT cast_id, alias FROM cast_aliases ORDER BY cast_id, id").map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(CastAliasRowOutput { cast_id: row.get(0)?, alias: row.get(1)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        let urls = {
            let mut stmt = conn.prepare("SELECT cast_id, url FROM cast_urls ORDER BY cast_id, id").map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(CastUrlRowOutput { cast_id: row.get(0)?, url: row.get(1)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        let ng_entries = {
            let mut stmt = conn.prepare("SELECT cast_id, username, userid, notes FROM cast_ng_entries ORDER BY cast_id, id").map_err(read_err)?;
            let rows = stmt.query_map([], |row| Ok(CastNgRowOutput { cast_id: row.get(0)?, username: row.get(1)?, userid: row.get(2)?, notes: row.get(3)? })).map_err(read_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)?
        };
        Ok(GetAllCastsOutput { casts, aliases, urls, ng_entries })
    })
}

/** 共有DBに保存された要注意人物を新しい登録順で返す。 */
#[tauri::command]
pub(crate) fn get_all_caution_users(event_name: String) -> Result<Vec<CautionUserRowOutput>, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        let read_err = |e| sqlite_error(messages::get_all_caution_users::CAUTION_USER_READ_FAILED, e);
        let mut stmt = conn
            .prepare(
                "SELECT username, account_id, notes, ng_cast_count, registered_at
                 FROM caution_users
                 ORDER BY registered_at DESC",
            )
            .map_err(read_err)?;
        let rows = stmt.query_map([], |row| Ok(CautionUserRowOutput { username: row.get(0)?, account_id: row.get(1)?, notes: row.get(2)?, ng_cast_count: row.get(3)?, registered_at: row.get(4)? })).map_err(read_err)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(read_err)
    })
}

/** 共有DBへ要注意人物を保存し、同じXユーザー名があれば未指定項目を保って更新する。 */
#[tauri::command]
pub(crate) fn upsert_caution_user_atomic(event_name: String, user: CautionUserUpsertInput) -> Result<(), String> {
    validate_event_name(&event_name)?;
    let account_id = parse_x_username(&user.account_id).ok_or_else(|| messages::upsert_caution_user_atomic::INVALID_X_ID.to_string())?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        let save_err = |e| sqlite_error(messages::upsert_caution_user_atomic::CAUTION_USER_SAVE_FAILED, e);
        let tx = conn.transaction().map_err(save_err)?;
        let matches = {
            let mut stmt = tx.prepare("SELECT account_id FROM caution_users WHERE LOWER(LTRIM(TRIM(account_id), '@')) = LOWER(?1)").map_err(save_err)?;
            let rows = stmt.query_map([account_id], |row| row.get::<_, String>(0)).map_err(save_err)?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(save_err)?
        };
        match matches.as_slice() {
            [] => {
                tx.execute(
                    "INSERT INTO caution_users (username, account_id, notes, ng_cast_count, registered_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    rusqlite::params![&user.username, account_id, user.notes.as_deref(), user.ng_cast_count, &user.registered_at],
                )
                .map_err(save_err)?;
            }
            [existing_account_id] => {
                tx.execute(
                    "UPDATE caution_users
                     SET username = ?1,
                         account_id = ?2,
                         notes = CASE WHEN ?3 THEN ?4 ELSE notes END,
                         ng_cast_count = CASE WHEN ?5 THEN ?6 ELSE ng_cast_count END
                     WHERE account_id = ?7",
                    rusqlite::params![&user.username, account_id, i32::from(user.update_notes), user.notes.as_deref(), i32::from(user.update_ng_cast_count), user.ng_cast_count, existing_account_id],
                )
                .map_err(save_err)?;
            }
            _ => return Err(format!("{}: {}", messages::upsert_caution_user_atomic::CAUTION_USER_SAVE_FAILED, messages::upsert_caution_user_atomic::DUPLICATE_X_ID)),
        }
        tx.commit().map_err(save_err)
    })
}

/** 先頭の @ と大文字小文字を除いて `account_id` が一致する要注意人物を削除する。 */
#[tauri::command]
pub(crate) fn delete_caution_user_atomic(event_name: String, account_id: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    let username = parse_x_username(&account_id).ok_or_else(|| messages::delete_caution_user_atomic::INVALID_X_ID.to_string())?;
    with_event_db_lock(&event_name, || {
        let conn = open_shared_write_connection(&event_name)?;
        conn.execute("DELETE FROM caution_users WHERE LOWER(LTRIM(TRIM(account_id), '@')) = LOWER(?1)", [username]).map(|_| ()).map_err(|e| sqlite_error(messages::delete_caution_user_atomic::CAUTION_USER_DELETE_FAILED, e))
    })
}

/** 指定keyのイベント設定値を取得する。未保存の場合はNoneを返す。 */
#[tauri::command]
pub(crate) fn get_event_setting(event_name: String, key: String) -> Result<Option<String>, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [&key], |row| row.get::<_, String>(0)).optional().map_err(|e| sqlite_error(messages::get_event_setting::SETTING_READ_FAILED, e))
    })
}

/** 指定keyのイベント設定値を保存し、既存値があれば置き換える。 */
#[tauri::command]
pub(crate) fn set_event_setting_atomic(event_name: String, key: String, value: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let conn = open_shared_write_connection(&event_name)?;
        conn.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", rusqlite::params![&key, &value])
            .map(|_| ())
            .map_err(|e| sqlite_error(messages::set_event_setting_atomic::SETTING_SAVE_FAILED, e))
    })
}

/** キャスト追加を Rust 側の単一 SQLite transaction で実行し、作成 ID を返す。 */
#[tauri::command]
pub(crate) fn insert_cast_atomic(event_name: String, cast: CastInput) -> Result<i64, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        insert_cast_in_connection(&mut conn, &cast).map_err(|e| sqlite_error(messages::insert_cast_atomic::CAST_FAILED, e))
    })
}

/** キャスト部分更新を Rust 側の単一 SQLite transaction で実行する。 */
#[tauri::command]
pub(crate) fn update_cast_fields_atomic(event_name: String, cast_id: i64, patch: CastPatchInput) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        update_cast_fields_in_connection(&mut conn, cast_id, &patch).map_err(|e| sqlite_error(messages::update_cast_fields_atomic::CAST_UPDATE_FAILED, e))
    })
}

/** 全キャストの出席状態を単一SQLで更新する。 */
#[tauri::command]
pub(crate) fn set_all_cast_presence_atomic(event_name: String, is_present: bool) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let conn = open_shared_write_connection(&event_name)?;
        conn.execute("UPDATE casts SET is_attend = ?1", [i32::from(is_present)]).map(|_| ()).map_err(|e| sqlite_error(messages::set_all_cast_presence_atomic::CAST_UPDATE_FAILED, e))
    })
}

/** キャスト名変更を Rust 側で実行する。 */
#[tauri::command]
pub(crate) fn rename_cast_atomic(event_name: String, cast_id: i64, new_name: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        rename_cast_in_connection(&mut conn, cast_id, &new_name).map_err(|e| sqlite_error(messages::rename_cast_atomic::CAST_FAILED, e))
    })
}

/** キャスト削除を Rust 側の単一 SQLite transaction で実行する。 */
#[tauri::command]
pub(crate) fn delete_cast_atomic(event_name: String, cast_id: i64) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        delete_cast_in_connection(&mut conn, cast_id).map_err(|e| sqlite_error(messages::delete_cast_atomic::CAST_DELETE_FAILED, e))
    })
}

/** 指定日のキャスト出席記録を Rust 側の単一 SQLite transaction で保存する。 */
#[tauri::command]
pub(crate) fn record_cast_attendance_atomic(event_name: String, present_cast_ids: Vec<i64>, recorded_at: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        record_cast_attendance_in_connection(&mut conn, &present_cast_ids, &recorded_at).map_err(|e| sqlite_error(messages::record_cast_attendance_atomic::CAST_SAVE_FAILED, e))
    })
}

/** 現在イベントの写真と説明メモを共有DBから取得する。 */
#[tauri::command]
pub(crate) fn get_event_meta(event_name: String) -> Result<EventMetaOutput, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_db(&event_name)?;
        Ok(EventMetaOutput {
            notes: read_event_meta_value(&conn, "notes").map_err(|e| sqlite_error(messages::get_event_meta_read_only::EVENT_FAILED, e))?,
            photo_data_url: read_event_meta_value(&conn, "photo_data_url").map_err(|e| sqlite_error(messages::get_event_meta_read_only::EVENT_PHOTO_READ_FAILED, e))?,
        })
    })
}

/** 選択イベントの写真と説明メモを、使用中のDB接続とは分離して読み取る。 */
#[tauri::command]
pub(crate) fn get_event_meta_read_only(event_name: String) -> Result<EventMetaOutput, String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let (_, conn) = open_event_shared_read_only_db(&event_name)?;
        Ok(EventMetaOutput {
            notes: read_event_meta_value(&conn, "notes").map_err(|e| sqlite_error(messages::get_event_meta_read_only::EVENT_FAILED, e))?,
            photo_data_url: read_event_meta_value(&conn, "photo_data_url").map_err(|e| sqlite_error(messages::get_event_meta_read_only::EVENT_PHOTO_READ_FAILED, e))?,
        })
    })
}

/** イベント写真と説明メモの指定項目を単一transactionで保存する。 */
#[tauri::command]
pub(crate) fn set_event_meta_atomic(event_name: String, patch: EventMetaPatchInput) -> Result<(), String> {
    validate_event_name(&event_name)?;
    with_event_db_lock(&event_name, || {
        let mut conn = open_shared_write_connection(&event_name)?;
        let tx = conn.transaction().map_err(|e| sqlite_error(messages::set_event_meta_atomic::EVENT_SAVE_BEGIN_FAILED, e))?;
        if patch.update_notes {
            tx.execute(
                "INSERT INTO meta (key, value) VALUES ('notes', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [patch.notes.as_deref()],
            )
            .map_err(|e| sqlite_error(messages::set_event_meta_atomic::EVENT_SAVE_FAILED, e))?;
        }
        if patch.update_photo_data_url {
            tx.execute(
                "INSERT INTO meta (key, value) VALUES ('photo_data_url', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [patch.photo_data_url.as_deref()],
            )
            .map_err(|e| sqlite_error(messages::set_event_meta_atomic::EVENT_PHOTO_SAVE_FAILED, e))?;
        }
        tx.commit().map_err(|e| sqlite_error(messages::set_event_meta_atomic::EVENT_SAVE_COMMIT_FAILED, e))
    })
}

#[tauri::command]
pub(crate) fn create_event(event_name: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    ensure_event_name_is_unique_ignoring_ascii_case(&resolve_data_root(), &event_name)?;
    // イベント作成時は共有DBだけを作る。取込セッションはTSV取込時に明示的に作成する。
    create_event_shared_db(&event_name)
}

#[tauri::command]
pub(crate) fn delete_event(event_name: String) -> Result<(), String> {
    validate_event_name(&event_name)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    with_event_db_lock(&event_name, || {
        let dir = event_dir(&event_name);
        if !dir.exists() {
            return Ok(());
        }
        std::fs::remove_dir_all(&dir).map_err(|e| messages::delete_event::delete_failed(&e))
    })
}

#[tauri::command]
pub(crate) fn rename_event(old_name: String, new_name: String) -> Result<(), String> {
    validate_event_name(&old_name)?;
    if old_name == new_name {
        return Ok(());
    }
    validate_event_name(&new_name)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    with_event_db_lock(&old_name, || {
        let old_dir = event_dir(&old_name);
        let new_dir = event_dir(&new_name);
        if !old_dir.exists() {
            return Err(messages::rename_event::event_missing(&old_name));
        }
        ensure_event_name_is_unique_ignoring_ascii_case(&resolve_data_root(), &new_name)?;
        if new_dir.exists() {
            return Err(messages::rename_event::event_text(&new_name));
        }
        std::fs::rename(&old_dir, &new_dir).map_err(|e| messages::rename_event::failed(&e))
    })
}

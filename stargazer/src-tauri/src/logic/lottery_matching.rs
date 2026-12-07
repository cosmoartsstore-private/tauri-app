// 抽選結果・マッチング結果スナップショットの整合検証と保存処理。

use crate::constants::SAVED_RESULT_LABEL_MAX_LENGTH;
use crate::db::session_store::{parse_x_username, reject_lottery_input_session_write, validate_applicant_inputs, validate_session_workflow_state, validate_unique_x_ids};
use crate::db::{read_session_token, session_has_saved_result, sqlite_error};
use crate::messages;
use crate::models::{
    ApplicantInput, EventSavedLotteryResultSummary, LotteryResultInput, MatchingResultSnapshotInput, MatchingSnapshotAssignmentInput, MatchingSnapshotCastInput, MatchingSnapshotNgEntryInput, RawExtraInput, SavedLotterySnapshot,
    SessionWorkflowStateInput, ValidatedLotteryResultCounts,
};
use crate::platform::paths::SUPPORTED_MATCHING_TYPE_CODES;
use rusqlite::OptionalExtension;
use std::collections::{HashMap, HashSet};

pub(crate) fn validate_expected_condition_revision(tx: &rusqlite::Transaction<'_>, expected_condition_revision: i64) -> rusqlite::Result<()> {
    let condition_revision: i64 = tx.query_row("SELECT condition_revision FROM session_workflow_state WHERE id = 1", [], |row| row.get(0))?;
    if condition_revision != expected_condition_revision {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(())
}

pub(crate) fn validate_lottery_result_inputs(rows: &[LotteryResultInput]) -> rusqlite::Result<()> {
    validate_unique_x_ids(rows.iter().map(|row| row.x_id.as_str()), messages::validate_lottery_result_inputs::LOTTERY_RESULT_TEXT)
}

/** 現在の応募者区分と抽選人数を正として、現行抽選結果の件数と保証区分を検証する。 */
pub(crate) fn validate_lottery_result_rows_against_workflow(conn: &rusqlite::Connection, rows: &[LotteryResultInput]) -> rusqlite::Result<ValidatedLotteryResultCounts> {
    validate_lottery_result_inputs(rows)?;
    validate_stored_applicant_x_ids(conn)?;

    let lottery_count: i64 = conn.query_row("SELECT lottery_count FROM session_workflow_state WHERE id = 1", [], |row| row.get(0))?;
    let (candidate_count, guaranteed_count, invalid_guarantee_count): (i64, i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(CASE WHEN is_guaranteed = 0 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN is_guaranteed = 1 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN is_guaranteed NOT IN (0, 1) THEN 1 ELSE 0 END), 0)
             FROM applicants",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    if lottery_count < 1 {
        return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::LOTTERY_INVALID.to_string()));
    }
    if invalid_guarantee_count != 0 {
        return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::APPLICANT_INVALID.to_string()));
    }
    if lottery_count > candidate_count {
        return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::lottery_limit_exceeded(&lottery_count, &candidate_count)));
    }

    let mut drawn_result_count = 0_i64;
    let mut guaranteed_result_count = 0_i64;
    {
        let mut stmt = conn.prepare(
            "SELECT is_guaranteed FROM applicants
             WHERE LOWER(LTRIM(TRIM(x_id), '@')) = LOWER(?1)",
        )?;
        for row in rows {
            let Some(username) = parse_x_username(&row.x_id) else {
                return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::winner_invalid(&row.x_id)));
            };
            let applicant_is_guaranteed =
                stmt.query_row([username], |result| result.get::<_, i64>(0)).optional()?.ok_or_else(|| rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::winner_session_missing(&row.x_id)))? == 1;
            if applicant_is_guaranteed != row.is_guaranteed {
                return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::winner_applicant_commit_failed(&row.x_id)));
            }
            if row.is_guaranteed {
                guaranteed_result_count += 1;
            } else {
                drawn_result_count += 1;
            }
        }
    }

    if drawn_result_count != lottery_count {
        return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::lottery_result_winner_settings_failed(&drawn_result_count, &lottery_count)));
    }
    if guaranteed_result_count != guaranteed_count {
        return Err(rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::lottery_result_winner_applicant_commit_failed(&guaranteed_result_count, &guaranteed_count)));
    }

    let winner_count = i64::try_from(rows.len()).map_err(|_| rusqlite::Error::InvalidParameterName(messages::validate_lottery_result_rows_against_workflow::LOTTERY_RESULT_SAVE_LIMIT_EXCEEDED.to_string()))?;
    Ok(ValidatedLotteryResultCounts { lottery_count, guaranteed_count, winner_count })
}

pub(crate) fn read_current_lottery_result_rows(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<LotteryResultInput>> {
    let mut stmt = conn.prepare(
        "SELECT a.x_id, r.is_guaranteed
         FROM lottery_results r
         LEFT JOIN applicants a ON a.id = r.applicant_id
         ORDER BY r.id",
    )?;
    let rows = stmt
        .query_map([], |row| {
            let x_id = row.get::<_, Option<String>>(0)?.ok_or_else(|| rusqlite::Error::InvalidParameterName(messages::read_current_lottery_result_rows::LOTTERY_RESULT_APPLICANT_TEXT.to_string()))?;
            let is_guaranteed = row.get::<_, i64>(1)?;
            if !matches!(is_guaranteed, 0 | 1) {
                return Err(rusqlite::Error::InvalidParameterName(messages::read_current_lottery_result_rows::LOTTERY_RESULT_INVALID.to_string()));
            }
            Ok(LotteryResultInput { x_id, is_guaranteed: is_guaranteed == 1 })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub(crate) fn validate_stored_applicant_x_ids(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let x_ids = {
        let mut stmt = conn.prepare("SELECT x_id FROM applicants ORDER BY id")?;
        let values = stmt.query_map([], |row| row.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        values
    };
    validate_unique_x_ids(x_ids.iter().map(String::as_str), messages::validate_stored_applicant_x_ids::APPLICANT_TEXT)
}

pub(crate) fn replace_lottery_rows_in_transaction(tx: &rusqlite::Transaction<'_>, rows: &[LotteryResultInput]) -> rusqlite::Result<()> {
    // UIを迂回した呼出しでも、不正なX IDを解消するまで抽選を確定させない。
    validate_stored_applicant_x_ids(tx)?;
    tx.execute("DELETE FROM lottery_results", [])?;
    for row in rows {
        let Some(username) = parse_x_username(&row.x_id) else {
            return Err(rusqlite::Error::InvalidParameterName(messages::replace_lottery_rows_in_transaction::winner_invalid(&row.x_id)));
        };
        let inserted = tx.execute(
            "INSERT INTO lottery_results (applicant_id, is_guaranteed)
             SELECT id, ?2 FROM applicants
             WHERE LOWER(LTRIM(TRIM(x_id), '@')) = LOWER(?1)",
            rusqlite::params![username, i32::from(row.is_guaranteed)],
        )?;
        if inserted != 1 {
            return Err(rusqlite::Error::InvalidParameterName(messages::replace_lottery_rows_in_transaction::winner_session_missing(&row.x_id)));
        }
    }
    tx.execute(
        "UPDATE session_workflow_state
         SET lottery_result_revision = condition_revision
         WHERE id = 1",
        [],
    )?;
    Ok(())
}

/** 現在セッションの抽選結果を単一 transaction で全置換する。 */
pub(crate) fn replace_lottery_results_in_connection(conn: &mut rusqlite::Connection, rows: &[LotteryResultInput], expected_condition_revision: i64) -> rusqlite::Result<()> {
    validate_lottery_result_inputs(rows)?;
    let tx = conn.transaction()?;
    reject_lottery_input_session_write(&tx)?;
    validate_expected_condition_revision(&tx, expected_condition_revision)?;
    validate_lottery_result_rows_against_workflow(&tx, rows)?;
    replace_lottery_rows_in_transaction(&tx, rows)?;
    tx.commit()
}

pub(crate) fn read_session_applicant_snapshot(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<ApplicantInput>> {
    let applicants = {
        let mut stmt = conn.prepare(
            "SELECT id, name, x_id, vrc_url, preference_mode, is_guaranteed
             FROM applicants ORDER BY id",
        )?;
        let values = stmt
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, String>(2)?, row.get::<_, Option<String>>(3)?, row.get::<_, String>(4)?, row.get::<_, i64>(5)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        values
    };

    let mut result = Vec::with_capacity(applicants.len());
    for (applicant_id, name, x_id, vrc_url, preference_mode, is_guaranteed) in applicants {
        if !matches!(is_guaranteed, 0 | 1) {
            return Err(rusqlite::Error::InvalidParameterName(messages::read_session_applicant_snapshot::APPLICANT_INVALID.to_string()));
        }
        let preferences = {
            let mut stmt = conn.prepare(
                "SELECT preference_order, cast_name, cast_id
                 FROM applicant_casts
                 WHERE applicant_id = ?1
                 ORDER BY preference_order, id",
            )?;
            let values = stmt.query_map([applicant_id], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, Option<i64>>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            values
        };
        let preference_length = preferences.iter().map(|(order, _, _)| usize::try_from(*order).unwrap_or(usize::MAX)).max().map_or(0, |order| order.saturating_add(1));
        if preference_length == usize::MAX {
            return Err(rusqlite::Error::InvalidParameterName(messages::read_session_applicant_snapshot::CAST_INVALID.to_string()));
        }
        let mut casts = vec![String::new(); preference_length];
        let mut cast_ids = vec![None; preference_length];
        for (order, cast_name, cast_id) in preferences {
            let index = usize::try_from(order).map_err(|_| rusqlite::Error::InvalidParameterName(messages::read_session_applicant_snapshot::CAST_INVALID.to_string()))?;
            if casts[index].is_empty() {
                casts[index] = cast_name;
                cast_ids[index] = cast_id;
            } else {
                return Err(rusqlite::Error::InvalidParameterName(messages::read_session_applicant_snapshot::CAST_DUPLICATE.to_string()));
            }
        }
        if preference_mode == "flat" {
            let active_indexes = casts.iter().enumerate().filter_map(|(index, name)| (!name.is_empty()).then_some(index)).collect::<Vec<_>>();
            casts = active_indexes.iter().map(|index| casts[*index].clone()).collect();
            cast_ids = active_indexes.iter().map(|index| cast_ids[*index]).collect();
        }
        let raw_extra = {
            let mut stmt = conn.prepare(
                "SELECT field_key, field_value
                 FROM applicant_extra WHERE applicant_id = ?1 ORDER BY id",
            )?;
            let values = stmt.query_map([applicant_id], |row| Ok(RawExtraInput { key: row.get(0)?, value: row.get(1)? }))?.collect::<rusqlite::Result<Vec<_>>>()?;
            values
        };
        result.push(ApplicantInput { name, x_id, vrc_url, casts, cast_ids, preference_mode, is_guaranteed: is_guaranteed == 1, raw_extra });
    }
    Ok(result)
}

pub(crate) fn read_session_workflow_input(conn: &rusqlite::Connection) -> rusqlite::Result<SessionWorkflowStateInput> {
    conn.query_row(
        "SELECT matching_type_code, lottery_count, rotation_count, total_tables,
                users_per_table, casts_per_rotation, reserve_same_day_slots,
                same_day_slot_count, same_day_slot_unit
         FROM session_workflow_state WHERE id = 1",
        [],
        |row| {
            Ok(SessionWorkflowStateInput {
                matching_type_code: row.get(0)?,
                lottery_count: row.get(1)?,
                rotation_count: row.get(2)?,
                total_tables: row.get(3)?,
                users_per_table: row.get(4)?,
                casts_per_rotation: row.get(5)?,
                reserve_same_day_slots: row.get::<_, i64>(6)? == 1,
                same_day_slot_count: row.get(7)?,
                same_day_slot_unit: row.get(8)?,
            })
        },
    )
}

pub(crate) fn validate_saved_lottery_snapshot(snapshot: &SavedLotterySnapshot, matching_type_code: &str, lottery_count: i64, guaranteed_count: i64, winner_count: i64) -> Result<(), String> {
    validate_applicant_inputs(&snapshot.applicants).map_err(|e| sqlite_error(messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_APPLICANT_INVALID, e))?;
    validate_unique_x_ids(snapshot.applicants.iter().map(|applicant| applicant.x_id.as_str()), messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_APPLICANT_TEXT)
        .map_err(|e| sqlite_error(messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_APPLICANT_INVALID, e))?;
    validate_session_workflow_state(&snapshot.workflow)?;
    validate_lottery_result_inputs(&snapshot.winners).map_err(|e| sqlite_error(messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_WINNER_INVALID, e))?;

    if snapshot.workflow.matching_type_code != matching_type_code || snapshot.workflow.lottery_count != lottery_count {
        return Err(messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_HEADER_SAVE_FAILED.to_string());
    }
    let applicants_by_x_id = snapshot.applicants.iter().map(|applicant| (parse_x_username(&applicant.x_id).unwrap_or(applicant.x_id.as_str()).to_ascii_lowercase(), applicant.is_guaranteed)).collect::<HashMap<_, _>>();
    let mut restored_guaranteed_count = 0_i64;
    let mut restored_lottery_count = 0_i64;
    for winner in &snapshot.winners {
        let normalized_x_id = parse_x_username(&winner.x_id).ok_or_else(|| messages::validate_saved_lottery_snapshot::INVALID_SAVED_WINNER_ID.to_string())?.to_ascii_lowercase();
        let applicant_is_guaranteed = applicants_by_x_id.get(&normalized_x_id).ok_or_else(|| messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_WINNER_APPLICANT_MISSING.to_string())?;
        if *applicant_is_guaranteed != winner.is_guaranteed {
            return Err(messages::validate_saved_lottery_snapshot::SAVED_WINNER_TYPE_MISMATCH.to_string());
        }
        if winner.is_guaranteed {
            restored_guaranteed_count += 1;
        } else {
            restored_lottery_count += 1;
        }
    }
    let applicant_guaranteed_count =
        i64::try_from(snapshot.applicants.iter().filter(|applicant| applicant.is_guaranteed).count()).map_err(|_| messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_HEADER_WINNER_SAVE_FAILED.to_string())?;
    if restored_lottery_count != lottery_count || restored_guaranteed_count != guaranteed_count || applicant_guaranteed_count != guaranteed_count || i64::try_from(snapshot.winners.len()).ok() != Some(winner_count) {
        return Err(messages::validate_saved_lottery_snapshot::SAVE_LOTTERY_HEADER_WINNER_SAVE_FAILED.to_string());
    }
    Ok(())
}

pub(crate) fn read_validated_saved_lottery_result(conn: &rusqlite::Connection, saved_result_id: i64) -> Result<(SavedLotterySnapshot, EventSavedLotteryResultSummary), String> {
    if saved_result_id <= 0 {
        return Err(messages::read_validated_saved_lottery_result::SAVE_LOTTERY_RESULT_SAVE_FAILED.to_string());
    }
    let row = conn
        .query_row(
            "SELECT label, matching_type_code, lottery_count, guaranteed_count,
                    winner_count, snapshot_json, created_at
             FROM saved_results
             WHERE id = ?1 AND result_type = 'lottery'",
            [saved_result_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?, row.get::<_, i64>(3)?, row.get::<_, i64>(4)?, row.get::<_, String>(5)?, row.get::<_, String>(6)?)),
        )
        .optional()
        .map_err(|e| sqlite_error(messages::read_validated_saved_lottery_result::SAVED_LOTTERY_RESULT_READ_FAILED, e))?
        .ok_or_else(|| messages::read_validated_saved_lottery_result::SAVE_LOTTERY_RESULT_MISSING.to_string())?;
    let snapshot = serde_json::from_str::<SavedLotterySnapshot>(&row.5).map_err(|_| messages::read_validated_saved_lottery_result::SAVE_LOTTERY_RESULT_DISPLAY_TEXT.to_string())?;
    validate_saved_lottery_snapshot(&snapshot, &row.1, row.2, row.3, row.4).map_err(|_| messages::read_validated_saved_lottery_result::SAVE_LOTTERY_RESULT_DISPLAY_TEXT.to_string())?;
    Ok((snapshot, EventSavedLotteryResultSummary { saved_result_id, label: row.0, matching_type_code: row.1, lottery_count: row.2, guaranteed_count: row.3, winner_count: row.4, created_at: row.6 }))
}

/** 現在の抽選状態を、作業セッションから独立した一件の結果としてイベント共有DBへ保存する。 */
pub(crate) fn save_lottery_result_in_connections(session_conn: &mut rusqlite::Connection, shared_conn: &mut rusqlite::Connection, label: &str) -> Result<i64, String> {
    let trimmed_label = label.trim();
    if trimmed_label.is_empty() || trimmed_label.chars().count() > SAVED_RESULT_LABEL_MAX_LENGTH {
        return Err(messages::save_lottery_result_in_connections::LOTTERY_RESULT_SAVE_INVALID.to_string());
    }
    reject_lottery_input_session_write(session_conn).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_RESULT_SAVE_FAILED, e))?;
    let session_token = read_session_token(session_conn).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::SESSION_VERIFY_FAILED, e))?;
    if session_has_saved_result(shared_conn, &session_token).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::SAVE_RESULT_VERIFY_FAILED, e))? {
        return Err(messages::save_lottery_result_in_connections::SESSION_RESULT_SAVE_TEXT.to_string());
    }

    let session_tx = session_conn.transaction().map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_RESULT_SAVE_BEGIN_FAILED, e))?;
    let (condition_revision, result_revision): (i64, Option<i64>) = session_tx
        .query_row(
            "SELECT condition_revision, lottery_result_revision
             FROM session_workflow_state WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_VERIFY_FAILED, e))?;
    if result_revision != Some(condition_revision) {
        return Err(messages::save_lottery_result_in_connections::CURRENT_LOTTERY_RESULT_MISSING.to_string());
    }
    let winners = read_current_lottery_result_rows(&session_tx).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_RESULT_FAILED, e))?;
    if winners.is_empty() {
        return Err(messages::save_lottery_result_in_connections::SAVE_LOTTERY_RESULT_MISSING.to_string());
    }
    let counts = validate_lottery_result_rows_against_workflow(&session_tx, &winners).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_RESULT_VERIFY_FAILED, e))?;
    let snapshot = SavedLotterySnapshot {
        applicants: read_session_applicant_snapshot(&session_tx).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::APPLICANT_SAVE_SERIALIZED_FORMAT_CONVERT_FAILED, e))?,
        workflow: read_session_workflow_input(&session_tx).map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_SAVE_SERIALIZED_FORMAT_CONVERT_FAILED, e))?,
        winners,
    };
    validate_saved_lottery_snapshot(&snapshot, &snapshot.workflow.matching_type_code, counts.lottery_count, counts.guaranteed_count, counts.winner_count)?;
    let snapshot_json = serde_json::to_string(&snapshot).map_err(|e| messages::save_lottery_result_in_connections::lottery_result_save_serialized_format_convert_failed(&e))?;
    session_tx.commit().map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_RESULT_SAVE_COMMIT_FAILED, e))?;

    let shared_tx = shared_conn.transaction().map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::RESULT_SAVE_TRANSACTION_BEGIN_FAILED, e))?;
    shared_tx
        .execute(
            "INSERT INTO saved_results
               (source_session_token, result_type, label, matching_type_code,
                lottery_count, guaranteed_count, winner_count, snapshot_json)
             VALUES (?1, 'lottery', ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![session_token, trimmed_label, &snapshot.workflow.matching_type_code, counts.lottery_count, counts.guaranteed_count, counts.winner_count, snapshot_json,],
        )
        .map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::LOTTERY_RESULT_SAVE_FAILED, e))?;
    let saved_result_id = shared_tx.last_insert_rowid();
    shared_tx.commit().map_err(|e| sqlite_error(messages::save_lottery_result_in_connections::RESULT_SAVE_TRANSACTION_COMMIT_FAILED, e))?;
    Ok(saved_result_id)
}

pub(crate) fn invalid_matching_snapshot(reason: &str) -> String {
    messages::invalid_matching_snapshot::matching_result_save_invalid(&reason)
}

pub(crate) fn validate_matching_snapshot_assignment(assignment: &MatchingSnapshotAssignmentInput, casts_by_id: &HashMap<i64, &MatchingSnapshotCastInput>) -> Result<(), String> {
    let cast = casts_by_id.get(&assignment.cast_id).ok_or_else(|| invalid_matching_snapshot(messages::validate_matching_snapshot_assignment::CAST_TEXT))?;
    if !cast.is_present {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_assignment::ABSENT_CAST_ASSIGNED));
    }
    if !(0..=3).contains(&assignment.rank) {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_assignment::INVALID));
    }
    if assignment.rotation_index < 0 {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_assignment::ROTATION_INVALID));
    }
    if !assignment.score.is_finite() || assignment.score < 0.0 {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_assignment::SCORE_INVALID));
    }
    if assignment.is_ng_warning && !matches!(assignment.ng_reason.as_deref(), Some(reason) if !reason.trim().is_empty()) {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_assignment::MISSING));
    }
    Ok(())
}

/** 割り当ての基本形式と、M003で要求するラウンド間のキャスト非重複を確認する。 */
pub(crate) fn validate_matching_snapshot_assignments(assignments: &[MatchingSnapshotAssignmentInput], casts_by_id: &HashMap<i64, &MatchingSnapshotCastInput>, require_unique_casts: bool) -> Result<(), String> {
    let mut assigned_cast_ids = HashSet::new();
    for assignment in assignments {
        validate_matching_snapshot_assignment(assignment, casts_by_id)?;
        if require_unique_casts && !assigned_cast_ids.insert(assignment.cast_id) {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_assignments::CAST_ROUND_TEXT));
        }
    }
    Ok(())
}

pub(crate) fn matching_score_is_close(left: f64, right: f64) -> bool {
    let scale = left.abs().max(right.abs()).max(1.0);
    (left - right).abs() <= scale * 1e-9
}

/** NG判定と同じ規則で、割り当てを禁止するX IDだけを順序非依存の集合へ正規化する。 */
pub(crate) fn matching_ng_account_ids(entries: &[MatchingSnapshotNgEntryInput]) -> Vec<String> {
    let mut account_ids = entries.iter().filter_map(|entry| entry.account_id.as_deref()).filter_map(parse_x_username).map(str::to_ascii_lowercase).collect::<HashSet<_>>().into_iter().collect::<Vec<_>>();
    account_ids.sort();
    account_ids
}

/** 保存時点の表示名・出席状態と、割り当てへ影響するNG条件だけを比較する。 */
pub(crate) fn matching_snapshot_cast_is_current(snapshot: &MatchingSnapshotCastInput, current: &MatchingSnapshotCastInput) -> bool {
    snapshot.id == current.id && snapshot.name == current.name && snapshot.is_present == current.is_present && matching_ng_account_ids(&snapshot.ng_entries) == matching_ng_account_ids(&current.ng_entries)
}

/** JSONの形だけでなく、応募者・割当・集計値が一つの結果として整合することを確認する。 */
pub(crate) fn validate_matching_snapshot_structure(snapshot: &serde_json::Value, matching_type_code: &str, winner_count: i64) -> Result<MatchingResultSnapshotInput, String> {
    if matching_type_code == "M000" || !SUPPORTED_MATCHING_TYPE_CODES.contains(&matching_type_code) {
        return Err(messages::validate_matching_snapshot_structure::SAVE_MATCHING_TEXT.to_string());
    }
    let expected_winner_count = usize::try_from(winner_count).ok().filter(|count| *count > 0).ok_or_else(|| messages::validate_matching_snapshot_structure::SAVE_MATCHING_RESULT_MISSING.to_string())?;
    let parsed = serde_json::from_value::<MatchingResultSnapshotInput>(snapshot.clone()).map_err(|_| invalid_matching_snapshot(messages::validate_matching_snapshot_structure::FAILED))?;
    if parsed.applicants.len() != expected_winner_count {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::WINNER_APPLICANT_FAILED));
    }
    if parsed.casts.is_empty() || parsed.table_slots.is_empty() {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::CAST_TABLE_MISSING));
    }

    let mut casts_by_id = HashMap::new();
    for cast in &parsed.casts {
        if cast.id <= 0 || cast.name.trim().is_empty() {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::CAST_INVALID));
        }
        if cast.ng_entries.iter().any(|entry| entry.account_id.as_deref().is_some_and(|account_id| parse_x_username(account_id).is_none())) {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::INVALID_CAST_NG_ACCOUNT_ID));
        }
        if casts_by_id.insert(cast.id, cast).is_some() {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::CAST_DUPLICATE));
        }
    }

    let mut applicants_by_x_id = HashMap::new();
    let require_unique_casts = matching_type_code == "M003";
    let mut total_score = 0.0_f64;
    let mut match_count = 0_i64;
    let mut first_choice_count = 0_i64;
    let mut second_choice_count = 0_i64;
    let mut third_choice_count = 0_i64;
    let mut flat_preference_count = 0_i64;
    let mut unpreferred_count = 0_i64;
    let mut ng_warning_count = 0_i64;
    for applicant in &parsed.applicants {
        let normalized_x_id = parse_x_username(&applicant.user.x_id).ok_or_else(|| invalid_matching_snapshot(messages::validate_matching_snapshot_structure::APPLICANT_INVALID))?.to_ascii_lowercase();
        if applicant.matches.is_empty() {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::APPLICANT_TEXT));
        }
        if applicants_by_x_id.insert(normalized_x_id, applicant).is_some() {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::APPLICANT_DUPLICATE));
        }
        validate_matching_snapshot_assignments(&applicant.matches, &casts_by_id, require_unique_casts)?;
        for assignment in &applicant.matches {
            let score = assignment.score;
            total_score += score;
            match_count += 1;
            match assignment.rank {
                1 => first_choice_count += 1,
                2 => second_choice_count += 1,
                3 => third_choice_count += 1,
                _ if score > 0.0 => flat_preference_count += 1,
                _ => unpreferred_count += 1,
            }
            if assignment.is_ng_warning {
                ng_warning_count += 1;
            }
        }
    }

    let mut table_user_x_ids = HashSet::new();
    for table_slot in &parsed.table_slots {
        if table_slot.table_index <= 0 {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::TABLE_INVALID));
        }
        validate_matching_snapshot_assignments(&table_slot.matches, &casts_by_id, require_unique_casts)?;
        let Some(table_user) = &table_slot.user else {
            continue;
        };
        let normalized_x_id = parse_x_username(&table_user.x_id).ok_or_else(|| invalid_matching_snapshot(messages::validate_matching_snapshot_structure::TABLE_APPLICANT_INVALID))?.to_ascii_lowercase();
        let applicant = applicants_by_x_id.get(&normalized_x_id).ok_or_else(|| invalid_matching_snapshot(messages::validate_matching_snapshot_structure::TABLE_WINNER_TEXT))?;
        if &applicant.user != table_user || applicant.matches != table_slot.matches {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::APPLICANT_TABLE_FAILED));
        }
        if !table_user_x_ids.insert(normalized_x_id) {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::APPLICANT_ASSIGNED_TO_MULTIPLE_TABLES));
        }
    }
    if table_user_x_ids.len() != applicants_by_x_id.len() {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::TABLE_APPLICANT_TEXT));
    }

    let summary = &parsed.score_summary;
    let counts = [summary.first_choice_count, summary.second_choice_count, summary.third_choice_count, summary.flat_preference_count, summary.unpreferred_count, summary.ng_warning_count];
    #[allow(clippy::cast_precision_loss)]
    let average_score = total_score / match_count as f64;
    if !summary.total_score.is_finite()
        || !summary.average_score.is_finite()
        || counts.iter().any(|count| *count < 0)
        || !matching_score_is_close(summary.total_score, total_score)
        || !matching_score_is_close(summary.average_score, average_score)
        || summary.first_choice_count != first_choice_count
        || summary.second_choice_count != second_choice_count
        || summary.third_choice_count != third_choice_count
        || summary.flat_preference_count != flat_preference_count
        || summary.unpreferred_count != unpreferred_count
        || summary.ng_warning_count != ng_warning_count
    {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_structure::SCORE_FAILED));
    }

    Ok(parsed)
}

/** 保存時点の当選者を正として、別の応募者のマッチング結果が混入していないことを確認する。 */
pub(crate) fn validate_matching_snapshot_against_current_lottery(conn: &rusqlite::Connection, snapshot: &MatchingResultSnapshotInput) -> Result<(), String> {
    validate_stored_applicant_x_ids(conn).map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_lottery::APPLICANT_VERIFY_FAILED, e))?;
    let current_rows = read_current_lottery_result_rows(conn).map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_lottery::WINNER_VERIFY_FAILED, e))?;
    if current_rows.len() != snapshot.applicants.len() {
        return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_against_current_lottery::WINNER_FAILED));
    }
    for (current, saved) in current_rows.iter().zip(&snapshot.applicants) {
        let current_x_id = parse_x_username(&current.x_id).ok_or_else(|| invalid_matching_snapshot(messages::validate_matching_snapshot_against_current_lottery::WINNER_INVALID))?;
        let saved_x_id = parse_x_username(&saved.user.x_id).ok_or_else(|| invalid_matching_snapshot(messages::validate_matching_snapshot_against_current_lottery::APPLICANT_INVALID))?;
        if !current_x_id.eq_ignore_ascii_case(saved_x_id) {
            return Err(invalid_matching_snapshot(messages::validate_matching_snapshot_against_current_lottery::WINNER_APPLICANT_FAILED));
        }
    }
    Ok(())
}

/** 保存直前のキャスト名簿・出席・NG条件が、結果を計算した時点から変わっていないことを確認する。 */
pub(crate) fn validate_matching_snapshot_against_current_casts(conn: &rusqlite::Connection, snapshot: &MatchingResultSnapshotInput) -> Result<(), String> {
    let mut ng_entries_by_cast = HashMap::<i64, Vec<MatchingSnapshotNgEntryInput>>::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT cast_id, username, userid
                 FROM cast_ng_entries ORDER BY cast_id, id",
            )
            .map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_casts::CAST_VERIFY_FAILED, e))?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, i64>(0)?, MatchingSnapshotNgEntryInput { username: row.get(1)?, account_id: row.get(2)? })))
            .map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_casts::CAST_VERIFY_FAILED, e))?;
        for row in rows {
            let (cast_id, entry) = row.map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_casts::CAST_VERIFY_FAILED, e))?;
            ng_entries_by_cast.entry(cast_id).or_default().push(entry);
        }
    }

    let current_casts = {
        let mut stmt = conn.prepare("SELECT id, name, is_attend FROM casts WHERE is_attend = 1 ORDER BY id").map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_casts::CURRENT_CAST_CONDITIONS_READ_FAILED, e))?;
        let values = stmt
            .query_map([], |row| {
                let id = row.get::<_, i64>(0)?;
                Ok(MatchingSnapshotCastInput { id, name: row.get(1)?, is_present: row.get::<_, i64>(2)? == 1, ng_entries: ng_entries_by_cast.remove(&id).unwrap_or_default() })
            })
            .map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_casts::CURRENT_CAST_CONDITIONS_READ_FAILED, e))?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| sqlite_error(messages::validate_matching_snapshot_against_current_casts::CURRENT_CAST_CONDITIONS_READ_FAILED, e))?;
        values
    };

    if current_casts.len() != snapshot.casts.len() || snapshot.casts.iter().zip(&current_casts).any(|(saved, current)| !matching_snapshot_cast_is_current(saved, current)) {
        return Err(messages::validate_matching_snapshot_against_current_casts::MATCHING_CAST_SAVE_FAILED.to_string());
    }
    Ok(())
}

pub(crate) fn read_validated_matching_snapshot(matching_type_code: &str, winner_count: i64, snapshot_json: &str) -> Result<serde_json::Value, String> {
    let snapshot = serde_json::from_str::<serde_json::Value>(snapshot_json).map_err(|_| messages::read_validated_matching_snapshot::SAVE_MATCHING_RESULT_DISPLAY_TEXT.to_string())?;
    let parsed = validate_matching_snapshot_structure(&snapshot, matching_type_code, winner_count).map_err(|_| messages::read_validated_matching_snapshot::SAVE_MATCHING_RESULT_DISPLAY_TEXT.to_string())?;
    drop(parsed);
    Ok(snapshot)
}

/** 現在の抽選結果と一致するマッチング表示を、イベント共有DBへ固定結果として保存する。 */
pub(crate) fn save_matching_result_in_connections(
    session_conn: &mut rusqlite::Connection,
    shared_conn: &mut rusqlite::Connection,
    label: &str,
    matching_type_code: &str,
    winner_count: i64,
    snapshot: &serde_json::Value,
) -> Result<i64, String> {
    let trimmed_label = label.trim();
    if trimmed_label.is_empty() || trimmed_label.chars().count() > SAVED_RESULT_LABEL_MAX_LENGTH {
        return Err(messages::save_matching_result_in_connections::MATCHING_RESULT_SAVE_INVALID.to_string());
    }
    let parsed_snapshot = validate_matching_snapshot_structure(snapshot, matching_type_code, winner_count)?;
    let snapshot_json = serde_json::to_string(snapshot).map_err(|e| messages::save_matching_result_in_connections::matching_result_save_serialized_format_convert_failed(&e))?;
    let session_token = read_session_token(session_conn).map_err(|e| sqlite_error(messages::save_matching_result_in_connections::SESSION_VERIFY_FAILED, e))?;
    if session_has_saved_result(shared_conn, &session_token).map_err(|e| sqlite_error(messages::save_matching_result_in_connections::SAVE_RESULT_VERIFY_FAILED, e))? {
        return Err(messages::save_matching_result_in_connections::SESSION_RESULT_SAVE_TEXT.to_string());
    }

    let session_tx = session_conn.transaction().map_err(|e| sqlite_error(messages::save_matching_result_in_connections::MATCHING_RESULT_SAVE_BEGIN_FAILED, e))?;
    let (stored_type, condition_revision, result_revision): (String, i64, Option<i64>) = session_tx
        .query_row(
            "SELECT matching_type_code, condition_revision, lottery_result_revision
             FROM session_workflow_state WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|e| sqlite_error(messages::save_matching_result_in_connections::LOTTERY_VERIFY_FAILED, e))?;
    if stored_type != matching_type_code || result_revision != Some(condition_revision) {
        return Err(messages::save_matching_result_in_connections::LOTTERY_RESULT_MATCHING_SAVE_FAILED.to_string());
    }
    let current_rows = read_current_lottery_result_rows(&session_tx).map_err(|e| sqlite_error(messages::save_matching_result_in_connections::WINNER_VERIFY_FAILED, e))?;
    let validated_counts = validate_lottery_result_rows_against_workflow(&session_tx, &current_rows).map_err(|e| sqlite_error(messages::save_matching_result_in_connections::LOTTERY_RESULT_VERIFY_FAILED, e))?;
    if validated_counts.winner_count != winner_count {
        return Err(messages::save_matching_result_in_connections::WINNER_MATCHING_RESULT_SAVE_FAILED.to_string());
    }
    validate_matching_snapshot_against_current_lottery(&session_tx, &parsed_snapshot)?;
    session_tx.commit().map_err(|e| sqlite_error(messages::save_matching_result_in_connections::MATCHING_RESULT_SAVE_COMMIT_FAILED, e))?;

    let shared_tx = shared_conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| sqlite_error(messages::save_matching_result_in_connections::MATCHING_RESULT_SAVE_BEGIN_FAILED, e))?;
    validate_matching_snapshot_against_current_casts(&shared_tx, &parsed_snapshot)?;
    shared_tx
        .execute(
            "INSERT INTO saved_results
           (source_session_token, result_type, label, matching_type_code,
            lottery_count, guaranteed_count, winner_count, snapshot_json)
         VALUES (?1, 'matching', ?2, ?3, NULL, NULL, ?4, ?5)",
            rusqlite::params![session_token, trimmed_label, matching_type_code, winner_count, snapshot_json],
        )
        .map_err(|e| sqlite_error(messages::save_matching_result_in_connections::MATCHING_RESULT_SAVE_FAILED, e))?;
    let saved_result_id = shared_tx.last_insert_rowid();
    shared_tx.commit().map_err(|e| sqlite_error(messages::save_matching_result_in_connections::MATCHING_TRANSACTION_COMMIT_FAILED, e))?;
    Ok(saved_result_id)
}

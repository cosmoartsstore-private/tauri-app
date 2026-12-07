// 応募者・キャスト・出席履歴・セッション進行状態の DB 永続化処理。

use crate::logic::lottery_matching::validate_stored_applicant_x_ids;
use crate::messages;
use crate::models::{ApplicantCastPreferencesInput, ApplicantInput, CastInput, CastPatchInput, SessionWorkflowStateInput};
use crate::platform::paths::SUPPORTED_MATCHING_TYPE_CODES;
use rusqlite::OptionalExtension;
use std::collections::HashSet;

/** キャスト本体、別名義、連絡先 URL、NG エントリを同じ transaction に挿入する。 */
pub(crate) fn insert_cast_in_transaction(tx: &rusqlite::Transaction<'_>, cast: &CastInput) -> rusqlite::Result<i64> {
    tx.execute(
        "INSERT INTO casts (name, group_name, is_attend, photo_data_url, memo)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![&cast.name, cast.group_name.as_deref(), i32::from(cast.is_present), cast.photo_data_url.as_deref(), cast.memo.as_deref()],
    )?;
    let cast_id = tx.last_insert_rowid();
    for url in &cast.contact_urls {
        tx.execute("INSERT INTO cast_urls (cast_id, url) VALUES (?1, ?2)", rusqlite::params![cast_id, url])?;
    }
    for ng in &cast.ng_entries {
        let account_id = canonicalize_optional_x_id(ng.account_id.as_deref(), messages::insert_cast_in_transaction::CAST_TEXT)?;
        tx.execute(
            "INSERT INTO cast_ng_entries (cast_id, username, userid, notes)
             VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![cast_id, ng.username.as_deref(), account_id.as_deref(), ng.notes.as_deref()],
        )?;
    }
    for alias in &cast.aliases {
        tx.execute("INSERT INTO cast_aliases (cast_id, alias) VALUES (?1, ?2)", rusqlite::params![cast_id, alias])?;
    }
    Ok(cast_id)
}

pub(crate) fn validate_session_workflow_state(state: &SessionWorkflowStateInput) -> Result<(), String> {
    if !SUPPORTED_MATCHING_TYPE_CODES.contains(&state.matching_type_code.as_str()) {
        return Err(messages::validate_session_workflow_state::MATCHING_TEXT.to_string());
    }
    if state.lottery_count < 1 || state.rotation_count < 1 || state.total_tables < 1 || state.users_per_table < 1 || state.casts_per_rotation < 1 || state.same_day_slot_count < 0 {
        return Err(messages::validate_session_workflow_state::LOTTERY_MATCHING_TEXT.to_string());
    }
    if !matches!(state.same_day_slot_unit.as_str(), "person" | "table") {
        return Err(messages::validate_session_workflow_state::INVALID.to_string());
    }
    Ok(())
}

/**
 * セッション条件を保存し、実際に条件が変わった場合だけ revision を進める。
 *
 * WHY: 抽選結果そのものと条件を二重保存して比較する代わりに、結果確定時の revision を保持する。
 * これにより条件変更後の抽選結果を、再起動後も確実に「古い結果」と判定できる。
 */
pub(crate) fn persist_session_workflow_state_in_connection(conn: &mut rusqlite::Connection, state: &SessionWorkflowStateInput) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    validate_session_workflow_write_access(&tx, state)?;
    tx.execute(
        "UPDATE session_workflow_state
         SET condition_revision = condition_revision + CASE
               WHEN matching_type_code <> ?1
                 OR lottery_count <> ?2
                 OR rotation_count <> ?3
                 OR total_tables <> ?4
                 OR users_per_table <> ?5
                 OR casts_per_rotation <> ?6
                 OR reserve_same_day_slots <> ?7
                 OR same_day_slot_count <> ?8
                 OR same_day_slot_unit <> ?9
               THEN 1 ELSE 0 END,
             matching_type_code = ?1,
             lottery_count = ?2,
             rotation_count = ?3,
             total_tables = ?4,
             users_per_table = ?5,
             casts_per_rotation = ?6,
             reserve_same_day_slots = ?7,
             same_day_slot_count = ?8,
             same_day_slot_unit = ?9
         WHERE id = 1",
        rusqlite::params![
            &state.matching_type_code,
            state.lottery_count,
            state.rotation_count,
            state.total_tables,
            state.users_per_table,
            state.casts_per_rotation,
            i32::from(state.reserve_same_day_slots),
            state.same_day_slot_count,
            &state.same_day_slot_unit,
        ],
    )?;
    tx.commit()
}

/** @usernameまたはusernameを検証し、内部保存用のusername部分を返す。 */
pub(crate) fn parse_x_username(value: &str) -> Option<&str> {
    let trimmed = value.trim();
    let username = trimmed.strip_prefix('@').unwrap_or(trimmed);
    if username.is_empty() || username.len() > 15 || !username.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_') {
        return None;
    }
    Some(username)
}

/** 有効なX IDは@なしへ整え、形式不正値は取込後に確認できるよう原文を残す。 */
pub(crate) fn canonicalize_x_id_for_storage(value: &str) -> String {
    parse_x_username(value).unwrap_or(value.trim()).to_string()
}

/** 任意入力のX IDを@なしへ整え、指定された形式不正値は保存前に拒否する。 */
pub(crate) fn canonicalize_optional_x_id(value: Option<&str>, context: &str) -> rusqlite::Result<Option<String>> {
    let Some(value) = value else {
        return Ok(None);
    };
    let username = parse_x_username(value).ok_or_else(|| rusqlite::Error::InvalidParameterName(messages::canonicalize_optional_x_id::invalid(&context, &value)))?;
    Ok(Some(username.to_string()))
}

pub(crate) fn validate_unique_x_ids<'a>(x_ids: impl IntoIterator<Item = &'a str>, context: &str) -> rusqlite::Result<()> {
    let mut seen_x_ids = HashSet::new();
    for x_id in x_ids {
        let trimmed = x_id.trim();
        if trimmed.is_empty() {
            return Err(rusqlite::Error::InvalidParameterName(messages::validate_unique_x_ids::text(&context)));
        }
        let username = parse_x_username(trimmed).ok_or_else(|| rusqlite::Error::InvalidParameterName(messages::validate_unique_x_ids::invalid(&context, &x_id)))?;
        let normalized = username.to_ascii_lowercase();
        if !seen_x_ids.insert(normalized) {
            return Err(rusqlite::Error::InvalidParameterName(messages::validate_unique_x_ids::duplicate(&context, &x_id)));
        }
    }
    Ok(())
}

pub(crate) fn validate_applicant_inputs(users: &[ApplicantInput]) -> rusqlite::Result<()> {
    for user in users {
        if user.casts.len() != user.cast_ids.len() {
            return Err(rusqlite::Error::InvalidParameterName(messages::validate_applicant_inputs::applicant_cast_failed(&user.x_id)));
        }
        if user.casts.iter().zip(&user.cast_ids).any(|(cast_name, cast_id)| cast_name.is_empty() && cast_id.is_some()) {
            return Err(rusqlite::Error::InvalidParameterName(messages::validate_applicant_inputs::empty_preference_has_cast_id(&user.x_id)));
        }
        if !matches!(user.preference_mode.as_str(), "flat" | "ranked") {
            return Err(rusqlite::Error::InvalidParameterName(messages::validate_applicant_inputs::applicant_invalid(&user.x_id)));
        }
    }
    Ok(())
}

/** 保存済み抽選から復元したセッションでは、応募者と抽選条件を変更させない。 */
pub(crate) fn reject_lottery_input_session_write(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let is_read_only = conn.query_row("SELECT is_lottery_read_only FROM session_workflow_state WHERE id = 1", [], |row| row.get::<_, i64>(0))?;
    if is_read_only == 1 {
        return Err(rusqlite::Error::InvalidParameterName(messages::reject_lottery_input_session_write::SAVE_LOTTERY_RESTORE_APPLICANT_RESTORE_FAILED.to_string()));
    }
    Ok(())
}

/** 復元済み抽選の方式と人数を固定し、後続マッチング専用の条件だけを変更可能にする。 */
pub(crate) fn validate_session_workflow_write_access(conn: &rusqlite::Connection, state: &SessionWorkflowStateInput) -> rusqlite::Result<()> {
    let (is_read_only, matching_type_code, lottery_count): (i64, String, i64) = conn.query_row(
        "SELECT is_lottery_read_only, matching_type_code, lottery_count
         FROM session_workflow_state WHERE id = 1",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    if is_read_only == 1 && (matching_type_code != state.matching_type_code || lottery_count != state.lottery_count) {
        return Err(rusqlite::Error::InvalidParameterName(messages::validate_session_workflow_write_access::SAVE_LOTTERY_SAVE_FAILED.to_string()));
    }
    Ok(())
}

/** 選び直した希望IDを現在の名簿へ照合し、保存する正式名を確定する。 */
pub(crate) fn resolve_applicant_cast_preferences(shared_conn: &rusqlite::Connection, input: &ApplicantCastPreferencesInput) -> rusqlite::Result<Vec<Option<(i64, String)>>> {
    input
        .cast_ids
        .iter()
        .map(|cast_id| {
            let Some(cast_id) = cast_id else {
                return Ok(None);
            };
            let cast_name = shared_conn
                .query_row("SELECT name FROM casts WHERE id = ?1", [cast_id], |row| row.get::<_, String>(0))
                .optional()?
                .ok_or_else(|| rusqlite::Error::InvalidParameterName(messages::resolve_applicant_cast_preferences::cast_missing(&cast_id)))?;
            Ok(Some((*cast_id, cast_name)))
        })
        .collect()
}

/** 編集可能な取込セッションの応募者一覧と現行抽選結果を、単一 transaction で全置換する。 */
pub(crate) fn persist_applicants_in_connection(conn: &mut rusqlite::Connection, users: &[ApplicantInput]) -> rusqlite::Result<()> {
    // 入力全体を先に検証し、不正なpayloadで既存データの置換を開始しない。
    validate_applicant_inputs(users)?;
    let tx = conn.transaction()?;
    reject_lottery_input_session_write(&tx)?;
    tx.execute("DELETE FROM applicants", [])?;
    // WHY: 応募者集合の全置換も抽選条件の変更である。revisionを進めないと、
    // 置換前に開始した抽選が同じxIDを含む新集合へ遅れて保存され、現行結果として復活する。
    tx.execute(
        "UPDATE session_workflow_state
         SET condition_revision = condition_revision + 1,
             lottery_result_revision = NULL
         WHERE id = 1",
        [],
    )?;
    for user in users {
        let stored_x_id = canonicalize_x_id_for_storage(&user.x_id);
        tx.execute(
            "INSERT INTO applicants (x_id, name, vrc_url, preference_mode, is_guaranteed)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![&stored_x_id, user.name.as_deref(), user.vrc_url.as_deref(), &user.preference_mode, i32::from(user.is_guaranteed)],
        )?;
        let applicant_id = tx.last_insert_rowid();
        for (index, (cast_name, cast_id)) in user.casts.iter().zip(user.cast_ids.iter()).enumerate() {
            if cast_name.is_empty() {
                continue;
            }
            let preference_order = i64::try_from(index).map_err(|_| rusqlite::Error::InvalidQuery)?;
            // NULL も取込時点の確定値であり、削除後に同名キャストへ自動接続しない。
            tx.execute(
                "INSERT INTO applicant_casts
                   (applicant_id, preference_order, cast_name, cast_id)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![applicant_id, preference_order, cast_name, cast_id],
            )?;
        }
        for extra in &user.raw_extra {
            tx.execute(
                "INSERT INTO applicant_extra (applicant_id, field_key, field_value)
                 VALUES (?1, ?2, ?3)",
                rusqlite::params![applicant_id, &extra.key, extra.value.as_deref()],
            )?;
        }
    }
    tx.commit()
}

/** 応募者1件の希望だけを更新し、抽選結果と応募者IDは維持する。 */
pub(crate) fn update_applicant_cast_preferences_in_connection(conn: &mut rusqlite::Connection, applicant_id: i64, preferences: &[Option<(i64, String)>]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    reject_lottery_input_session_write(&tx)?;
    tx.query_row("SELECT 1 FROM applicants WHERE id = ?1", [applicant_id], |row| row.get::<_, i64>(0))?;
    tx.execute("DELETE FROM applicant_casts WHERE applicant_id = ?1", [applicant_id])?;
    for (preference_order, preference) in preferences.iter().enumerate() {
        let Some((cast_id, cast_name)) = preference else {
            continue;
        };
        let preference_order = i64::try_from(preference_order).map_err(|_| rusqlite::Error::InvalidQuery)?;
        tx.execute(
            "INSERT INTO applicant_casts
               (applicant_id, preference_order, cast_name, cast_id)
             VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![applicant_id, preference_order, cast_name, cast_id],
        )?;
    }
    tx.commit()
}

/** 応募者1件を削除し、応募者集合に依存する抽選状態も同じtransactionで無効化する。 */
pub(crate) fn delete_applicant_in_connection(conn: &mut rusqlite::Connection, applicant_id: i64) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    reject_lottery_input_session_write(&tx)?;
    tx.query_row("SELECT 1 FROM applicants WHERE id = ?1", [applicant_id], |row| row.get::<_, i64>(0))?;
    tx.execute("DELETE FROM lottery_results", [])?;
    tx.execute("DELETE FROM applicants WHERE id = ?1", [applicant_id])?;
    tx.execute(
        "UPDATE session_workflow_state
         SET condition_revision = condition_revision + 1,
             lottery_result_revision = NULL
         WHERE id = 1",
        [],
    )?;
    tx.commit()
}

/**
 * 抽選前に選択した確定当選者を応募者行へ保存し、条件revisionを更新する。
 * `lottery_results.is_guaranteed` は抽選実行時の結果スナップショットとして別に保持する。
 */
pub(crate) fn apply_applicant_guarantee_diff(tx: &rusqlite::Transaction<'_>, guaranteed_x_ids: &[String]) -> rusqlite::Result<()> {
    validate_unique_x_ids(guaranteed_x_ids.iter().map(String::as_str), messages::apply_applicant_guarantee_diff::WINNER_TEXT)?;
    let requested = guaranteed_x_ids.iter().map(|x_id| parse_x_username(x_id).unwrap_or(x_id.as_str()).to_ascii_lowercase()).collect::<HashSet<_>>();
    let current = {
        let mut stmt = tx.prepare("SELECT x_id FROM applicants WHERE is_guaranteed = 1")?;
        let values = stmt
            .query_map([], |row| {
                let x_id = row.get::<_, String>(0)?;
                Ok(parse_x_username(&x_id).unwrap_or(x_id.as_str()).to_ascii_lowercase())
            })?
            .collect::<rusqlite::Result<HashSet<_>>>()?;
        values
    };
    if current.len() == requested.len() && current.iter().all(|x_id| requested.contains(x_id)) {
        return Ok(());
    }

    tx.execute("UPDATE applicants SET is_guaranteed = 0", [])?;
    for x_id in &requested {
        let updated = tx.execute(
            "UPDATE applicants
             SET is_guaranteed = 1
             WHERE LOWER(LTRIM(TRIM(x_id), '@')) = ?1",
            [x_id],
        )?;
        if updated != 1 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
    }
    tx.execute(
        "UPDATE session_workflow_state
         SET condition_revision = condition_revision + 1
         WHERE id = 1",
        [],
    )?;
    Ok(())
}

pub(crate) fn replace_applicant_guarantees_in_connection(conn: &mut rusqlite::Connection, guaranteed_x_ids: &[String]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    reject_lottery_input_session_write(&tx)?;
    // 重複X IDを含むセッションでは対象行を一意に決められないため、抽選条件を更新しない。
    validate_stored_applicant_x_ids(&tx)?;
    apply_applicant_guarantee_diff(&tx, guaranteed_x_ids)?;
    tx.commit()
}

/** キャスト1件と関連 URL/NG エントリを単一 transaction で追加し、安定 ID を返す。 */
pub(crate) fn insert_cast_in_connection(conn: &mut rusqlite::Connection, cast: &CastInput) -> rusqlite::Result<i64> {
    let tx = conn.transaction()?;
    let cast_id = insert_cast_in_transaction(&tx, cast)?;
    tx.commit()?;
    Ok(cast_id)
}

/** キャストの部分更新を、関連 URL/NG エントリの全置換と同じ transaction にまとめる。 */
pub(crate) fn update_cast_fields_in_connection(conn: &mut rusqlite::Connection, cast_id: i64, patch: &CastPatchInput) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.query_row("SELECT 1 FROM casts WHERE id = ?1", [cast_id], |row| row.get::<_, i64>(0))?;

    if patch.update_is_present {
        tx.execute("UPDATE casts SET is_attend = ?1 WHERE id = ?2", rusqlite::params![i32::from(patch.is_present), cast_id])?;
    }
    if patch.update_group_name {
        tx.execute("UPDATE casts SET group_name = ?1 WHERE id = ?2", rusqlite::params![patch.group_name.as_deref(), cast_id])?;
    }
    if patch.update_photo_data_url {
        tx.execute("UPDATE casts SET photo_data_url = ?1 WHERE id = ?2", rusqlite::params![patch.photo_data_url.as_deref(), cast_id])?;
    }
    if patch.update_memo {
        tx.execute("UPDATE casts SET memo = ?1 WHERE id = ?2", rusqlite::params![patch.memo.as_deref(), cast_id])?;
    }

    if patch.update_contact_urls {
        tx.execute("DELETE FROM cast_urls WHERE cast_id = ?1", [cast_id])?;
        for url in &patch.contact_urls {
            tx.execute("INSERT INTO cast_urls (cast_id, url) VALUES (?1, ?2)", rusqlite::params![cast_id, url])?;
        }
    }
    if patch.update_ng_entries {
        tx.execute("DELETE FROM cast_ng_entries WHERE cast_id = ?1", [cast_id])?;
        for ng in &patch.ng_entries {
            let account_id = canonicalize_optional_x_id(ng.account_id.as_deref(), messages::update_cast_fields_in_connection::CAST_TEXT)?;
            tx.execute(
                "INSERT INTO cast_ng_entries (cast_id, username, userid, notes)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![cast_id, ng.username.as_deref(), account_id.as_deref(), ng.notes.as_deref()],
            )?;
        }
    }
    if patch.update_aliases {
        tx.execute("DELETE FROM cast_aliases WHERE cast_id = ?1", [cast_id])?;
        for alias in &patch.aliases {
            tx.execute("INSERT INTO cast_aliases (cast_id, alias) VALUES (?1, ?2)", rusqlite::params![cast_id, alias])?;
        }
    }
    tx.commit()
}

/** キャスト名だけを更新し、関連データが参照する安定 ID を維持する。 */
pub(crate) fn rename_cast_in_connection(conn: &mut rusqlite::Connection, cast_id: i64, new_name: &str) -> rusqlite::Result<()> {
    let updated = conn.execute("UPDATE casts SET name = ?1 WHERE id = ?2", rusqlite::params![new_name, cast_id])?;
    if updated != 1 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

/** キャストを削除し、関連行は foreign key の ON DELETE CASCADE に委ねる。 */
pub(crate) fn delete_cast_in_connection(conn: &mut rusqlite::Connection, cast_id: i64) -> rusqlite::Result<()> {
    let deleted = conn.execute("DELETE FROM casts WHERE id = ?1", [cast_id])?;
    if deleted != 1 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    Ok(())
}

pub(crate) fn is_valid_calendar_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    if !bytes[0..4].iter().all(u8::is_ascii_digit) || !bytes[5..7].iter().all(u8::is_ascii_digit) || !bytes[8..10].iter().all(u8::is_ascii_digit) {
        return false;
    }
    let Ok(year) = value[0..4].parse::<i32>() else {
        return false;
    };
    let Ok(month) = value[5..7].parse::<u32>() else {
        return false;
    };
    let Ok(day) = value[8..10].parse::<u32>() else {
        return false;
    };
    year > 0 && chrono::NaiveDate::from_ymd_opt(year, month, day).is_some()
}

/** 指定日のキャスト出席記録を、既存行削除と新規挿入を含めて単一 transaction で保存する。 */
pub(crate) fn record_cast_attendance_in_connection(conn: &mut rusqlite::Connection, present_cast_ids: &[i64], recorded_at: &str) -> rusqlite::Result<()> {
    if !is_valid_calendar_date(recorded_at) {
        return Err(rusqlite::Error::InvalidParameterName(messages::record_cast_attendance_in_connection::TEXT.to_string()));
    }
    if present_cast_ids.iter().copied().collect::<HashSet<_>>().len() != present_cast_ids.len() {
        return Err(rusqlite::Error::InvalidParameterName(messages::record_cast_attendance_in_connection::CAST_DUPLICATE.to_string()));
    }
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare("SELECT 1 FROM casts WHERE id = ?1")?;
        for cast_id in present_cast_ids {
            stmt.query_row([cast_id], |row| row.get::<_, i64>(0))?;
        }
    }
    tx.execute(
        "INSERT INTO attendance_record_dates (recorded_at)
         VALUES (?1)
         ON CONFLICT(recorded_at) DO NOTHING",
        [recorded_at],
    )?;
    tx.execute("DELETE FROM cast_attendance WHERE DATE(recorded_at) = DATE(?1)", [recorded_at])?;
    {
        let mut stmt = tx.prepare("INSERT INTO cast_attendance (cast_id, recorded_at) VALUES (?1, ?2)")?;
        for cast_id in present_cast_ids {
            stmt.execute(rusqlite::params![cast_id, recorded_at])?;
        }
    }
    tx.commit()
}

//! アプリ全体設定の Tauri コマンド群。`mira_settings` テーブル (key/value 形式) を介して
//! フォント / 表示 / メモ上限 / リマインダー通知音等の設定を読み書きする。

use tauri::State;

use crate::constants::{ALLOWED_SETTING_KEYS, BOOL_SETTING_KEYS, DEFAULT_MEMO_MAX_LENGTH, DEFAULT_REMIND_MINUTES_BEFORE, DEFAULT_VIEW_HOUR_END, DEFAULT_VIEW_HOUR_START, MAX_MEMO_LENGTH, MAX_VIEW_HOUR, REMIND_MIN_MAX};
use crate::db::DbState;
use crate::messages;
pub use crate::models::MiraSettings;
use crate::utils::logging;

/// 数値系設定値のパースに失敗した場合は警告ログを出してフォールバック値を返す。
fn parse_or_warn<T: std::str::FromStr>(key: &str, raw: &str, fallback: T) -> T {
    if raw.is_empty() {
        return fallback;
    }
    if let Ok(v) = raw.parse::<T>() {
        v
    } else {
        logging::log_warn("settings", &format!("invalid value for {key}: {} (fallback 採用)", logging::redact(raw)));
        fallback
    }
}

/// `mira_settings` から `MiraSettings` 構造体を組み立てて返す。
/// 「1" → true、それ以外 → false」のルールで真偽値を解釈。
/// 値が無いキーは `unwrap_or_default` で空文字扱いとなり、bool は OFF として処理される。
#[tauri::command]
pub fn get_settings(state: State<'_, DbState>) -> Result<MiraSettings, String> {
    let mira = crate::db::lock_mira(&state)?;
    Ok(get_settings_inner(&mira))
}

fn get_settings_inner(mira: &rusqlite::Connection) -> MiraSettings {
    // 単純な「キーで value を引いて文字列で返す」クロージャ。失敗時は空文字
    let get = |key: &str| -> String { mira.query_row("SELECT value FROM mira_settings WHERE key = ?1", [key], |row| row.get(0)).unwrap_or_default() };

    let memo_raw = get("memo_max_length");
    let view_start_raw = get("view_hour_start");
    let view_end_raw = get("view_hour_end");
    let remind_default_raw = get("remind_minutes_before_default");

    MiraSettings {
        font_family: get("font_family"),
        font_scope: get("font_scope"),
        memo_max_length: parse_or_warn("memo_max_length", &memo_raw, u32::try_from(DEFAULT_MEMO_MAX_LENGTH).unwrap_or(1000)),
        transition_enabled: get("transition_enabled") == "1",
        snapshot_enabled: get("snapshot_enabled") == "1",
        onboarding_completed: get("onboarding_completed") == "1",
        reminder_sound_enabled: get("reminder_sound_enabled") == "1",
        view_hour_start: parse_or_warn("view_hour_start", &view_start_raw, DEFAULT_VIEW_HOUR_START),
        view_hour_end: parse_or_warn("view_hour_end", &view_end_raw, DEFAULT_VIEW_HOUR_END),
        remind_minutes_before_default: parse_or_warn("remind_minutes_before_default", &remind_default_raw, DEFAULT_REMIND_MINUTES_BEFORE),
    }
}

/// 任意の設定キーに値を upsert する。bool は呼出側で "1"/"0" 文字列に揃える前提。
/// `ALLOWED_SETTING_KEYS` 外のキーは弾き、bool キーは値域も検証する。
#[tauri::command]
pub fn set_setting(state: State<'_, DbState>, key: String, value: String) -> Result<(), String> {
    let mira = crate::db::lock_mira(&state)?;
    set_setting_inner(&mira, key, value)
}

fn set_setting_inner(mira: &rusqlite::Connection, key: String, value: String) -> Result<(), String> {
    if !ALLOWED_SETTING_KEYS.contains(&key.as_str()) {
        return Err(messages::settings::unknown_key(&key));
    }

    // bool キーは "0" / "1" のみ許容
    if BOOL_SETTING_KEYS.contains(&key.as_str()) && value != "0" && value != "1" {
        return Err(messages::settings::invalid_bool(&key));
    }

    // view_hour_start / view_hour_end は範囲と前後関係を検証する
    if key == "view_hour_start" || key == "view_hour_end" {
        let parsed: u32 = value.parse().map_err(|_| messages::settings::invalid_integer(&key))?;
        // detect_activity_range が 30 まで返すため上限は 30 に合わせる
        if parsed > MAX_VIEW_HOUR {
            return Err(messages::settings::view_hour_out_of_range(&key));
        }
        // 反対側の値と比較し start < end を保証する
        let other_key = if key == "view_hour_start" { "view_hour_end" } else { "view_hour_start" };
        let other: u32 = mira.query_row("SELECT value FROM mira_settings WHERE key = ?1", [other_key], |row| row.get::<_, String>(0)).ok().and_then(|v| v.parse().ok()).unwrap_or_else(|| {
            if other_key == "view_hour_end" {
                DEFAULT_VIEW_HOUR_END
            } else {
                DEFAULT_VIEW_HOUR_START
            }
        });

        let (start, end) = if key == "view_hour_start" { (parsed, other) } else { (other, parsed) };
        if start >= end {
            return Err(messages::settings::invalid_time_order(start, end));
        }
    }

    // memo_max_length は 1..=100000 に制限 (極端値・負値・非数を拒否)
    if key == "memo_max_length" {
        let parsed: u32 = value.parse().map_err(|_| messages::settings::invalid_integer(&key))?;
        if !(1..=MAX_MEMO_LENGTH).contains(&parsed) {
            return Err(messages::settings::memo_max_length_out_of_range(&key, parsed));
        }
    }

    // remind_minutes_before_default の安全側検証
    if key == "remind_minutes_before_default" {
        let parsed: i64 = value.parse().map_err(|_| messages::settings::invalid_integer(&key))?;
        if !(0..=REMIND_MIN_MAX).contains(&parsed) {
            return Err(messages::settings::remind_default_out_of_range(&key, REMIND_MIN_MAX, parsed));
        }
    }

    // value_type を bool キーは 'bool'、それ以外は 'text' で明示記録する。
    let value_type = if BOOL_SETTING_KEYS.contains(&key.as_str()) { "bool" } else { "text" };
    mira.execute("INSERT OR REPLACE INTO mira_settings (key, value, value_type) VALUES (?1, ?2, ?3)", rusqlite::params![key, value, value_type]).map_err(|e| {
        logging::log_error("settings", &format!("set_setting INSERT 失敗 (key={key}): {e}"));
        messages::settings::SAVE_SETTING_FAILED.to_string()
    })?;
    Ok(())
}

fn validate_view_hour_range(start: u32, end: u32) -> Result<(), String> {
    if start > MAX_VIEW_HOUR || end > MAX_VIEW_HOUR {
        return Err(messages::settings::view_hour_range_out_of_range(start, end));
    }
    if start >= end {
        return Err(messages::settings::invalid_time_order(start, end));
    }
    Ok(())
}

/// `view_hour_start` / `view_hour_end` を一度のトランザクションで原子的に更新する
///
/// `set_setting` を 1 キーずつ呼ぶと、片方を更新した直後に
/// 一時的に start >= end になり 2 回目のリクエストがエラーになる詰まりが起きる。
/// このコマンドは両値を 1 トランザクションで書き換え、その内部一貫性を保証する。
#[tauri::command]
pub fn set_view_hour_range(state: State<'_, DbState>, start: u32, end: u32) -> Result<(), String> {
    validate_view_hour_range(start, end)?;
    let mut mira = crate::db::lock_mira(&state)?;
    set_view_hour_range_validated(&mut mira, start, end)
}

#[cfg(test)]
fn set_view_hour_range_inner(mira: &mut rusqlite::Connection, start: u32, end: u32) -> Result<(), String> {
    validate_view_hour_range(start, end)?;
    set_view_hour_range_validated(mira, start, end)
}

fn set_view_hour_range_validated(mira: &mut rusqlite::Connection, start: u32, end: u32) -> Result<(), String> {
    let tx = mira.transaction().map_err(|e| {
        logging::log_error("settings", &format!("view_hour_range transaction 開始失敗: {e}"));
        messages::settings::SAVE_VIEW_HOUR_RANGE_FAILED.to_string()
    })?;
    tx.execute("INSERT OR REPLACE INTO mira_settings (key, value) VALUES ('view_hour_start', ?1)", [start.to_string()]).map_err(|e| {
        logging::log_error("settings", &format!("view_hour_start INSERT 失敗: {e}"));
        messages::settings::SAVE_VIEW_HOUR_RANGE_FAILED.to_string()
    })?;
    tx.execute("INSERT OR REPLACE INTO mira_settings (key, value) VALUES ('view_hour_end', ?1)", [end.to_string()]).map_err(|e| {
        logging::log_error("settings", &format!("view_hour_end INSERT 失敗: {e}"));
        messages::settings::SAVE_VIEW_HOUR_RANGE_FAILED.to_string()
    })?;
    tx.commit().map_err(|e| {
        logging::log_error("settings", &format!("view_hour_range commit 失敗: {e}"));
        messages::settings::SAVE_VIEW_HOUR_RANGE_FAILED.to_string()
    })?;
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::too_many_lines)]
mod tests {
    include!("settings_tests.rs");
}

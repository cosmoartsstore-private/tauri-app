// 端末設定（テーマ・取込マッピング・表示列・最終位置）の検証と永続化。

use crate::commands::backup::{lock_pending_data_restore, unique_uncreated_path};
use crate::constants::{DEVICE_SETTINGS_DB_FILE, DEVICE_SETTING_KEYS, SQLITE_BUSY_TIMEOUT};
use crate::messages;
use crate::models::DataBackupDeviceSettings;
use crate::platform::paths::{lock_work_session_lifecycle, resolve_data_root, validate_event_name, DATA_RESTORE_TOKEN_FILE};
use crate::utils::{has_exact_json_keys, is_hex_color, is_json_integer_in_range};
use std::collections::HashSet;
use std::fs::OpenOptions;
use std::path::Path;

// 端末設定はDataと同じ置換単位に含める。SQLiteのtransactionが確定するまで保存成功を返さない。
pub(crate) const DEVICE_SETTINGS_SCHEMA: &str = "CREATE TABLE device_settings (key TEXT PRIMARY KEY, value TEXT)";

pub(crate) fn parse_setting_json(raw: &str, setting_name: &str) -> Result<serde_json::Value, String> {
    serde_json::from_str(raw).map_err(|_| messages::parse_setting_json::backup_device_settings_invalid(&setting_name))
}

pub(crate) fn validate_theme_customization_setting(raw: &str) -> Result<(), String> {
    let value = parse_setting_json(raw, "stargazer_theme_customization")?;
    if !has_exact_json_keys(&value, &["dark", "skyblue"]) {
        return Err(messages::validate_theme_customization_setting::BACKUP_THEME_SETTINGS_INVALID.to_string());
    }
    let dark = &value["dark"];
    let skyblue = &value["skyblue"];
    if !has_exact_json_keys(dark, &["accent", "colors", "direction", "intensity"])
        || !dark["accent"].as_str().is_some_and(is_hex_color)
        || !dark["colors"].as_array().is_some_and(|colors| (1..=5).contains(&colors.len()) && colors.iter().all(|color| color.as_str().is_some_and(is_hex_color)))
        || !is_json_integer_in_range(&dark["direction"], 0, 360)
        || !is_json_integer_in_range(&dark["intensity"], 0, 100)
        || !has_exact_json_keys(skyblue, &["hue"])
        || !is_json_integer_in_range(&skyblue["hue"], 0, 360)
    {
        return Err(messages::validate_theme_customization_setting::BACKUP_THEME_SETTINGS_INVALID.to_string());
    }
    Ok(())
}

pub(crate) fn validate_import_mapping_setting(raw: &str) -> Result<(), String> {
    let value = parse_setting_json(raw, "stargazer_import_column_mappings")?;
    if !has_exact_json_keys(&value, &["version", "entries"]) || value["version"].as_i64() != Some(1) {
        return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
    }
    let Some(entries) = value["entries"].as_array() else {
        return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
    };
    for entry in entries {
        if !has_exact_json_keys(entry, &["headers", "mapping"]) {
            return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
        }
        let Some(headers) = entry["headers"].as_array() else {
            return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
        };
        if !headers.iter().all(serde_json::Value::is_string) {
            return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
        }
        let mapping = &entry["mapping"];
        if !has_exact_json_keys(mapping, &["name", "x_id", "vrc_url", "cast1", "cast2", "cast3", "castInputType"]) || !matches!(mapping["castInputType"].as_str(), Some("single" | "multiple")) {
            return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
        }
        for key in ["name", "x_id", "vrc_url", "cast1", "cast2", "cast3"] {
            let Some(index) = mapping[key].as_i64() else {
                return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
            };
            if index < -1 || (index >= 0 && usize::try_from(index).ok().is_none_or(|idx| idx >= headers.len())) {
                return Err(messages::validate_import_mapping_setting::BACKUP_IMPORT_MAPPING_SETTINGS_INVALID.to_string());
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_applicant_display_column_setting(raw: &str) -> Result<(), String> {
    let value = parse_setting_json(raw, "stargazer_applicant_display_columns")?;
    if !has_exact_json_keys(&value, &["version", "entries"]) || value["version"].as_i64() != Some(1) {
        return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
    }
    let Some(entries) = value["entries"].as_array() else {
        return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
    };
    let mut stored_schemas = HashSet::new();
    for entry in entries {
        if !has_exact_json_keys(entry, &["schema", "selectedColumnIds"]) {
            return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
        }
        let Some(schema) = entry["schema"].as_array() else {
            return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
        };
        if !schema.iter().all(serde_json::Value::is_string) {
            return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
        }
        let schema_key = serde_json::to_string(schema).map_err(|_| messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string())?;
        if !stored_schemas.insert(schema_key) {
            return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_DUPLICATE.to_string());
        }
        let Some(selected_column_ids) = entry["selectedColumnIds"].as_array() else {
            return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
        };
        let mut stored_column_ids = HashSet::new();
        for value in selected_column_ids {
            let Some(column_id) = value.as_str() else {
                return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
            };
            if !stored_column_ids.insert(column_id) {
                return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_DUPLICATE.to_string());
            }
            if column_id == "vrc_url" {
                continue;
            }
            let Some(index_text) = column_id.strip_prefix("raw_extra:") else {
                return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
            };
            let Ok(index) = index_text.parse::<usize>() else {
                return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
            };
            if column_id != format!("raw_extra:{index}") || index >= schema.len() {
                return Err(messages::validate_applicant_display_column_setting::BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID.to_string());
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_device_setting_values(settings: &DataBackupDeviceSettings) -> Result<(), String> {
    if let Some(theme_id) = &settings.stargazer_theme_id {
        if !matches!(theme_id.as_str(), "dark" | "skyblue") {
            return Err(messages::validate_device_setting_values::BACKUP_THEME_SETTINGS_INVALID.to_string());
        }
    }
    if let Some(customization) = &settings.stargazer_theme_customization {
        validate_theme_customization_setting(customization)?;
    }
    if let Some(mapping) = &settings.stargazer_import_column_mappings {
        validate_import_mapping_setting(mapping)?;
    }
    if let Some(display_columns) = &settings.stargazer_applicant_display_columns {
        validate_applicant_display_column_setting(display_columns)?;
    }
    if let Some(last_location) = &settings.stargazer_last_location {
        let value = parse_setting_json(last_location, "stargazer:lastLocation")?;
        if !has_exact_json_keys(&value, &["eventName"]) {
            return Err(messages::validate_device_setting_values::BACKUP_EVENT_SETTINGS_INVALID.to_string());
        }
        let Some(event_name) = value["eventName"].as_str() else {
            return Err(messages::validate_device_setting_values::BACKUP_EVENT_SETTINGS_INVALID.to_string());
        };
        validate_event_name(event_name).map_err(|_| messages::validate_device_setting_values::BACKUP_EVENT_SETTINGS_INVALID.to_string())?;
    }
    Ok(())
}

pub(crate) fn validate_device_settings(settings: &DataBackupDeviceSettings, event_names: &[String]) -> Result<(), String> {
    validate_device_setting_values(settings)?;
    if let Some(location) = &settings.stargazer_last_location {
        let value = parse_setting_json(location, "stargazer:lastLocation")?;
        let Some(name) = value["eventName"].as_str() else {
            return Err(messages::validate_device_setting_values::BACKUP_EVENT_SETTINGS_INVALID.to_string());
        };
        if !event_names.iter().any(|event| event == name) {
            return Err(messages::validate_device_settings::BACKUP_EVENT_MISSING.to_string());
        }
    }
    Ok(())
}

pub(crate) fn read_device_settings_connection(conn: &rusqlite::Connection) -> Result<DataBackupDeviceSettings, String> {
    let schema: Vec<(String, String, String)> = conn
        .prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
        .and_then(|mut statement| statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?.collect())
        .map_err(|error| messages::read_device_settings_connection::save_device_settings_verify_failed(&error))?;
    let normalized = |sql: &str| sql.split_whitespace().collect::<String>().trim_end_matches(';').to_owned();
    if schema.len() != 1 || schema[0].0 != "table" || schema[0].1 != "device_settings" || normalized(&schema[0].2) != normalized(DEVICE_SETTINGS_SCHEMA) {
        return Err(messages::read_device_settings_connection::SAVE_DEVICE_SETTINGS_INVALID.to_string());
    }
    let rows: Vec<(String, Option<String>)> = conn
        .prepare("SELECT key, value FROM device_settings ORDER BY key")
        .and_then(|mut statement| statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?.collect())
        .map_err(|error| messages::read_device_settings_connection::save_device_settings_read_failed(&error))?;
    if rows.len() != DEVICE_SETTING_KEYS.len() || rows.iter().any(|(key, _)| !DEVICE_SETTING_KEYS.contains(&key.as_str())) {
        return Err(messages::read_device_settings_connection::SAVE_DEVICE_SETTINGS_INVALID.to_string());
    }
    let object = rows.into_iter().map(|(key, value)| (key, value.map_or(serde_json::Value::Null, serde_json::Value::String))).collect::<serde_json::Map<_, _>>();
    let settings: DataBackupDeviceSettings = serde_json::from_value(serde_json::Value::Object(object)).map_err(|_| messages::read_device_settings_connection::INVALID_DEVICE_SETTINGS_FORMAT.to_string())?;
    validate_device_setting_values(&settings).map_err(|_| messages::read_device_settings_connection::SAVE_DEVICE_SETTINGS_INVALID.to_string())?;
    Ok(settings)
}

pub(crate) fn read_device_settings_at(data_root: &Path) -> Result<DataBackupDeviceSettings, String> {
    let path = data_root.join(DEVICE_SETTINGS_DB_FILE);
    if !path.try_exists().map_err(|error| messages::read_device_settings_at::device_settings_destination_save_verify_failed(&error))? {
        if data_root.join(DATA_RESTORE_TOKEN_FILE).try_exists().map_err(|error| messages::read_device_settings_at::device_settings_verify_failed(&error))? {
            return Err(messages::read_device_settings_at::DEVICE_SETTINGS_INVALID.to_string());
        }
        return Ok(DataBackupDeviceSettings::default());
    }
    let conn = rusqlite::Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|error| messages::read_device_settings_at::save_device_settings_open_failed(&error))?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(|error| messages::read_device_settings_at::device_settings_prepare_failed(&error))?;
    read_device_settings_connection(&conn)
}

pub(crate) fn persist_device_settings_at(data_root: &Path, settings: &DataBackupDeviceSettings) -> Result<(), String> {
    validate_device_setting_values(settings).map_err(|_| messages::persist_device_settings_at::SAVE_DEVICE_SETTINGS_INVALID.to_string())?;
    let destination = data_root.join(DEVICE_SETTINGS_DB_FILE);
    let exists = destination.try_exists().map_err(|error| messages::persist_device_settings_at::device_settings_destination_save_verify_failed(&error))?;
    let temporary = if exists {
        None
    } else {
        std::fs::create_dir_all(data_root).map_err(|error| messages::persist_device_settings_at::device_settings_destination_save_create_failed(&error))?;
        let path = unique_uncreated_path(data_root, ".stargazer-device-settings-writing")?;
        drop(OpenOptions::new().write(true).create_new(true).open(&path).map_err(|error| messages::persist_device_settings_at::device_settings_file_create_failed(&error))?);
        Some(path)
    };
    let path = temporary.as_deref().unwrap_or(&destination);
    let result = (|| {
        let mut conn = rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|error| messages::persist_device_settings_at::device_settings_save_open_failed(&error))?;
        conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(|error| messages::persist_device_settings_at::device_settings_save_prepare_failed(&error))?;
        if exists {
            read_device_settings_connection(&conn)?;
        }
        // 変更後の値がcommandの成功後にも残るよう、OSへ確定する同期modeを使用する。
        conn.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;").map_err(|error| messages::persist_device_settings_at::device_settings_prepare_failed(&error))?;
        let tx = conn.transaction().map_err(|error| messages::persist_device_settings_at::device_settings_save_begin_failed(&error))?;
        if !exists {
            tx.execute_batch(DEVICE_SETTINGS_SCHEMA).map_err(|error| messages::persist_device_settings_at::device_settings_save_serialized_format_create_failed(&error))?;
        }
        tx.execute("DELETE FROM device_settings", []).map_err(|error| messages::persist_device_settings_at::device_settings_update_failed(&error))?;
        let object = serde_json::to_value(settings).map_err(|error| messages::persist_device_settings_at::device_settings_save_serialized_format_convert_failed(&error))?;
        for key in DEVICE_SETTING_KEYS {
            tx.execute("INSERT INTO device_settings (key, value) VALUES (?1, ?2)", rusqlite::params![key, object[key].as_str()]).map_err(|error| messages::persist_device_settings_at::device_settings_update_failed(&error))?;
        }
        tx.commit().map_err(|error| messages::persist_device_settings_at::device_settings_commit_failed(&error))?;
        drop(conn);
        if temporary.is_some() {
            std::fs::rename(path, &destination).map_err(|error| messages::persist_device_settings_at::device_settings_publish_failed(&error))?;
        }
        Ok(())
    })();
    if result.is_err() {
        if let Some(temporary) = temporary {
            let _ = std::fs::remove_file(temporary);
        }
    }
    result
}

/** React起動前に、Dataと同じ保存単位の端末設定を読み込む。旧localStorageへのfallbackは行わない。 */
#[tauri::command]
pub(crate) fn get_device_settings() -> Result<DataBackupDeviceSettings, String> {
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    read_device_settings_at(&resolve_data_root())
}

/** 通常操作の1設定だけを更新し、他の設定を保持してディスクへ確定する。 */
#[tauri::command]
pub(crate) fn set_device_setting(key: String, value: Option<String>) -> Result<(), String> {
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    if lock_pending_data_restore()?.is_some() {
        return Err(messages::set_device_setting::BACKUP_RESTORE_DEVICE_SETTINGS_PREPARE_FAILED.to_string());
    }
    let data_root = resolve_data_root();
    let mut settings = read_device_settings_at(&data_root)?;
    let setting = match key.as_str() {
        "stargazer_theme_id" => &mut settings.stargazer_theme_id,
        "stargazer_theme_customization" => &mut settings.stargazer_theme_customization,
        "stargazer_import_column_mappings" => &mut settings.stargazer_import_column_mappings,
        "stargazer_applicant_display_columns" => &mut settings.stargazer_applicant_display_columns,
        "stargazer:lastLocation" => &mut settings.stargazer_last_location,
        _ => return Err(messages::set_device_setting::DEVICE_SETTINGS_INVALID.to_string()),
    };
    // 確定済みの値を再選択しても、再起動や復元失敗後の保存状態を更新しない。
    if *setting == value {
        return Ok(());
    }
    *setting = value;
    persist_device_settings_at(&data_root, &settings)
}

// StellaRecord 連携（検出・登録・登録解除）および外部 URL 起動コマンド。

use crate::constants::{APP_NAME, SQLITE_BUSY_TIMEOUT};
use crate::messages;
use std::path::Path;
use tauri::Manager;

// StellaRecord が所有する外部連携schema。登録処理だけで利用し、Stargazer内のDB設計とは共有しない。
pub(crate) const APPS_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS apps (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    path            TEXT NOT NULL UNIQUE,
    icon            BLOB,
    registered_at   DATETIME DEFAULT (datetime('now', 'localtime'))
);
";

pub(crate) fn get_stellarecord_db_path() -> Option<String> {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(r"Software\CosmoArtsStore\StellaRecord").ok()?;

    let explicit_db = key.get_value::<String, _>("DbPath").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let install_db =
        key.get_value::<String, _>("InstallLocation").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).map(|dir| std::path::PathBuf::from(dir).join("Data").join("db").join("stellarecord.db").to_string_lossy().into_owned());

    // 明示設定の DbPath が実在すれば最優先する。
    if let Some(ref path) = explicit_db {
        if Path::new(path).exists() {
            return Some(path.clone());
        }
    }
    // 次に InstallLocation 配下の標準配置を探索する。
    if let Some(ref path) = install_db {
        if Path::new(path).exists() {
            return Some(path.clone());
        }
    }
    explicit_db.or(install_db)
}

#[tauri::command]
pub(crate) fn check_stellarecord_available() -> bool {
    get_stellarecord_db_path().is_some_and(|path| Path::new(&path).exists())
}

#[tauri::command]
pub(crate) fn register_to_stellarecord(app: tauri::AppHandle) -> Result<(), String> {
    let db_path = get_stellarecord_db_path().ok_or_else(|| messages::register_to_stellarecord::FAILED.to_string())?;

    let conn = rusqlite::Connection::open(&db_path).map_err(|e| messages::register_to_stellarecord::database_open_failed(&e))?;
    let _ = conn.busy_timeout(SQLITE_BUSY_TIMEOUT);
    conn.execute_batch(APPS_SCHEMA).map_err(|e| messages::register_to_stellarecord::table_create_failed(&e))?;

    let exe_path = std::env::current_exe().map_err(|e| messages::register_to_stellarecord::path_read_failed(&e))?;

    let icon_data: Option<Vec<u8>> = app.path().resource_dir().ok().map(|dir| dir.join("icons").join("128x128.png")).and_then(|path| std::fs::read(&path).ok());

    conn.execute(
        "INSERT INTO apps (name, description, path, icon)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(path) DO UPDATE SET
             name = excluded.name,
             description = excluded.description,
             icon = excluded.icon",
        rusqlite::params![APP_NAME, messages::register_to_stellarecord::EVENT_LOTTERY_CAST_MATCHING_TEXT, exe_path.to_string_lossy().to_string(), icon_data],
    )
    .map_err(|e| messages::register_to_stellarecord::registration_failed(&e))?;

    Ok(())
}

#[tauri::command]
pub(crate) fn unregister_from_stellarecord() -> Result<(), String> {
    let db_path = get_stellarecord_db_path().ok_or_else(|| messages::unregister_from_stellarecord::NOT_INSTALLED.to_string())?;
    if !Path::new(&db_path).exists() {
        return Ok(());
    }

    let conn = rusqlite::Connection::open(&db_path).map_err(|e| messages::unregister_from_stellarecord::database_open_failed(&e))?;
    let _ = conn.busy_timeout(SQLITE_BUSY_TIMEOUT);
    let exe_path = std::env::current_exe().map_err(|e| messages::unregister_from_stellarecord::path_read_failed(&e))?;
    unregister_from_stellarecord_conn(&conn, &exe_path.to_string_lossy())
}

pub(crate) fn unregister_from_stellarecord_conn(conn: &rusqlite::Connection, exe_str: &str) -> Result<(), String> {
    let has_apps_table: bool =
        conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'apps')", [], |row| row.get::<_, i64>(0)).map_err(|e| messages::unregister_from_stellarecord::unregistration_failed(&e))? == 1;
    if !has_apps_table {
        return Ok(());
    }

    conn.execute("DELETE FROM apps WHERE path = ?1", rusqlite::params![exe_str]).map_err(|e| messages::unregister_from_stellarecord::unregistration_failed(&e))?;
    Ok(())
}

#[tauri::command]
pub(crate) fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err(messages::open_external_url::FAILED.to_string());
    }
    open_url_with_system(trimmed)
}

pub(crate) fn open_url_with_system(url: &str) -> Result<(), String> {
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| messages::open_url_with_system::failed(&e))
}

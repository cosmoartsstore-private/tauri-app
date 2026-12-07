//! `StellaRecord` との連携コマンド。
//! - `StellaRecord` DB の存在確認 (`check_stellarecord_available`)
//! - `StellaRecord` の `apps` テーブルへ Mira 自身を登録 / 解除
//!
//! Mira から `StellaRecord` 領域への書き込み (`apps` テーブル) は最小限に抑える。

use rusqlite::Connection;
use tauri::Manager;

use crate::constants::{APP_DESCRIPTION, APP_NAME, SQLITE_BUSY_TIMEOUT};
use crate::db::stellarecord_db::find_stellarecord_db_path;
use crate::messages;
use crate::utils::errors::db_err;

/// `StellaRecord` 本体 (`stellarecord/src-tauri/src/db/schema.rs`) と一致させた `apps` テーブル定義。
const APPS_SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS apps (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    path            TEXT NOT NULL UNIQUE,
    icon            BLOB,
    registered_at   DATETIME DEFAULT (datetime('now', 'localtime'))
);
";

/// `StellaRecord` DB ファイルの実在を確認する (UI の接続状態判定で使う)。
#[tauri::command]
pub fn check_stellarecord_available() -> bool {
    find_stellarecord_db_path().is_some_and(|p| std::path::Path::new(&p).exists())
}

/// `StellaRecord` に Mira を登録する。
/// 既存レコードの `(name, description, icon)` がすべて一致している場合は不要な書込みを省く。
#[tauri::command]
pub fn register_to_stellarecord(app: tauri::AppHandle) -> Result<String, String> {
    let db_path = find_stellarecord_db_path().ok_or_else(|| messages::stellarecord::NOT_INSTALLED.to_string())?;

    let conn = Connection::open(&db_path).map_err(db_err("stellarecord", messages::stellarecord::DB_OPEN_FAILED))?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(db_err("stellarecord", messages::stellarecord::DB_PREPARE_FAILED))?;

    let exe_path = std::env::current_exe().map_err(db_err("stellarecord", messages::stellarecord::EXE_PATH_FAILED))?;
    let exe_str = exe_path.to_string_lossy().to_string();
    let icon_data = load_app_icon(&app);

    register_to_stellarecord_conn(&conn, &exe_str, icon_data)
}

fn register_to_stellarecord_conn(conn: &Connection, exe_str: &str, icon_data: Option<Vec<u8>>) -> Result<String, String> {
    conn.execute_batch(APPS_SCHEMA).map_err(db_err("stellarecord", messages::stellarecord::TABLE_PREPARE_FAILED))?;

    // 既存レコードの (name, description, icon) を path で取得 (UNIQUE が path のため)
    let existing: Option<(String, String, Option<Vec<u8>>)> = conn.query_row("SELECT name, description, icon FROM apps WHERE path = ?1", [exe_str], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).ok();

    if let Some((cur_name, cur_desc, cur_icon)) = existing {
        if cur_name == APP_NAME && cur_desc == APP_DESCRIPTION && cur_icon == icon_data {
            return Ok(messages::stellarecord::ALREADY_REGISTERED.to_string());
        }
    }

    conn.execute(
        "INSERT INTO apps (name, description, path, icon)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(path) DO UPDATE SET
             name = excluded.name,
             description = excluded.description,
             icon = excluded.icon",
        rusqlite::params![APP_NAME, APP_DESCRIPTION, exe_str, icon_data],
    )
    .map_err(db_err("stellarecord", messages::stellarecord::REGISTER_FAILED))?;

    Ok(messages::stellarecord::REGISTERED.to_string())
}

/// `StellaRecord` の `apps` テーブルから Mira を登録解除する。
#[tauri::command]
pub fn unregister_from_stellarecord() -> Result<String, String> {
    let db_path = find_stellarecord_db_path().ok_or_else(|| messages::stellarecord::NOT_INSTALLED.to_string())?;

    if !std::path::Path::new(&db_path).exists() {
        return Ok(messages::stellarecord::UNREGISTER_SKIPPED_NO_DB.to_string());
    }

    let conn = Connection::open(&db_path).map_err(db_err("stellarecord", messages::stellarecord::DB_OPEN_FAILED))?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(db_err("stellarecord", messages::stellarecord::DB_PREPARE_FAILED))?;

    let exe_path = std::env::current_exe().map_err(db_err("stellarecord", messages::stellarecord::EXE_PATH_FAILED))?;
    let exe_str = exe_path.to_string_lossy().to_string();
    unregister_from_stellarecord_conn(&conn, &exe_str)
}

fn unregister_from_stellarecord_conn(conn: &Connection, exe_str: &str) -> Result<String, String> {
    conn.execute("DELETE FROM apps WHERE path = ?1", rusqlite::params![exe_str]).map_err(db_err("stellarecord", messages::stellarecord::UNREGISTER_FAILED))?;

    Ok(messages::stellarecord::UNREGISTERED.to_string())
}

/// アプリアイコン (`128x128.png`) をリソース配下から読み出して BLOB として返す。
fn load_app_icon(app: &tauri::AppHandle) -> Option<Vec<u8>> {
    app.path().resource_dir().ok().map(|dir| dir.join("icons").join("128x128.png")).and_then(|path| std::fs::read(&path).ok())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::too_many_lines)]
mod tests {
    include!("stellarecord_tests.rs");
}

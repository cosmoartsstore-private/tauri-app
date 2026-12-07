//! Mira 専用 `SQLite` DB のオープン・初期化。
//! データディレクトリは 3 段階フォールバック (レジストリ `InstallLocation` → exe 隣 →
//! `LOCALAPPDATA\CosmoArtsStore\Mira\Data`) で決定し、WAL モード + `foreign_keys` ON で開く。
//! スキーマ DDL とマイグレーションは [`super::migrations`] に委譲する。

use rusqlite::{Connection, Result};
use std::path::PathBuf;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use super::migrations;
use crate::constants::{APP_NAME, DATABASE_DIRECTORY, DATA_DIRECTORY, INSTALL_LOCATION_VALUE, MIRA_DB_FILE, MIRA_REGISTRY_KEY, PUBLISHER_NAME, SQLITE_BUSY_TIMEOUT};

/// Mira のデータディレクトリを 3 段階フォールバックで決定する。
/// 1. レジストリ `InstallLocation\Data` (正規インストール)
/// 2. 実行ファイルと同階層の `Data` (ポータブル / 開発ビルド)
/// 3. `%LOCALAPPDATA%\CosmoArtsStore\Mira\Data` (最終フォールバック)
pub(crate) fn resolve_data_root() -> PathBuf {
    if let Some(install_dir) = get_install_location() {
        return PathBuf::from(install_dir).join(DATA_DIRECTORY);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            return parent.join(DATA_DIRECTORY);
        }
    }
    let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".to_string());
    let fallback = PathBuf::from(local_app_data).join(PUBLISHER_NAME).join(APP_NAME).join(DATA_DIRECTORY);
    crate::utils::logging::log_warn("mira_db", &format!("InstallLocation 未取得; LOCALAPPDATA フォールバックを使用 [{}]", fallback.display()));
    fallback
}

/// `mira.db` のフルパスを返す。存在しなければ親ディレクトリを作成する。
pub fn get_db_path() -> PathBuf {
    let dir = resolve_data_root().join(DATABASE_DIRECTORY);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        crate::utils::logging::log_warn("mira_db", &format!("DB 親ディレクトリ作成失敗 (継続) [{}]: {e}", dir.display()));
    }
    dir.join(MIRA_DB_FILE)
}

/// インストーラが書いたレジストリから `InstallLocation` を取り出す。
fn get_install_location() -> Option<String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(MIRA_REGISTRY_KEY).ok()?;
    let install_dir: String = key.get_value(INSTALL_LOCATION_VALUE).ok()?;
    if install_dir.trim().is_empty() {
        return None;
    }
    Some(install_dir)
}

/// Mira DB を開く（無ければ作成）。
/// - WAL: 並列読み + 書きを許すジャーナルモード。長時間ロックを避けるため必須。
/// - `foreign_keys`: `SQLite` はデフォルトで FK 無効なので明示的に ON にする。
/// - 続けて `migrations::run` でテーブル作成・カラム追加・デフォルト設定投入を行う。
pub fn open_or_create() -> Result<Connection> {
    let path = get_db_path();
    open_at_path(&path)
}

fn open_at_path(path: &std::path::Path) -> Result<Connection> {
    let conn = Connection::open(path)?;

    // 並列ハンドラ間のロック衝突で即時 SQLITE_BUSY を返さないよう、5 秒の待機を許容する。
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT)?;
    // WAL 失敗時は rollback journal でも整合性を保てるため警告のみで継続し、
    // foreign_keys 失敗時は参照整合性が崩れるため致命エラーとして中断する。
    if let Err(e) = conn.execute_batch("PRAGMA journal_mode = WAL;") {
        crate::utils::logging::log_warn("db", &format!("WAL mode 設定失敗: {e}"));
    }
    if let Err(e) = conn.execute_batch("PRAGMA foreign_keys = ON;") {
        crate::utils::logging::log_error("db", &format!("foreign_keys 設定失敗 (fatal): {e}"));
        return Err(e);
    }

    migrations::run(&conn)?;

    Ok(conn)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::too_many_lines)]
mod tests {
    include!("mira_db_tests.rs");
}

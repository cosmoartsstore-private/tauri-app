//! `StellaRecord` DB への読み取り専用接続ヘルパー。
//! レジストリ `HKCU\Software\CosmoArtsStore\StellaRecord` の `DbPath` を優先し、
//! 未設定または未実在時は `InstallLocation\Data\db\stellarecord.db` にフォールバックする。
//! `StellaRecord` 未インストール時は `None` を返し、Mira の主機能は引き続き動く。

use rusqlite::{Connection, OpenFlags};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use crate::constants::{DATABASE_DIRECTORY, DATA_DIRECTORY, DB_PATH_VALUE, INSTALL_LOCATION_VALUE, SQLITE_BUSY_TIMEOUT, STELLARECORD_DB_FILE, STELLARECORD_REGISTRY_KEY};

/// `StellaRecord` DB に読み取り専用で接続を試みる。未インストール/ファイル無し時は `None`。
///
/// フラグの意図:
/// - `SQLITE_OPEN_READ_ONLY`: 他アプリ (Mira) の書込みで `StellaRecord` 本体を壊さないため。
/// - 加えて実行時 PRAGMA `query_only = ON` で SELECT 以外をブロックし、二重に書込み事故を防ぐ。
pub fn try_connect() -> Option<Connection> {
    let db_path = find_stellarecord_db_path()?;
    connect_readonly(&db_path)
}

fn connect_readonly(db_path: &str) -> Option<Connection> {
    if !std::path::Path::new(db_path).exists() {
        return None;
    }

    // NO_MUTEX は使用しない (デフォルトの SERIALIZED モードで多重アクセスを直列化させる)
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;

    // StellaRecord 側の書込で一時的にロックがかかった場合に備え、5 秒の待機を許容する。
    if let Err(e) = conn.busy_timeout(SQLITE_BUSY_TIMEOUT) {
        crate::utils::logging::log_warn("stellarecord_db", &format!("busy_timeout 設定失敗 (継続): {e}"));
    }
    // query_only = ON で SELECT 以外を一律拒否し、read_uncommitted = OFF で既定分離レベルを明示する。
    if let Err(e) = conn.execute_batch(
        "PRAGMA query_only = ON;
         PRAGMA read_uncommitted = OFF;",
    ) {
        crate::utils::logging::log_warn("stellarecord_db", &format!("PRAGMA 設定失敗 (継続): {e}"));
    }

    Some(conn)
}

/// `StellaRecord` DB のパスをレジストリから引く。
/// `StellaRecord` 本体と同じ優先順 (`DbPath` 優先 → `InstallLocation\Data\db\stellarecord.db` フォールバック) で解決する。
pub(crate) fn find_stellarecord_db_path() -> Option<String> {
    find_stellarecord_db_path_from(STELLARECORD_REGISTRY_KEY)
}

fn find_stellarecord_db_path_from(subkey: &str) -> Option<String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(subkey).ok()?;

    let explicit_db = key.get_value::<String, _>(DB_PATH_VALUE).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let install_db = key
        .get_value::<String, _>(INSTALL_LOCATION_VALUE)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|dir| std::path::PathBuf::from(dir).join(DATA_DIRECTORY).join(DATABASE_DIRECTORY).join(STELLARECORD_DB_FILE).to_string_lossy().into_owned());

    // 明示設定の DbPath が実在すれば最優先する。
    if let Some(ref path) = explicit_db {
        if std::path::Path::new(path).exists() {
            return Some(path.clone());
        }
    }
    // 既定配置の <InstallLocation>\Data\db\stellarecord.db が実在すれば使用する。
    if let Some(ref path) = install_db {
        if std::path::Path::new(path).exists() {
            return Some(path.clone());
        }
    }
    // まだ DB ファイルが生成されていない場合は DbPath → InstallLocation の順で解決先を返す。
    explicit_db.or(install_db)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::too_many_lines)]
mod tests {
    include!("stellarecord_db_tests.rs");
}

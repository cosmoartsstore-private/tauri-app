// データ・キャッシュ・イベント・セッションのパス解決と進行中セッションのライフサイクル管理。

use crate::constants::{APP_NAME, CACHE_DIR, DATA_DIR, INSTALL_LOCATION_VALUE, PUBLISHER_NAME, REGISTRY_KEY_PATH, SHARED_DIR, WEBVIEW_DATA_DIR};
use crate::messages;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

pub(crate) const IN_PROGRESS_SESSION_MARKER: &str = ".stargazer-in-progress";

pub(crate) const DATA_RESTORE_TOKEN_FILE: &str = ".stargazer-settings-restore-token";

pub(crate) const MAX_STAGING_DIRECTORY_ATTEMPTS: usize = 64;

// SQL schemaのCHECK制約と同じ方式だけをcommand境界で受け付ける。
pub(crate) const SUPPORTED_MATCHING_TYPE_CODES: [&str; 4] = ["M000", "M001", "M002", "M003"];

pub(crate) static STAGING_DIRECTORY_SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub(crate) static WORK_SESSION_LIFECYCLE_LOCK: Mutex<()> = Mutex::new(());

pub(crate) static EVENT_DB_LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();

pub(crate) static STARTUP_SESSION_CLEANUP_ERROR: OnceLock<Option<String>> = OnceLock::new();

/** 同一イベントの SQLite 接続の並列 open/close による Windows WAL 競合を防ぐ。 */
pub(crate) fn with_event_db_lock<T>(event_name: &str, operation: impl FnOnce() -> T) -> T {
    let key = event_name.to_ascii_lowercase();
    let lock = {
        let map = EVENT_DB_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
        let mut guard = map.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        Arc::clone(guard.entry(key).or_insert_with(|| Arc::new(Mutex::new(()))))
    };
    let _event_guard = lock.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    operation()
}

pub(crate) fn resolve_app_root() -> PathBuf {
    if let Some(install_dir) = get_install_location() {
        return PathBuf::from(install_dir);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            return parent.to_path_buf();
        }
    }
    let local = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| r"C:\ProgramData".to_string());
    PathBuf::from(local).join(PUBLISHER_NAME).join(APP_NAME)
}

pub(crate) fn resolve_data_root() -> PathBuf {
    resolve_app_root().join(DATA_DIR)
}

pub(crate) fn resolve_webview_data_root() -> PathBuf {
    resolve_app_root().join(CACHE_DIR).join(WEBVIEW_DATA_DIR)
}

pub(crate) fn get_install_location() -> Option<String> {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let key = hkcu.open_subkey(REGISTRY_KEY_PATH).ok()?;
    key.get_value::<String, _>(INSTALL_LOCATION_VALUE).ok()
}

pub(crate) fn is_windows_reserved_event_name(name: &str) -> bool {
    let normalized = name.to_ascii_uppercase();
    matches!(normalized.as_str(), "CON" | "PRN" | "AUX" | "NUL") || normalized.strip_prefix("COM").or_else(|| normalized.strip_prefix("LPT")).is_some_and(|number| matches!(number, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"))
}

/** Frontendと同じ規則で、イベント名をWindowsのパス構成要素として制限する。 */
pub(crate) fn validate_event_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err(messages::validate_event_name::EVENT_TEXT.to_string());
    }
    if !name.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_') {
        return Err(messages::validate_event_name::INVALID_EVENT_NAME_CHARACTERS.to_string());
    }
    if name.chars().count() > 64 {
        return Err(messages::validate_event_name::EVENT_NAME_TOO_LONG.to_string());
    }
    if is_windows_reserved_event_name(name) {
        return Err(messages::validate_event_name::NAME_DIRECTORY_FAILED.to_string());
    }
    Ok(())
}

pub(crate) fn is_event_directory_name(name: &str) -> bool {
    validate_event_name(name).is_ok()
}

// timestampはパスの一部になるため、std::fsへ渡す前に14桁ASCII数字だけへ制限する。
// ".."や区切り文字を含む入力をここで拒否し、directoryトラバーサルを防ぐ。
pub(crate) fn validate_timestamp(ts: &str) -> Result<(), String> {
    if ts.len() != 14 {
        return Err(messages::validate_timestamp::TIMESTAMP_TEXT.to_string());
    }
    if !ts.bytes().all(|b| b.is_ascii_digit()) {
        return Err(messages::validate_timestamp::INVALID_TIMESTAMP_CHARACTERS.to_string());
    }
    Ok(())
}

pub(crate) fn event_dir(event_name: &str) -> PathBuf {
    resolve_data_root().join(event_name)
}

pub(crate) fn event_shared_dir(event_name: &str) -> PathBuf {
    event_dir(event_name).join(SHARED_DIR)
}

pub(crate) fn event_shared_db_path(event_name: &str) -> PathBuf {
    event_shared_dir(event_name).join("db").join("stargazer.db")
}

pub(crate) fn session_dir(event_name: &str, timestamp: &str) -> PathBuf {
    event_dir(event_name).join(timestamp)
}

pub(crate) fn session_db_path(event_name: &str, timestamp: &str) -> PathBuf {
    session_dir(event_name, timestamp).join("db").join("stargazer.db")
}

pub(crate) fn session_in_progress_marker_path(event_name: &str, timestamp: &str) -> PathBuf {
    session_dir(event_name, timestamp).join(IN_PROGRESS_SESSION_MARKER)
}

pub(crate) fn now_local_timestamp() -> String {
    use chrono::Local;
    Local::now().format("%Y%m%d%H%M%S").to_string()
}

pub(crate) fn list_event_names_at(root: &Path) -> std::io::Result<Vec<String>> {
    let entries = match std::fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };

    let mut names = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let has_shared_db = entry.path().join(SHARED_DIR).join("db").join("stargazer.db").is_file();
        if is_event_directory_name(&name) && has_shared_db {
            names.push(name);
        }
    }

    names.sort();
    Ok(names)
}

pub(crate) fn ensure_event_name_is_unique_ignoring_ascii_case(root: &Path, event_name: &str) -> Result<(), String> {
    let event_names = list_event_names_at(root).map_err(|e| messages::ensure_event_name_is_unique_ignoring_ascii_case::event_duplicate(&e))?;
    if event_names.iter().any(|existing_name| existing_name.eq_ignore_ascii_case(event_name)) {
        return Err(messages::ensure_event_name_is_unique_ignoring_ascii_case::event_text(&event_name));
    }
    Ok(())
}

pub(crate) fn list_session_names_at(dir: &Path) -> std::io::Result<Vec<String>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };

    let mut sessions = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let Ok(timestamp) = entry.file_name().into_string() else {
            continue;
        };
        let has_session_db = entry.path().join("db").join("stargazer.db").is_file();
        if validate_timestamp(&timestamp).is_ok() && has_session_db {
            sessions.push(timestamp);
        }
    }

    // 単一セッション不変条件の検査結果を決定的にするため、新しい名前から返す。
    sessions.sort_by(|a, b| b.cmp(a));
    Ok(sessions)
}

pub(crate) fn ensure_no_work_sessions_for_data_transfer() -> Result<(), String> {
    let data_root = resolve_data_root();
    let event_names = list_event_names_at(&data_root).map_err(|error| messages::ensure_no_work_sessions_for_data_transfer::session_verify_failed(&error))?;
    for event_name in event_names {
        let sessions = list_session_names_at(&data_root.join(&event_name)).map_err(|error| messages::ensure_no_work_sessions_for_data_transfer::event_session_verify_failed(&event_name, &error))?;
        if !sessions.is_empty() {
            return Err(messages::ensure_no_work_sessions_for_data_transfer::APPLICANT_BACKUP_RESTORE_STARTED.to_string());
        }
    }
    Ok(())
}

pub(crate) fn list_in_progress_session_directories_at(dir: &Path) -> std::io::Result<Vec<(String, PathBuf)>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut sessions = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let Ok(timestamp) = entry.file_name().into_string() else {
            continue;
        };
        if validate_timestamp(&timestamp).is_ok() && entry.path().join(IN_PROGRESS_SESSION_MARKER).is_file() {
            sessions.push((timestamp, entry.path()));
        }
    }
    sessions.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(sessions)
}

pub(crate) fn quarantined_session_timestamp(directory_name: &str) -> Option<&str> {
    let remainder = directory_name.strip_prefix('.')?;
    let (timestamp, suffix) = remainder.split_once(".discarding-")?;
    if suffix.is_empty() || validate_timestamp(timestamp).is_err() {
        return None;
    }
    Some(timestamp)
}

pub(crate) fn list_quarantined_session_directories_at(dir: &Path) -> std::io::Result<Vec<(String, PathBuf)>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut sessions = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let Ok(directory_name) = entry.file_name().into_string() else {
            continue;
        };
        let Some(timestamp) = quarantined_session_timestamp(&directory_name) else {
            continue;
        };
        sessions.push((timestamp.to_string(), entry.path()));
    }
    sessions.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(sessions)
}

pub(crate) fn quarantine_in_progress_session(directory: &Path, timestamp: &str) -> Result<PathBuf, String> {
    let parent = directory.parent().ok_or_else(|| messages::quarantine_in_progress_session::SESSION_DESTINATION_SAVE_INVALID.to_string())?;
    for _ in 0..MAX_STAGING_DIRECTORY_ATTEMPTS {
        let sequence = STAGING_DIRECTORY_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let quarantine_dir = parent.join(format!(".{timestamp}.discarding-{}-{sequence}", std::process::id()));
        match std::fs::rename(directory, &quarantine_dir) {
            Ok(()) => return Ok(quarantine_dir),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => {
                return Err(messages::quarantine_in_progress_session::session_failed(&error));
            }
        }
    }
    Err(messages::quarantine_in_progress_session::DIRECTORY_DUPLICATE.to_string())
}

pub(crate) fn remove_quarantined_session_directory(directory: &Path) -> Result<(), String> {
    match std::fs::remove_dir_all(directory) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(messages::remove_quarantined_session_directory::delete_failed(&error)),
    }
}

pub(crate) fn discard_session_directory(directory: &Path, timestamp: &str) -> Result<(), String> {
    if !directory.try_exists().map_err(|e| messages::discard_session_directory::session_destination_save_verify_failed(&e))? {
        return Ok(());
    }
    let quarantine_dir = quarantine_in_progress_session(directory, timestamp)?;
    remove_quarantined_session_directory(&quarantine_dir)
}

/** 作業セッションの作成・破棄・イベント移動を同時実行させない。 */
pub(crate) fn lock_work_session_lifecycle() -> Result<MutexGuard<'static, ()>, String> {
    WORK_SESSION_LIFECYCLE_LOCK.lock().map_err(|_| messages::lock_work_session_lifecycle::SESSION_READ_FAILED.to_string())
}

/** 指定したDataルートで、強制終了により残った作業セッションだけを破棄する。 */
pub(crate) fn cleanup_in_progress_sessions_at(root: &Path) -> Result<(), String> {
    let event_names = list_event_names_at(root).map_err(|e| messages::cleanup_in_progress_sessions_at::session_event_verify_failed(&e))?;
    let mut failures = Vec::new();
    for event_name in event_names {
        let event_path = root.join(&event_name);
        match list_quarantined_session_directories_at(&event_path) {
            Ok(directories) => {
                for (_, directory) in directories {
                    if let Err(error) = remove_quarantined_session_directory(&directory) {
                        failures.push(format!("{event_name}: {error}"));
                    }
                }
            }
            Err(error) => failures.push(messages::cleanup_in_progress_sessions_at::session_verify_failed(&event_name, &error)),
        }
        match list_in_progress_session_directories_at(&event_path) {
            Ok(directories) => {
                for (timestamp, directory) in directories {
                    if let Err(error) = discard_session_directory(&directory, &timestamp) {
                        failures.push(format!("{event_name} / {timestamp}: {error}"));
                    }
                }
            }
            Err(error) => failures.push(messages::cleanup_in_progress_sessions_at::in_progress_session_read_failed(&event_name, &error)),
        }
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("\n"))
    }
}

/** 強制終了で残った作業セッションは、保存済み抽選・マッチング結果と無関係に破棄する。 */
pub(crate) fn cleanup_in_progress_sessions() -> Result<(), String> {
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    cleanup_in_progress_sessions_at(&resolve_data_root())
}

/** 全イベントを確認し、同時に扱う作業セッションが一件も残っていないことを保証する。 */
pub(crate) fn ensure_no_work_session() -> Result<(), String> {
    let root = resolve_data_root();
    let event_names = list_event_names_at(&root).map_err(|e| messages::ensure_no_work_session::session_event_verify_failed(&e))?;
    for event_name in event_names {
        let sessions = list_session_names_at(&event_dir(&event_name)).map_err(|e| messages::ensure_no_work_session::event_session_verify_failed(&event_name, &e))?;
        if !sessions.is_empty() {
            return Err(messages::ensure_no_work_session::event_session_text(&event_name));
        }
    }
    Ok(())
}

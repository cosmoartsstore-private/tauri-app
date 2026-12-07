// イベント共有データおよび端末設定の ZIP バックアップ・安全な復元処理。

use crate::commands::device_settings::{persist_device_settings_at, validate_device_settings};
use crate::constants::{BYTES_PER_GIBIBYTE, BYTES_PER_MEBIBYTE, SHARED_DIR, SQLITE_BUSY_TIMEOUT};
use crate::db::{open_event_shared_db, sqlite_open_path, validate_current_schema, SHARED_REQUIRED_TABLES, SHARED_SCHEMA_QUERIES};
use crate::messages;
use crate::models::{DataBackupDeviceSettings, DataBackupManifest, DataRestoreOutput, PendingDataRestore, PreparedDataRestoreOutput};
use crate::platform::paths::{
    ensure_no_work_sessions_for_data_transfer, list_event_names_at, lock_work_session_lifecycle, resolve_app_root, resolve_data_root, validate_event_name, with_event_db_lock, DATA_RESTORE_TOKEN_FILE, MAX_STAGING_DIRECTORY_ATTEMPTS,
    STAGING_DIRECTORY_SEQUENCE,
};
use crate::utils::has_exact_json_keys;
use std::collections::{HashMap, HashSet};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Mutex, MutexGuard};

pub(crate) const DATA_BACKUP_FORMAT: &str = "com.cosmoartsstore.stargazer-data-backup";

pub(crate) const DATA_BACKUP_FORMAT_VERSION: u32 = 2;

pub(crate) const DATA_BACKUP_MANIFEST_ENTRY: &str = "stargazer-backup.json";

pub(crate) const MAX_DATA_BACKUP_MANIFEST_BYTES: u64 = BYTES_PER_MEBIBYTE;

pub(crate) const MAX_DATA_BACKUP_ARCHIVE_ENTRIES: usize = 100_001;

pub(crate) const MAX_DATA_BACKUP_UNCOMPRESSED_BYTES: u64 = 64 * BYTES_PER_GIBIBYTE;

pub(crate) static PENDING_DATA_RESTORE: Mutex<Option<PendingDataRestore>> = Mutex::new(None);

#[cfg(target_os = "windows")]
pub(crate) fn path_is_within(candidate: &Path, root: &Path) -> bool {
    let candidate = candidate.to_string_lossy().trim_end_matches(['\\', '/']).to_ascii_lowercase();
    let root = root.to_string_lossy().trim_end_matches(['\\', '/']).to_ascii_lowercase();
    candidate == root || candidate.strip_prefix(&root).is_some_and(|suffix| suffix.starts_with('\\') || suffix.starts_with('/'))
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn path_is_within(candidate: &Path, root: &Path) -> bool {
    candidate.starts_with(root)
}

pub(crate) fn canonical_data_root_for_boundary_check() -> Result<PathBuf, String> {
    let data_root = resolve_data_root();
    if data_root.try_exists().map_err(|error| messages::canonical_data_root_for_boundary_check::directory_verify_failed(&error))? {
        return std::fs::canonicalize(&data_root).map_err(|error| messages::canonical_data_root_for_boundary_check::directory_verify_failed(&error));
    }
    let app_root = std::fs::canonicalize(resolve_app_root()).map_err(|error| messages::canonical_data_root_for_boundary_check::destination_save_verify_failed(&error))?;
    Ok(app_root.join("Data"))
}

pub(crate) fn resolve_user_backup_path(raw_path: &str, must_exist: bool) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw_path);
    if raw_path.trim().is_empty() || !path.is_absolute() {
        return Err(messages::resolve_user_backup_path::BACKUP_FILE_PATH_INVALID.to_string());
    }
    if !path.extension().and_then(|extension| extension.to_str()).is_some_and(|extension| extension.eq_ignore_ascii_case("zip")) {
        return Err(messages::resolve_user_backup_path::BACKUP_FILE_TEXT.to_string());
    }

    let resolved = if must_exist {
        if !path.is_file() {
            return Err(messages::resolve_user_backup_path::BACKUP_FILE_MISSING.to_string());
        }
        std::fs::canonicalize(&path).map_err(|error| messages::resolve_user_backup_path::backup_file_verify_failed(&error))?
    } else {
        let file_name = path.file_name().ok_or_else(|| messages::resolve_user_backup_path::BACKUP_FILE_NAME_MISSING.to_string())?;
        let parent = path.parent().ok_or_else(|| messages::resolve_user_backup_path::BACKUP_DESTINATION_SAVE_MISSING.to_string())?;
        let parent = std::fs::canonicalize(parent).map_err(|error| messages::resolve_user_backup_path::backup_destination_save_verify_failed(&error))?;
        parent.join(file_name)
    };

    let data_root = canonical_data_root_for_boundary_check()?;
    if path_is_within(&resolved, &data_root) {
        return Err(messages::resolve_user_backup_path::DIRECTORY_BACKUP_FILE_SAVE_PUBLISH_FAILED.to_string());
    }
    Ok(resolved)
}

pub(crate) fn create_unique_internal_file(parent: &Path) -> Result<(PathBuf, File), String> {
    for _ in 0..MAX_STAGING_DIRECTORY_ATTEMPTS {
        let sequence = STAGING_DIRECTORY_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = parent.join(format!(".stargazer-backup-writing-{}-{sequence}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => {
                return Err(messages::create_unique_internal_file::backup_file_create_failed(&error));
            }
        }
    }
    Err(messages::create_unique_internal_file::BACKUP_FILE_FAILED.to_string())
}

pub(crate) fn unique_uncreated_path(parent: &Path, prefix: &str) -> Result<PathBuf, String> {
    for _ in 0..MAX_STAGING_DIRECTORY_ATTEMPTS {
        let sequence = STAGING_DIRECTORY_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = parent.join(format!("{prefix}-{}-{sequence}", std::process::id()));
        if !path.try_exists().map_err(|error| messages::unique_uncreated_path::destination_save_verify_failed(&error))? {
            return Ok(path);
        }
    }
    Err(messages::unique_uncreated_path::DESTINATION_SAVE_DUPLICATE.to_string())
}

pub(crate) fn publish_backup_archive(temporary_path: &Path, destination_path: &Path) -> Result<(), String> {
    let destination_exists = destination_path.try_exists().map_err(|error| messages::publish_backup_archive::backup_destination_save_verify_failed(&error))?;
    if !destination_exists {
        return std::fs::rename(temporary_path, destination_path).map_err(|error| messages::publish_backup_archive::backup_save_failed(&error));
    }

    let metadata = std::fs::symlink_metadata(destination_path).map_err(|error| messages::publish_backup_archive::backup_verify_failed(&error))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(messages::publish_backup_archive::DESTINATION_SAVE_FILE_MISSING.to_string());
    }
    let parent = destination_path.parent().ok_or_else(|| messages::publish_backup_archive::BACKUP_DESTINATION_SAVE_MISSING.to_string())?;
    let previous_path = unique_uncreated_path(parent, ".stargazer-backup-replaced")?;
    std::fs::rename(destination_path, &previous_path).map_err(|error| messages::publish_backup_archive::backup_failed(&error))?;
    if let Err(error) = std::fs::rename(temporary_path, destination_path) {
        return match std::fs::rename(&previous_path, destination_path) {
            Ok(()) => Err(messages::publish_backup_archive::new_backup_publish_failed(&error)),
            Err(rollback_error) => Err(messages::publish_backup_archive::backup_save_file_save_failed(&previous_path.display(), &error, &rollback_error)),
        };
    }
    std::fs::remove_file(&previous_path).map_err(|error| messages::publish_backup_archive::backup_save_file_delete_failed(&previous_path.display(), &error))
}

pub(crate) fn validate_database_integrity(conn: &rusqlite::Connection, database_name: &str) -> Result<(), String> {
    let result = conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0)).map_err(|error| messages::validate_database_integrity::database_verify_failed(&database_name, &error))?;
    if result != "ok" {
        return Err(messages::validate_database_integrity::database_invalid(&database_name, &result));
    }
    Ok(())
}

pub(crate) fn checkpoint_event_database_for_backup(event_name: &str) -> Result<PathBuf, String> {
    with_event_db_lock(event_name, || {
        let (db_path, conn) = open_event_shared_db(event_name)?;
        validate_database_integrity(&conn, messages::checkpoint_event_database_for_backup::EVENT_TEXT)?;
        let checkpoint_busy = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get::<_, i64>(0)).map_err(|error| messages::checkpoint_event_database_for_backup::event_database_commit_failed(&event_name, &error))?;
        if checkpoint_busy != 0 {
            return Err(messages::checkpoint_event_database_for_backup::event_database_backup_commit_failed(&event_name));
        }
        drop(conn);
        Ok(db_path)
    })
}

pub(crate) fn validate_manifest_bytes(bytes: &[u8]) -> Result<DataBackupManifest, String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| messages::validate_manifest_bytes::BACKUP_READ_FAILED.to_string())?;
    if !has_exact_json_keys(&value, &["format", "format_version", "created_at", "application_version", "events", "settings"])
        || !has_exact_json_keys(&value["settings"], &["stargazer_theme_id", "stargazer_theme_customization", "stargazer_import_column_mappings", "stargazer_applicant_display_columns", "stargazer:lastLocation"])
    {
        return Err(messages::validate_manifest_bytes::BACKUP_MISSING.to_string());
    }
    let manifest: DataBackupManifest = serde_json::from_value(value).map_err(|_| messages::validate_manifest_bytes::BACKUP_MISSING.to_string())?;
    if manifest.format != DATA_BACKUP_FORMAT || manifest.format_version != DATA_BACKUP_FORMAT_VERSION {
        return Err(messages::validate_manifest_bytes::BACKUP_MISSING.to_string());
    }
    if manifest.application_version.trim().is_empty() || chrono::DateTime::parse_from_rfc3339(&manifest.created_at).is_err() {
        return Err(messages::validate_manifest_bytes::BACKUP_INVALID.to_string());
    }
    if manifest.events.len() + 1 > MAX_DATA_BACKUP_ARCHIVE_ENTRIES {
        return Err(messages::validate_manifest_bytes::BACKUP_EVENT_TEXT.to_string());
    }
    let mut normalized_events = manifest.events.clone();
    for event_name in &normalized_events {
        validate_event_name(event_name).map_err(|_| messages::validate_manifest_bytes::BACKUP_EVENT_INVALID.to_string())?;
    }
    normalized_events.sort();
    let mut case_insensitive_names = HashSet::new();
    if normalized_events != manifest.events || normalized_events.iter().any(|name| !case_insensitive_names.insert(name.to_ascii_lowercase())) {
        return Err(messages::validate_manifest_bytes::INVALID_BACKUP_EVENT_LIST.to_string());
    }
    validate_device_settings(&manifest.settings, &manifest.events)?;
    Ok(manifest)
}

pub(crate) fn backup_database_entry_name(event_name: &str) -> String {
    format!("Data/{event_name}/{SHARED_DIR}/db/stargazer.db")
}

pub(crate) fn event_name_from_backup_entry(entry_name: &str) -> Option<&str> {
    let mut parts = entry_name.split('/');
    match (parts.next(), parts.next(), parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("Data"), Some(event_name), Some(SHARED_DIR), Some("db"), Some("stargazer.db"), None) => Some(event_name),
        _ => None,
    }
}

pub(crate) fn create_backup_archive_at(destination_path: &Path, settings: DataBackupDeviceSettings) -> Result<(), String> {
    let event_names = list_event_names_at(&resolve_data_root()).map_err(|error| messages::create_backup_archive_at::event_failed(&error))?;
    validate_device_settings(&settings, &event_names)?;
    if event_names.len() + 1 > MAX_DATA_BACKUP_ARCHIVE_ENTRIES {
        return Err(messages::create_backup_archive_at::BACKUP_EVENT_TEXT.to_string());
    }

    let manifest = DataBackupManifest {
        format: DATA_BACKUP_FORMAT.to_string(),
        format_version: DATA_BACKUP_FORMAT_VERSION,
        created_at: chrono::Utc::now().to_rfc3339(),
        application_version: env!("CARGO_PKG_VERSION").to_string(),
        events: event_names.clone(),
        settings,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|error| messages::create_backup_archive_at::backup_create_failed(&error))?;
    if manifest_bytes.len() as u64 > MAX_DATA_BACKUP_MANIFEST_BYTES {
        return Err(messages::create_backup_archive_at::DEVICE_SETTINGS_BACKUP_CREATE_FAILED.to_string());
    }

    let parent = destination_path.parent().ok_or_else(|| messages::create_backup_archive_at::BACKUP_DESTINATION_SAVE_MISSING.to_string())?;
    let (temporary_path, temporary_file) = create_unique_internal_file(parent)?;
    let archive_result = (|| {
        let mut archive = zip::ZipWriter::new(temporary_file);
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).unix_permissions(0o600);
        archive.start_file(DATA_BACKUP_MANIFEST_ENTRY, options).map_err(|error| messages::create_backup_archive_at::backup_failed(&error))?;
        archive.write_all(&manifest_bytes).map_err(|error| messages::create_backup_archive_at::backup_failed(&error))?;

        let mut total_size = manifest_bytes.len() as u64;
        for event_name in &event_names {
            let db_path = checkpoint_event_database_for_backup(event_name)?;
            let db_size = std::fs::metadata(&db_path).map_err(|error| messages::create_backup_archive_at::event_database_verify_failed(&event_name, &error))?.len();
            total_size = total_size.checked_add(db_size).ok_or_else(|| messages::create_backup_archive_at::BACKUP_CAPACITY_FAILED.to_string())?;
            if total_size > MAX_DATA_BACKUP_UNCOMPRESSED_BYTES {
                return Err(messages::create_backup_archive_at::BACKUP_LIMIT_EXCEEDED.to_string());
            }
            archive.start_file(backup_database_entry_name(event_name), options).map_err(|error| messages::create_backup_archive_at::event_archive_entry_write_failed(&event_name, &error))?;
            let mut db_file = File::open(&db_path).map_err(|error| messages::create_backup_archive_at::event_database_failed(&event_name, &error))?;
            std::io::copy(&mut db_file, &mut archive).map_err(|error| messages::create_backup_archive_at::event_database_write_failed(&event_name, &error))?;
        }
        let output = archive.finish().map_err(|error| messages::create_backup_archive_at::backup_commit_failed(&error))?;
        output.sync_all().map_err(|error| messages::create_backup_archive_at::backup_file_commit_failed(&error))?;
        Ok(())
    })();

    if let Err(error) = archive_result {
        let _ = std::fs::remove_file(&temporary_path);
        return Err(error);
    }
    match publish_backup_archive(&temporary_path, destination_path) {
        Ok(()) => Ok(()),
        Err(error) => {
            if temporary_path.exists() {
                let _ = std::fs::remove_file(&temporary_path);
            }
            Err(error)
        }
    }
}

pub(crate) fn create_restore_staging_data_root() -> Result<(String, PathBuf), String> {
    let app_root = resolve_app_root();
    std::fs::create_dir_all(&app_root).map_err(|error| messages::create_restore_staging_data_root::restore_destination_save_create_failed(&error))?;
    for _ in 0..MAX_STAGING_DIRECTORY_ATTEMPTS {
        let sequence = STAGING_DIRECTORY_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|error| messages::create_restore_staging_data_root::restore_create_failed(&error))?.as_nanos();
        let restore_token = format!("{}-{time}-{sequence}", std::process::id());
        let staging_root = app_root.join(format!(".Data.restoring-{restore_token}"));
        match std::fs::create_dir(&staging_root) {
            Ok(()) => return Ok((restore_token, staging_root)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => {
                return Err(messages::create_restore_staging_data_root::restore_staging_data_create_failed(&error));
            }
        }
    }
    Err(messages::create_restore_staging_data_root::RESTORE_FAILED.to_string())
}

pub(crate) fn validate_restored_shared_database(db_path: &Path, event_name: &str) -> Result<(), String> {
    let conn = rusqlite::Connection::open_with_flags(sqlite_open_path(db_path), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|error| messages::validate_restored_shared_database::event_database_read_failed(&event_name, &error))?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(|error| messages::validate_restored_shared_database::event_database_settings_failed(&event_name, &error))?;
    validate_current_schema(&conn, messages::validate_restored_shared_database::EVENT_TEXT, SHARED_REQUIRED_TABLES, SHARED_SCHEMA_QUERIES).map_err(|error| messages::validate_restored_shared_database::event_missing(&event_name, &error))?;
    validate_database_integrity(&conn, messages::validate_restored_shared_database::EVENT_TEXT).map_err(|error| messages::validate_restored_shared_database::event_restore_failed(&event_name, &error))
}

pub(crate) fn inspect_backup_archive(source_path: &Path) -> Result<(DataBackupManifest, HashMap<String, usize>), String> {
    let source_file = File::open(source_path).map_err(|error| messages::inspect_backup_archive::backup_file_open_failed(&error))?;
    let mut archive = zip::ZipArchive::new(source_file).map_err(|_| messages::inspect_backup_archive::FILE_BACKUP_MISSING.to_string())?;
    if archive.is_empty() || archive.len() > MAX_DATA_BACKUP_ARCHIVE_ENTRIES {
        return Err(messages::inspect_backup_archive::BACKUP_FILE_INVALID.to_string());
    }

    let mut manifest_index = None;
    let mut event_entries = HashMap::new();
    let mut entry_names = HashSet::new();
    let mut case_insensitive_event_names = HashSet::new();
    let mut total_size = 0_u64;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|error| messages::inspect_backup_archive::backup_read_failed(&error))?;
        if entry.is_dir() || entry.unix_mode().is_some_and(|mode| mode & 0o170_000 == 0o120_000) {
            return Err(messages::inspect_backup_archive::UNEXPECTED_ARCHIVE_ENTRY.to_string());
        }
        let entry_name = std::str::from_utf8(entry.name_raw()).map_err(|_| messages::inspect_backup_archive::INVALID_ARCHIVE_FILE_NAME.to_string())?.to_string();
        if !entry_names.insert(entry_name.clone()) {
            return Err(messages::inspect_backup_archive::BACKUP_FILE_DUPLICATE.to_string());
        }
        total_size = total_size.checked_add(entry.size()).ok_or_else(|| messages::inspect_backup_archive::BACKUP_CAPACITY_FAILED.to_string())?;
        if total_size > MAX_DATA_BACKUP_UNCOMPRESSED_BYTES {
            return Err(messages::inspect_backup_archive::BACKUP_CAPACITY_LIMIT_EXCEEDED.to_string());
        }
        if entry_name == DATA_BACKUP_MANIFEST_ENTRY {
            if entry.size() > MAX_DATA_BACKUP_MANIFEST_BYTES {
                return Err(messages::inspect_backup_archive::MANIFEST_TOO_LARGE.to_string());
            }
            manifest_index = Some(index);
            continue;
        }
        let event_name = event_name_from_backup_entry(&entry_name).ok_or_else(|| messages::inspect_backup_archive::BACKUP_PATH_TEXT.to_string())?;
        validate_event_name(event_name).map_err(|_| messages::inspect_backup_archive::BACKUP_EVENT_INVALID.to_string())?;
        if !case_insensitive_event_names.insert(event_name.to_ascii_lowercase()) {
            return Err(messages::inspect_backup_archive::BACKUP_EVENT_DUPLICATE.to_string());
        }
        event_entries.insert(event_name.to_string(), index);
    }

    let manifest_index = manifest_index.ok_or_else(|| messages::inspect_backup_archive::BACKUP_MISSING.to_string())?;
    let manifest = {
        let entry = archive.by_index(manifest_index).map_err(|error| messages::inspect_backup_archive::backup_open_failed(&error))?;
        let declared_size = entry.size();
        let mut limited_entry = entry.take(MAX_DATA_BACKUP_MANIFEST_BYTES + 1);
        let capacity = usize::try_from(declared_size).map_err(|_| messages::inspect_backup_archive::MANIFEST_TOO_LARGE.to_string())?;
        let mut bytes = Vec::with_capacity(capacity);
        limited_entry.read_to_end(&mut bytes).map_err(|error| messages::inspect_backup_archive::manifest_read_failed(&error))?;
        if bytes.len() as u64 != declared_size {
            return Err(messages::inspect_backup_archive::MANIFEST_SIZE_MISMATCH.to_string());
        }
        validate_manifest_bytes(&bytes)?
    };
    let mut archive_event_names = event_entries.keys().cloned().collect::<Vec<_>>();
    archive_event_names.sort();
    if archive_event_names != manifest.events {
        return Err(messages::inspect_backup_archive::BACKUP_EVENT_FAILED.to_string());
    }
    Ok((manifest, event_entries))
}

pub(crate) fn extract_backup_to_staging(source_path: &Path, staging_data_root: &Path) -> Result<DataBackupManifest, String> {
    let (manifest, event_entries) = inspect_backup_archive(source_path)?;
    let source_file = File::open(source_path).map_err(|error| messages::extract_backup_to_staging::backup_file_open_failed(&error))?;
    let mut archive = zip::ZipArchive::new(source_file).map_err(|_| messages::extract_backup_to_staging::FILE_BACKUP_MISSING.to_string())?;
    for event_name in &manifest.events {
        let index = *event_entries.get(event_name).ok_or_else(|| messages::extract_backup_to_staging::BACKUP_EVENT_TEXT.to_string())?;
        let entry = archive.by_index(index).map_err(|error| messages::extract_backup_to_staging::event_read_failed(&event_name, &error))?;
        let declared_size = entry.size();
        let db_path = staging_data_root.join(event_name).join(SHARED_DIR).join("db").join("stargazer.db");
        let db_parent = db_path.parent().ok_or_else(|| messages::extract_backup_to_staging::RESTORE_DATABASE_PATH_INVALID.to_string())?;
        std::fs::create_dir_all(db_parent).map_err(|error| messages::extract_backup_to_staging::event_restore_create_failed(&event_name, &error))?;
        let mut output = OpenOptions::new().write(true).create_new(true).open(&db_path).map_err(|error| messages::extract_backup_to_staging::event_restore_database_create_failed(&event_name, &error))?;
        let copied = std::io::copy(&mut entry.take(declared_size.saturating_add(1)), &mut output).map_err(|error| messages::extract_backup_to_staging::event_failed(&event_name, &error))?;
        if copied != declared_size {
            return Err(messages::extract_backup_to_staging::event_capacity_failed(&event_name));
        }
        output.sync_all().map_err(|error| messages::extract_backup_to_staging::event_restore_database_commit_failed(&event_name, &error))?;
        drop(output);
        validate_restored_shared_database(&db_path, event_name)?;
    }
    Ok(manifest)
}

pub(crate) fn lock_pending_data_restore() -> Result<MutexGuard<'static, Option<PendingDataRestore>>, String> {
    PENDING_DATA_RESTORE.lock().map_err(|_| messages::lock_pending_data_restore::RESTORE_VERIFY_FAILED.to_string())
}

pub(crate) fn validate_staged_restore(pending: &PendingDataRestore) -> Result<(), String> {
    let staging_metadata = std::fs::symlink_metadata(&pending.staging_data_root).map_err(|error| messages::validate_staged_restore::restore_verify_failed(&error))?;
    if staging_metadata.file_type().is_symlink() || !staging_metadata.is_dir() {
        return Err(messages::validate_staged_restore::RESTORE_DIRECTORY_MISSING.to_string());
    }
    let event_names = list_event_names_at(&pending.staging_data_root).map_err(|error| messages::validate_staged_restore::restore_verify_failed(&error))?;
    if event_names != pending.events {
        return Err(messages::validate_staged_restore::RESTORE_TEXT.to_string());
    }
    validate_device_settings(&pending.settings, &pending.events)?;
    for event_name in &pending.events {
        let db_path = pending.staging_data_root.join(event_name).join(SHARED_DIR).join("db").join("stargazer.db");
        for directory in [pending.staging_data_root.join(event_name), pending.staging_data_root.join(event_name).join(SHARED_DIR), pending.staging_data_root.join(event_name).join(SHARED_DIR).join("db")] {
            let metadata = std::fs::symlink_metadata(&directory).map_err(|error| messages::validate_staged_restore::event_restore_verify_failed(&event_name, &error))?;
            if metadata.file_type().is_symlink() || !metadata.is_dir() {
                return Err(messages::validate_staged_restore::event_restore_directory_missing(&event_name));
            }
        }
        let db_metadata = std::fs::symlink_metadata(&db_path).map_err(|error| messages::validate_staged_restore::event_restore_database_verify_failed(&event_name, &error))?;
        if db_metadata.file_type().is_symlink() || !db_metadata.is_file() {
            return Err(messages::validate_staged_restore::event_restore_database_file_missing(&event_name));
        }
        validate_restored_shared_database(&db_path, event_name)?;
    }
    Ok(())
}

#[cfg(test)]
pub(crate) type RestoreAfterRetireTestHook = Box<dyn FnOnce(&Path) + Send>;

#[cfg(test)]
pub(crate) static RESTORE_AFTER_RETIRE_TEST_HOOK: Mutex<Option<RestoreAfterRetireTestHook>> = Mutex::new(None);

/// 退避から配置確定まで、旧Dataのrootを共有違反で保持されないようにする。
#[cfg(windows)]
pub(crate) fn protect_retired_data_rename(root: &Path) -> std::io::Result<Vec<File>> {
    use std::os::windows::fs::OpenOptionsExt;
    Ok(vec![OpenOptions::new().access_mode(0x0001_0000).share_mode(7).custom_flags(0x0220_0000).open(root)?])
}

#[cfg(not(windows))]
pub(crate) fn protect_retired_data_rename(_root: &Path) -> std::io::Result<Vec<File>> {
    Ok(Vec::new())
}

/// 退避後の排他的handleで旧DBまで読めなくなる場合に備え、移動前に復旧原本を完成させる。
/// 複製に失敗した場合は現在のDataを移動せず、不完全なtreeやlinkの参照先を公開しない。
pub(crate) fn copy_data_for_rollback(source_root: &Path, app_root: &Path) -> Result<PathBuf, String> {
    let recovery = unique_uncreated_path(app_root, ".Data.rollback")?;
    std::fs::create_dir(&recovery).map_err(|error| messages::copy_data_for_rollback::create_failed(&error))?;
    let copied = (|| -> Result<(), String> {
        let mut pending = vec![(source_root.to_path_buf(), recovery.clone())];
        while let Some((source, destination)) = pending.pop() {
            for entry in std::fs::read_dir(&source).map_err(|error| messages::copy_data_for_rollback::failed(&error))? {
                let entry = entry.map_err(|error| messages::copy_data_for_rollback::failed(&error))?;
                let source = entry.path();
                let destination = destination.join(entry.file_name());
                let metadata = std::fs::symlink_metadata(&source).map_err(|error| messages::copy_data_for_rollback::verify_failed(&error))?;
                #[cfg(windows)]
                let is_link = {
                    use std::os::windows::fs::MetadataExt;
                    metadata.file_attributes() & 0x400 != 0
                };
                #[cfg(not(windows))]
                let is_link = metadata.file_type().is_symlink();
                if is_link {
                    return Err(messages::copy_data_for_rollback::ROLLBACK_LINK_UNSUPPORTED.to_string());
                }
                if metadata.is_dir() {
                    std::fs::create_dir(&destination).map_err(|error| messages::copy_data_for_rollback::create_failed(&error))?;
                    pending.push((source, destination));
                } else if metadata.is_file() {
                    std::fs::copy(&source, &destination).map_err(|error| messages::copy_data_for_rollback::rollback_data_copy_failed(&error))?;
                } else {
                    return Err(messages::copy_data_for_rollback::TEXT.to_string());
                }
            }
        }
        Ok(())
    })();
    if let Err(error) = &copied {
        if let Err(cleanup_error) = std::fs::remove_dir_all(&recovery) {
            return Err(messages::copy_data_for_rollback::delete_failed(&error, &recovery.display(), &cleanup_error));
        }
    }
    copied.map(|()| recovery)
}

pub(crate) fn replace_data_root_safely(staging_data_root: &Path) -> Result<Option<String>, String> {
    let data_root = resolve_data_root();
    let app_root = data_root.parent().ok_or_else(|| messages::replace_data_root_safely::DIRECTORY_MISSING.to_string())?;
    let staging_parent = staging_data_root.parent().ok_or_else(|| messages::replace_data_root_safely::RESTORE_DIRECTORY_MISSING.to_string())?;
    if staging_parent != app_root || !staging_data_root.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with(".Data.restoring-")) {
        return Err(messages::replace_data_root_safely::RESTORE_DESTINATION_SAVE_INVALID.to_string());
    }

    let data_exists = data_root.try_exists().map_err(|error| messages::replace_data_root_safely::directory_verify_failed(&error))?;
    let rollback_snapshot = if data_exists {
        let metadata = std::fs::symlink_metadata(&data_root).map_err(|error| messages::replace_data_root_safely::directory_verify_failed(&error))?;
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err(messages::replace_data_root_safely::DESTINATION_SAVE_DIRECTORY_MISSING.to_string());
        }
        Some(copy_data_for_rollback(&data_root, app_root)?)
    } else {
        None
    };
    let replacement = (|| {
        let mut retired_data_handles = Vec::new();
        let previous_data_root = if data_exists {
            retired_data_handles = protect_retired_data_rename(&data_root).map_err(|error| messages::replace_data_root_safely::failed(&error))?;
            let previous = unique_uncreated_path(app_root, ".Data.before-restore")?;
            std::fs::rename(&data_root, &previous).map_err(|error| messages::replace_data_root_safely::failed(&error))?;
            Some(previous)
        } else {
            None
        };

        #[cfg(test)]
        if let Some(previous) = &previous_data_root {
            if let Some(hook) = RESTORE_AFTER_RETIRE_TEST_HOOK.lock().expect("専用復元hookを取得できません").take() {
                hook(previous);
            }
        }

        if let Err(error) = std::fs::rename(staging_data_root, &data_root) {
            return match previous_data_root {
                Some(previous) => match std::fs::rename(&previous, &data_root) {
                    Ok(()) => Err(messages::replace_data_root_safely::restore_publish_failed(&error)),
                    Err(rollback_error) => match rollback_snapshot.as_ref() {
                        Some(snapshot) => match std::fs::rename(snapshot, &data_root) {
                            Ok(()) => Err(messages::replace_data_root_safely::restore_destination_save_failed(&error, &previous.display())),
                            Err(recovery_error) => Err(messages::replace_data_root_safely::publish_and_rollback_failed(&previous.display(), &error, &rollback_error, &recovery_error)),
                        },
                        None => Err(messages::replace_data_root_safely::TEXT.to_string()),
                    },
                },
                None => Err(messages::replace_data_root_safely::restore_publish_failed(&error)),
            };
        }

        drop(retired_data_handles);
        let cleanup_warning = previous_data_root.and_then(|previous| std::fs::remove_dir_all(&previous).err().map(|error| messages::replace_data_root_safely::restore_delete_failed(&previous.display(), &error)));
        Ok(cleanup_warning)
    })();
    if let Some(snapshot) = rollback_snapshot.filter(|snapshot| snapshot.exists()) {
        if let Err(error) = std::fs::remove_dir_all(&snapshot) {
            let warning = messages::replace_data_root_safely::delete_failed(&snapshot.display(), &error);
            return match replacement {
                Ok(Some(previous_warning)) => Ok(Some(format!("{previous_warning}。{warning}"))),
                Ok(None) => Ok(Some(warning)),
                Err(previous_error) => Err(format!("{previous_error}。{warning}")),
            };
        }
    }
    replacement
}

/** 現行のイベント共有Dataと端末設定を、利用者が指定したZIPへ保存する。 */
#[tauri::command]
pub(crate) fn create_data_backup_archive(destination_path: String, settings: DataBackupDeviceSettings) -> Result<(), String> {
    let destination_path = resolve_user_backup_path(&destination_path, false)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    ensure_no_work_sessions_for_data_transfer()?;
    create_backup_archive_at(&destination_path, settings)
}

/** 現在Dataと一緒に配置された端末設定の確定識別子を取得する。 */
#[tauri::command]
pub(crate) fn get_data_restore_token() -> Result<Option<String>, String> {
    match std::fs::read_to_string(resolve_data_root().join(DATA_RESTORE_TOKEN_FILE)) {
        Ok(token) if !token.is_empty() && token.split('-').count() == 3 && token.split('-').all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())) => Ok(Some(token)),
        Ok(_) => Err(messages::get_data_restore_token::RESTORE_DEVICE_SETTINGS_INVALID.to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(messages::get_data_restore_token::restore_device_settings_read_failed(&error)),
    }
}

/** ZIPを現在のDataとは別の一時領域へ展開し、置換前に全内容を検証する。 */
#[tauri::command]
pub(crate) fn prepare_data_backup_restore(source_path: String) -> Result<PreparedDataRestoreOutput, String> {
    let source_path = resolve_user_backup_path(&source_path, true)?;
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    ensure_no_work_sessions_for_data_transfer()?;
    let mut pending_restore = lock_pending_data_restore()?;
    if pending_restore.is_some() {
        return Err(messages::prepare_data_backup_restore::BACKUP_RESTORE_TEXT.to_string());
    }

    let (restore_token, staging_data_root) = create_restore_staging_data_root()?;
    let manifest = match extract_backup_to_staging(&source_path, &staging_data_root) {
        Ok(manifest) => manifest,
        Err(error) => {
            return match std::fs::remove_dir_all(&staging_data_root) {
                Ok(()) => Err(error),
                Err(cleanup_error) => Err(messages::prepare_data_backup_restore::restore_delete_failed(&error, &cleanup_error)),
            };
        }
    };
    let output = PreparedDataRestoreOutput { restore_token: restore_token.clone(), settings: manifest.settings.clone() };
    *pending_restore = Some(PendingDataRestore { restore_token, staging_data_root, events: manifest.events, settings: manifest.settings });
    Ok(output)
}

/** 復元を確定しなかった場合に、検証済みの一時Dataだけを削除する。 */
#[tauri::command]
pub(crate) fn cancel_prepared_data_backup_restore(restore_token: String) -> Result<(), String> {
    let mut pending_restore = lock_pending_data_restore()?;
    let Some(pending) = pending_restore.take_if(|pending| pending.restore_token == restore_token) else {
        return if pending_restore.is_none() { Ok(()) } else { Err(messages::cancel_prepared_data_backup_restore::RESTORE_FAILED.to_string()) };
    };
    std::fs::remove_dir_all(&pending.staging_data_root).map_err(|error| messages::cancel_prepared_data_backup_restore::restore_delete_failed(&error))
}

/** DB接続が閉じられた後にだけ、検証済みDataを現在のDataへ安全に置き換える。 */
#[tauri::command]
pub(crate) fn commit_prepared_data_backup_restore(restore_token: String) -> Result<DataRestoreOutput, String> {
    let _lifecycle_guard = lock_work_session_lifecycle()?;
    ensure_no_work_sessions_for_data_transfer()?;
    let mut pending_restore = lock_pending_data_restore()?;
    let Some(pending) = pending_restore.take_if(|pending| pending.restore_token == restore_token) else {
        return Err(if pending_restore.is_none() { messages::commit_prepared_data_backup_restore::RESTORE_MISSING.to_string() } else { messages::commit_prepared_data_backup_restore::RESTORE_FAILED.to_string() });
    };
    let restore_result = (|| {
        validate_staged_restore(&pending)?;
        // 通常の設定変更と同じ永続形式を、Data置換前のstageで確定する。
        // 置換失敗時は旧Data内の5設定を保持し、成功時はDataと復元設定を一緒に配置する。
        persist_device_settings_at(&pending.staging_data_root, &pending.settings)?;
        // 識別子もDataと一緒に配置する。設定の選択はData置換の成否と常に一致する。
        let marker_path = pending.staging_data_root.join(DATA_RESTORE_TOKEN_FILE);
        let mut marker = OpenOptions::new().create_new(true).write(true).open(&marker_path).map_err(|error| messages::commit_prepared_data_backup_restore::restore_device_settings_prepare_failed(&error))?;
        marker.write_all(pending.restore_token.as_bytes()).and_then(|()| marker.sync_all()).map_err(|error| messages::commit_prepared_data_backup_restore::restore_device_settings_save_failed(&error))?;
        drop(marker);
        let cleanup_warning = replace_data_root_safely(&pending.staging_data_root)?;
        Ok(DataRestoreOutput { settings: pending.settings.clone(), cleanup_warning })
    })();
    if restore_result.is_err() && pending.staging_data_root.exists() {
        let _ = std::fs::remove_dir_all(&pending.staging_data_root);
    }
    restore_result
}

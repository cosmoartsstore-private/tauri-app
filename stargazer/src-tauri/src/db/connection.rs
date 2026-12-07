// イベント共有 DB・取込セッション DB のスキーマ定義と接続・初期化制御。

use crate::constants::{SHARED_DIR, SQLITE_BUSY_TIMEOUT};
use crate::messages;
use crate::platform::paths::{event_dir, event_shared_db_path, session_db_path, validate_event_name, validate_timestamp, IN_PROGRESS_SESSION_MARKER, MAX_STAGING_DIRECTORY_ATTEMPTS, STAGING_DIRECTORY_SEQUENCE};
use rusqlite::OptionalExtension;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

// === イベント共有 DB ========================================================
// キャスト、NG、要注意者、設定は取込単位ではなくイベント全体で共有する。
// セッション DB と分離することで、再取込や取込セッション削除の影響をイベント共有データへ波及させない。
pub(crate) const SHARED_SCHEMA: &str = r"
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE casts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL UNIQUE,
  group_name      TEXT,
  is_attend       INTEGER NOT NULL DEFAULT 1,
  photo_data_url  TEXT,
  memo            TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE cast_urls (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  cast_id INTEGER NOT NULL REFERENCES casts(id) ON DELETE CASCADE,
  url     TEXT NOT NULL
);

CREATE TABLE cast_ng_entries (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  cast_id  INTEGER NOT NULL REFERENCES casts(id) ON DELETE CASCADE,
  username TEXT,
  userid   TEXT,
  notes    TEXT
);

CREATE TABLE caution_users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL,
  account_id    TEXT NOT NULL COLLATE NOCASE,
  notes         TEXT,
  ng_cast_count INTEGER NOT NULL DEFAULT 0,
  registered_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(account_id)
);

CREATE TABLE cast_attendance (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cast_id     INTEGER NOT NULL REFERENCES casts(id) ON DELETE CASCADE,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE attendance_record_dates (
  recorded_at TEXT PRIMARY KEY
);

CREATE TABLE cast_aliases (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  cast_id INTEGER NOT NULL REFERENCES casts(id) ON DELETE CASCADE,
  alias   TEXT NOT NULL,
  UNIQUE(cast_id, alias)
);

CREATE INDEX idx_cast_aliases_cast_id
  ON cast_aliases(cast_id, id);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE saved_results (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  source_session_token     TEXT NOT NULL UNIQUE,
  result_type              TEXT NOT NULL CHECK (result_type IN ('lottery', 'matching')),
  label                    TEXT NOT NULL,
  matching_type_code       TEXT NOT NULL
                             CHECK (matching_type_code IN ('M000', 'M001', 'M002', 'M003')),
  lottery_count            INTEGER,
  guaranteed_count         INTEGER,
  winner_count             INTEGER NOT NULL CHECK (winner_count >= 1),
  snapshot_json            TEXT NOT NULL,
  created_at               TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (
    (
      result_type = 'lottery'
      AND lottery_count IS NOT NULL
      AND lottery_count >= 1
      AND guaranteed_count IS NOT NULL
      AND guaranteed_count >= 0
      AND winner_count = lottery_count + guaranteed_count
    )
    OR
    (
      result_type = 'matching'
      AND matching_type_code IN ('M001', 'M002', 'M003')
      AND lottery_count IS NULL
      AND guaranteed_count IS NULL
    )
  )
);

CREATE INDEX idx_saved_results_type_created_at
  ON saved_results(result_type, created_at DESC, id DESC);
";

pub(crate) const SHARED_REQUIRED_TABLES: &[&str] = &["meta", "casts", "cast_urls", "cast_ng_entries", "caution_users", "cast_attendance", "attendance_record_dates", "cast_aliases", "settings", "saved_results"];

pub(crate) const SHARED_SCHEMA_QUERIES: &[&str] = &[
    "SELECT key, value FROM meta LIMIT 0",
    "SELECT id, name, group_name, is_attend, photo_data_url, memo, created_at FROM casts LIMIT 0",
    "SELECT id, cast_id, url FROM cast_urls LIMIT 0",
    "SELECT id, cast_id, username, userid, notes FROM cast_ng_entries LIMIT 0",
    "SELECT id, username, account_id, notes, ng_cast_count, registered_at FROM caution_users LIMIT 0",
    "SELECT id, cast_id, recorded_at FROM cast_attendance LIMIT 0",
    "SELECT recorded_at FROM attendance_record_dates LIMIT 0",
    "SELECT id, cast_id, alias FROM cast_aliases LIMIT 0",
    "SELECT key, value FROM settings LIMIT 0",
    "SELECT id, source_session_token, result_type, label, matching_type_code, lottery_count, guaranteed_count, winner_count, snapshot_json, created_at FROM saved_results LIMIT 0",
];

// === 取込セッション DB ======================================================
// 応募者データの区切りとして、希望キャスト、追加列、抽選条件、抽選結果を同じDBに保持する。
// 明示保存した業務結果はイベント共有DBへ移し、このDBは応募管理へ戻るとき、または終了時に破棄する。
pub(crate) const SESSION_SCHEMA: &str = r"
CREATE TABLE applicants (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  x_id          TEXT NOT NULL,
  name          TEXT,
  vrc_url       TEXT,
  preference_mode TEXT NOT NULL CHECK (preference_mode IN ('ranked', 'flat')),
  is_guaranteed INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE applicant_casts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id     INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  preference_order INTEGER NOT NULL,
  cast_name        TEXT NOT NULL,
  cast_id          INTEGER NULL
);

CREATE TABLE applicant_extra (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  field_key    TEXT NOT NULL,
  field_value  TEXT
);

CREATE TABLE lottery_results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id  INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  is_guaranteed INTEGER NOT NULL DEFAULT 0,
  drawn_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX idx_applicant_casts_cast_id
  ON applicant_casts(cast_id);

CREATE INDEX idx_applicants_x_id
  ON applicants(x_id);

CREATE TABLE session_workflow_state (
  id                          INTEGER PRIMARY KEY CHECK (id = 1),
  session_token               TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  is_lottery_read_only        INTEGER NOT NULL DEFAULT 0
                                CHECK (is_lottery_read_only IN (0, 1)),
  matching_type_code          TEXT NOT NULL DEFAULT 'M001'
                                CHECK (matching_type_code IN ('M000', 'M001', 'M002', 'M003')),
  lottery_count               INTEGER NOT NULL DEFAULT 1 CHECK (lottery_count >= 1),
  rotation_count              INTEGER NOT NULL DEFAULT 2 CHECK (rotation_count >= 1),
  total_tables                INTEGER NOT NULL DEFAULT 15 CHECK (total_tables >= 1),
  users_per_table             INTEGER NOT NULL DEFAULT 1 CHECK (users_per_table >= 1),
  casts_per_rotation          INTEGER NOT NULL DEFAULT 1 CHECK (casts_per_rotation >= 1),
  reserve_same_day_slots      INTEGER NOT NULL DEFAULT 0 CHECK (reserve_same_day_slots IN (0, 1)),
  same_day_slot_count         INTEGER NOT NULL DEFAULT 0 CHECK (same_day_slot_count >= 0),
  same_day_slot_unit          TEXT NOT NULL DEFAULT 'table'
                                CHECK (same_day_slot_unit IN ('person', 'table')),
  condition_revision          INTEGER NOT NULL DEFAULT 0,
  lottery_result_revision     INTEGER
);

INSERT INTO session_workflow_state (id) VALUES (1);
";

pub(crate) const SESSION_REQUIRED_TABLES: &[&str] = &["applicants", "applicant_casts", "applicant_extra", "lottery_results", "session_workflow_state"];

pub(crate) const SESSION_SCHEMA_QUERIES: &[&str] = &[
    "SELECT id, x_id, name, vrc_url, preference_mode, is_guaranteed, created_at FROM applicants LIMIT 0",
    "SELECT id, applicant_id, preference_order, cast_name, cast_id FROM applicant_casts LIMIT 0",
    "SELECT id, applicant_id, field_key, field_value FROM applicant_extra LIMIT 0",
    "SELECT id, applicant_id, is_guaranteed, drawn_at FROM lottery_results LIMIT 0",
    "SELECT id, session_token, is_lottery_read_only, matching_type_code, lottery_count, rotation_count, total_tables, users_per_table, casts_per_rotation, reserve_same_day_slots, same_day_slot_count, same_day_slot_unit, condition_revision, lottery_result_revision FROM session_workflow_state LIMIT 0",
];

pub(crate) fn is_retryable_connection_setup_error(error: &rusqlite::Error) -> bool {
    matches!(
        error,
        rusqlite::Error::SqliteFailure(sqlite_error, _)
            if sqlite_error.code == rusqlite::ErrorCode::DatabaseBusy || (sqlite_error.extended_code & 0xff) == rusqlite::ffi::SQLITE_PROTOCOL
    )
}

pub(crate) fn configure_connection(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    // すでに WAL の DB へ毎回 PRAGMA journal_mode = WAL を発行すると、Windows で並列 open 時に SQLITE_PROTOCOL を起こし得るため避ける。
    let deadline = std::time::Instant::now() + SQLITE_BUSY_TIMEOUT;
    loop {
        let result = conn.query_row("PRAGMA journal_mode", [], |row| row.get::<_, String>(0)).and_then(|mode| if mode.eq_ignore_ascii_case("wal") { Ok(()) } else { conn.execute_batch("PRAGMA journal_mode = WAL;") });
        match result {
            Ok(()) => return Ok(()),
            Err(error) if is_retryable_connection_setup_error(&error) && std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Err(error) => return Err(error),
        }
    }
}

pub(crate) fn validate_required_tables(conn: &rusqlite::Connection, database_name: &str, required_tables: &[&str]) -> rusqlite::Result<()> {
    for table in required_tables {
        let exists = conn.query_row("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?1", [table], |_| Ok(())).optional()?.is_some();
        if !exists {
            return Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_SCHEMA), Some(messages::validate_required_tables::database_table_missing(&database_name, &table))));
        }
    }
    Ok(())
}

pub(crate) fn validate_schema_queries(conn: &rusqlite::Connection, database_name: &str, queries: &[&str]) -> rusqlite::Result<()> {
    for query in queries {
        if let Err(error) = conn.prepare(query) {
            return Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_SCHEMA), Some(messages::validate_schema_queries::database_failed(&database_name, &error))));
        }
    }
    Ok(())
}

pub(crate) fn validate_current_schema(conn: &rusqlite::Connection, database_name: &str, required_tables: &[&str], schema_queries: &[&str]) -> rusqlite::Result<()> {
    validate_required_tables(conn, database_name, required_tables)?;
    validate_schema_queries(conn, database_name, schema_queries)
}

pub(crate) fn initialize_schema(conn: &mut rusqlite::Connection, schema: &str, database_name: &str, required_tables: &[&str], schema_queries: &[&str]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute_batch(schema)?;
    tx.commit()?;
    validate_current_schema(conn, database_name, required_tables, schema_queries)
}

#[cfg(target_os = "windows")]
pub(crate) fn sqlite_open_path(db_path: &Path) -> PathBuf {
    // SQLiteのWindows VFSへ260文字超の絶対パスを渡せるよう、既存の親だけを拡張長表記へ変換する。
    db_path.parent().and_then(|parent| std::fs::canonicalize(parent).ok()).and_then(|parent| db_path.file_name().map(|file_name| parent.join(file_name))).unwrap_or_else(|| db_path.to_path_buf())
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn sqlite_open_path(db_path: &Path) -> PathBuf {
    db_path.to_path_buf()
}

pub(crate) fn open_connection(db_path: &Path, flags: rusqlite::OpenFlags) -> Result<rusqlite::Connection, String> {
    let sqlite_path = sqlite_open_path(db_path);
    let conn = rusqlite::Connection::open_with_flags(&sqlite_path, flags).map_err(|e| messages::open_connection::database_open_failed(&e))?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(|e| messages::open_connection::database_settings_failed(&e))?;
    configure_connection(&conn).map_err(|e| messages::open_connection::database_connection_setup_failed(&e))?;
    Ok(conn)
}

pub(crate) fn create_schema_connection(db_path: &Path, schema: &str, database_name: &str, required_tables: &[&str], schema_queries: &[&str]) -> Result<rusqlite::Connection, String> {
    if db_path.exists() {
        return Err(messages::create_schema_connection::database_text(&db_path.display()));
    }
    let db_dir = db_path.parent().ok_or_else(|| messages::create_schema_connection::DATABASE_PATH_INVALID.to_string())?;
    std::fs::create_dir_all(db_dir).map_err(|e| messages::create_schema_connection::directory_create_failed(&e))?;
    let mut conn = open_connection(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_CREATE)?;
    initialize_schema(&mut conn, schema, database_name, required_tables, schema_queries).map_err(|e| messages::create_schema_connection::database_failed(&database_name, &e))?;
    Ok(conn)
}

pub(crate) fn create_staging_directory(final_dir: &Path) -> Result<PathBuf, String> {
    if final_dir.try_exists().map_err(|e| messages::create_staging_directory::verify_failed(&e))? {
        return Err(messages::create_staging_directory::text(&final_dir.display()));
    }
    let parent = final_dir.parent().ok_or_else(|| messages::create_staging_directory::DIRECTORY_MISSING.to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| messages::create_staging_directory::directory_create_failed(&e))?;
    let directory_name = final_dir.file_name().ok_or_else(|| messages::create_staging_directory::DESTINATION_DIRECTORY_NAME_MISSING.to_string())?.to_string_lossy();

    for _ in 0..MAX_STAGING_DIRECTORY_ATTEMPTS {
        let sequence = STAGING_DIRECTORY_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let staging_dir = parent.join(format!(".{directory_name}.creating-{}-{sequence}", std::process::id()));
        match std::fs::create_dir(&staging_dir) {
            Ok(()) => return Ok(staging_dir),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => {
                return Err(messages::create_staging_directory::staging_directory_create_failed(&error));
            }
        }
    }

    Err(messages::create_staging_directory::DIRECTORY_DUPLICATE.to_string())
}

/**
 * 新しいDBを一時directory内で最後まで初期化し、完成したdirectoryだけを公開する。
 *
 * WHY: 最終パスへ直接作成すると、schemaや追加初期化の失敗後に一覧へ現れる不完全な
 * イベント・セッションが残り、同名で再作成できなくなる。一時directoryだけを失敗時の
 * 削除対象にすることで、既存データを巻き込まずに作成処理を原子的に扱える。
 */
pub(crate) fn create_initialized_directory_atomically<F>(final_dir: &Path, relative_db_path: &Path, schema: &str, database_name: &str, required_tables: &[&str], schema_queries: &[&str], initialize: F) -> Result<PathBuf, String>
where
    F: FnOnce(&mut rusqlite::Connection) -> Result<(), String>,
{
    let staging_dir = create_staging_directory(final_dir)?;
    let creation_result = (|| {
        let staging_db_path = staging_dir.join(relative_db_path);
        let mut conn = create_schema_connection(&staging_db_path, schema, database_name, required_tables, schema_queries)?;
        initialize(&mut conn)?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").map_err(|e| messages::create_initialized_directory_atomically::database_commit_failed(&e))?;
        drop(conn);

        if final_dir.try_exists().map_err(|e| messages::create_initialized_directory_atomically::verify_failed(&e))? {
            return Err(messages::create_initialized_directory_atomically::text(&final_dir.display()));
        }
        std::fs::rename(&staging_dir, final_dir).map_err(|e| messages::create_initialized_directory_atomically::publish_failed(&e))?;
        Ok(final_dir.join(relative_db_path))
    })();

    match creation_result {
        Ok(db_path) => Ok(db_path),
        Err(error) => match std::fs::remove_dir_all(&staging_dir) {
            Ok(()) => Err(error),
            Err(cleanup_error) if cleanup_error.kind() == std::io::ErrorKind::NotFound => Err(error),
            Err(cleanup_error) => Err(messages::create_initialized_directory_atomically::directory_delete_failed(&error, &cleanup_error)),
        },
    }
}

pub(crate) fn open_existing_schema_connection(db_path: &Path, database_name: &str, required_tables: &[&str], schema_queries: &[&str]) -> Result<rusqlite::Connection, String> {
    if !db_path.is_file() {
        return Err(messages::open_existing_schema_connection::database_missing(&db_path.display()));
    }
    // READ_WRITEだけで開き、存在確認後に削除された場合も空DBを再作成しない。
    let conn = open_connection(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    validate_current_schema(&conn, database_name, required_tables, schema_queries).map_err(|e| messages::open_existing_schema_connection::named_database_open_failed(&database_name, &e))?;
    Ok(conn)
}

pub(crate) fn open_existing_schema_read_only_connection(db_path: &Path, database_name: &str, required_tables: &[&str], schema_queries: &[&str]) -> Result<rusqlite::Connection, String> {
    if !db_path.is_file() {
        return Err(messages::open_existing_schema_read_only_connection::database_missing(&db_path.display()));
    }
    let conn =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|e| messages::open_existing_schema_read_only_connection::database_open_failed(&e))?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT).map_err(|e| messages::open_existing_schema_read_only_connection::database_settings_failed(&e))?;
    validate_current_schema(&conn, database_name, required_tables, schema_queries).map_err(|e| messages::open_existing_schema_read_only_connection::named_database_open_failed(&database_name, &e))?;
    Ok(conn)
}

pub(crate) fn create_event_shared_db(event_name: &str) -> Result<(), String> {
    let relative_db_path = Path::new(SHARED_DIR).join("db").join("stargazer.db");
    create_initialized_directory_atomically(&event_dir(event_name), &relative_db_path, SHARED_SCHEMA, messages::create_event_shared_db::EVENT_TEXT, SHARED_REQUIRED_TABLES, SHARED_SCHEMA_QUERIES, |_| Ok(())).map(|_| ())
}

pub(crate) fn open_event_shared_db(event_name: &str) -> Result<(PathBuf, rusqlite::Connection), String> {
    let db_path = event_shared_db_path(event_name);
    let conn = open_existing_schema_connection(&db_path, messages::open_event_shared_db::EVENT_TEXT, SHARED_REQUIRED_TABLES, SHARED_SCHEMA_QUERIES)?;
    Ok((db_path, conn))
}

pub(crate) fn open_event_shared_read_only_db(event_name: &str) -> Result<(PathBuf, rusqlite::Connection), String> {
    let db_path = event_shared_db_path(event_name);
    let conn = open_existing_schema_read_only_connection(&db_path, messages::open_event_shared_read_only_db::EVENT_TEXT, SHARED_REQUIRED_TABLES, SHARED_SCHEMA_QUERIES)?;
    Ok((db_path, conn))
}

pub(crate) fn write_session_in_progress_marker(conn: &rusqlite::Connection) -> Result<(), String> {
    let staging_dir = conn.path().and_then(|db_path| Path::new(db_path).parent()).and_then(Path::parent).map(Path::to_path_buf).ok_or_else(|| messages::write_session_in_progress_marker::SESSION_DESTINATION_SAVE_INVALID.to_string())?;
    std::fs::write(staging_dir.join(IN_PROGRESS_SESSION_MARKER), b"Stargazer import session in progress\n").map_err(|e| messages::write_session_in_progress_marker::session_save_failed(&e))
}

pub(crate) fn open_session_db(event_name: &str, timestamp: &str) -> Result<(PathBuf, rusqlite::Connection), String> {
    let db_path = session_db_path(event_name, timestamp);
    let conn = open_existing_schema_connection(&db_path, messages::open_session_db::SESSION_TEXT, SESSION_REQUIRED_TABLES, SESSION_SCHEMA_QUERIES)?;
    Ok((db_path, conn))
}

pub(crate) fn open_session_read_only_db(event_name: &str, timestamp: &str) -> Result<(PathBuf, rusqlite::Connection), String> {
    let db_path = session_db_path(event_name, timestamp);
    let conn = open_existing_schema_read_only_connection(&db_path, messages::open_session_read_only_db::SESSION_TEXT, SESSION_REQUIRED_TABLES, SESSION_SCHEMA_QUERIES)?;
    Ok((db_path, conn))
}

pub(crate) fn read_session_token(conn: &rusqlite::Connection) -> rusqlite::Result<String> {
    conn.query_row("SELECT session_token FROM session_workflow_state WHERE id = 1", [], |row| row.get(0))
}

pub(crate) fn session_has_saved_result(shared_conn: &rusqlite::Connection, session_token: &str) -> rusqlite::Result<bool> {
    shared_conn
        .query_row(
            "SELECT EXISTS(
               SELECT 1 FROM saved_results WHERE source_session_token = ?1
             )",
            [session_token],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists == 1)
}

/** 一つの作業セッションから保存できる業務結果を、抽選またはマッチングの一件に制限する。 */
pub(crate) fn reject_session_with_saved_result(event_name: &str, session_conn: &rusqlite::Connection) -> Result<(), String> {
    let session_token = read_session_token(session_conn).map_err(|e| sqlite_error(messages::reject_session_with_saved_result::SESSION_VERIFY_FAILED, e))?;
    let (_, shared_conn) = open_event_shared_db(event_name)?;
    if session_has_saved_result(&shared_conn, &session_token).map_err(|e| sqlite_error(messages::reject_session_with_saved_result::SAVE_RESULT_VERIFY_FAILED, e))? {
        return Err(messages::reject_session_with_saved_result::SESSION_RESULT_SAVE_TEXT.to_string());
    }
    Ok(())
}

/** SQLite エラーに、呼び出し元の操作名を付けたユーザー向けメッセージを作る。 */
pub(crate) fn sqlite_error(context: &str, error: rusqlite::Error) -> String {
    format!("{context}: {error}")
}

/** イベント共有 DB を、foreign key を有効化した書き込み用 connection として開く。 */
pub(crate) fn open_shared_write_connection(event_name: &str) -> Result<rusqlite::Connection, String> {
    validate_event_name(event_name)?;
    open_event_shared_db(event_name).map(|(_, conn)| conn)
}

/** 取込セッション DB を、foreign key を有効化した書き込み用 connection として開く。 */
pub(crate) fn open_session_write_connection(event_name: &str, timestamp: &str) -> Result<rusqlite::Connection, String> {
    validate_event_name(event_name)?;
    validate_timestamp(timestamp)?;
    open_session_db(event_name, timestamp).map(|(_, conn)| conn)
}

pub(crate) fn read_event_meta_value(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| row.get::<_, Option<String>>(0)).optional().map(Option::flatten)
}

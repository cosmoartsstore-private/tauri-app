//! テスト用のインメモリ SQLite フィクスチャ。
//! Mira DB は本番 `migrations::run` をそのまま実行し、StellaRecord DB は
//! 本番 DDL サブセット (`sessions` / `visits` / `find_users` / `with_users` /
//! `screenshots` / `visit_summary`) を構築する。

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use rusqlite::Connection;

use super::migrations;

/// 本番マイグレーションと `foreign_keys = ON` を適用したインメモリ Mira DB を開く。
pub fn open_mira_mem() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    migrations::run(&conn).unwrap();
    conn
}

/// Mira が読み取る `StellaRecord` スキーマ一式を構築したインメモリ DB を開く。
pub fn open_stella_mem() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "
        PRAGMA foreign_keys = ON;

        CREATE TABLE sessions (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            log_name        TEXT UNIQUE NOT NULL,
            account_id      TEXT,
            account_name    TEXT,
            start_time      DATETIME,
            end_time        DATETIME
        );

        CREATE TABLE visits (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id      INTEGER NOT NULL REFERENCES sessions(id),
            world_name      TEXT NOT NULL,
            instance_id     TEXT NOT NULL,
            instance_type   TEXT CHECK(instance_type IN ('private','friends','hidden','public','group') OR instance_type IS NULL),
            region          TEXT,
            join_time       DATETIME NOT NULL,
            leave_time      DATETIME
        );

        CREATE TABLE find_users (
            vrchat_id       TEXT PRIMARY KEY,
            account_name    TEXT NOT NULL
        );

        CREATE TABLE with_users (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            visit_id        INTEGER NOT NULL REFERENCES visits(id),
            vrchat_id       TEXT NOT NULL REFERENCES find_users(vrchat_id),
            is_self         BOOLEAN NOT NULL DEFAULT 0,
            friend_status   INTEGER NOT NULL DEFAULT 2 CHECK(friend_status IN (0,1,2)),
            join_time       DATETIME NOT NULL,
            leave_time      DATETIME,
            UNIQUE(visit_id, vrchat_id)
        );

        CREATE TABLE screenshots (
            id                INTEGER PRIMARY KEY AUTOINCREMENT,
            visit_id          INTEGER REFERENCES visits(id),
            file_path         TEXT NOT NULL,
            resolution_width  INTEGER,
            resolution_height INTEGER,
            timestamp         DATETIME NOT NULL,
            session_id        INTEGER REFERENCES sessions(id)
        );

        CREATE VIEW visit_summary AS
        SELECT
            v.id               AS visit_id,
            v.world_name,
            v.instance_id,
            v.instance_type,
            v.region,
            v.join_time,
            v.leave_time,
            unixepoch(COALESCE(v.leave_time, datetime('now', 'localtime'))) - unixepoch(v.join_time)
                               AS duration_sec,
            (SELECT COUNT(*) FROM with_users wu
             WHERE wu.visit_id = v.id AND wu.is_self = 0)
                               AS other_player_count
        FROM visits v
        ORDER BY v.join_time DESC;
        ",
    )
    .unwrap();
    conn
}

/// テスト用のセッション行を 1 件投入して ID を返す。
pub fn seed_session(stella: &Connection, log_name: &str) -> i64 {
    stella.execute("INSERT INTO sessions (log_name, account_id, account_name) VALUES (?1, 'usr_self', 'SelfUser')", [log_name]).unwrap();
    stella.last_insert_rowid()
}

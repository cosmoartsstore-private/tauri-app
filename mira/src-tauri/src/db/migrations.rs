//! Mira DB のスキーマ DDL とマイグレーション処理。
//! `PRAGMA user_version` を用いて必要なスキーマ適用を順に実行し、
//! 毎起動時に `PRAGMA optimize` でクエリプラン統計を更新する。

use rusqlite::{Connection, Result};

use crate::constants::CURRENT_SCHEMA_VERSION;

/// Mira DB を最新スキーマに揃える。
/// 1. `PRAGMA user_version` で現在のスキーマバージョンを取得
/// 2. 未適用のステップを順に実行 (各ステップは冪等)
/// 3. `user_version` を `CURRENT_SCHEMA_VERSION` に更新
/// 4. 毎起動時に `PRAGMA optimize` で統計情報を保守
pub fn run(conn: &Connection) -> Result<()> {
    let from_version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap_or(0);

    if from_version < 1 {
        apply_v1(conn)?;
    }

    conn.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION)?;

    // SQLite 3.18+ の PRAGMA optimize は必要に応じて ANALYZE を実行するため毎起動時に呼んでも軽量。
    if let Err(e) = conn.execute_batch("PRAGMA optimize;") {
        crate::utils::logging::log_warn("db", &format!("PRAGMA optimize 失敗 (継続): {e}"));
    }

    Ok(())
}

/// v1 スキーマ適用: 初期テーブル・インデックス生成とデフォルト設定投入を適用する。
fn apply_v1(conn: &Connection) -> Result<()> {
    crate::utils::logging::log_info("migrations", "v1 apply start");
    let result = apply_v1_inner(conn);
    match &result {
        Ok(()) => crate::utils::logging::log_info("migrations", "v1 apply done"),
        Err(e) => crate::utils::logging::log_error("migrations", &format!("v1 apply failed: {e}")),
    }
    result
}

#[allow(clippy::too_many_lines)]
fn apply_v1_inner(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS mira_journal_entries (
            date              TEXT PRIMARY KEY,
            user_memo         TEXT,
            created_at        DATETIME NOT NULL,
            updated_at        DATETIME NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mira_scheduled_events (
            id                    INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type            TEXT NOT NULL CHECK (event_type IN ('reservation')),
            title                 TEXT NOT NULL,
            scheduled_at          DATETIME NOT NULL,
            source                TEXT NOT NULL CHECK (source IN ('user')),
            source_ref            TEXT,
            notify_on_launch      BOOLEAN NOT NULL DEFAULT 1 CHECK (notify_on_launch IN (0, 1)),
            is_recurring          BOOLEAN NOT NULL DEFAULT 0 CHECK (is_recurring IN (0, 1)),
            remind_minutes_before INTEGER NOT NULL DEFAULT 10,
            reminded              INTEGER NOT NULL DEFAULT 0,
            recurrence_kind       TEXT,
            last_fired_at         TEXT,
            created_at            DATETIME NOT NULL
        );

        -- is_custom: ユーザーがワールド色を手動変更したか (将来 UI 用予約フラグ、現状は常に 0)
        -- StellaRecord 側に wrld_xxx を一意保存する経路がないため world_name を主キーとする。
        CREATE TABLE IF NOT EXISTS mira_world_colors (
            world_name  TEXT PRIMARY KEY,
            color_hex   TEXT NOT NULL,
            is_custom   BOOLEAN NOT NULL DEFAULT 0 CHECK (is_custom IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS mira_manual_markers (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            date      TEXT NOT NULL,
            start_pos INTEGER NOT NULL,
            end_pos   INTEGER NOT NULL,
            color     TEXT NOT NULL DEFAULT 'red' CHECK (color IN ('red','blue','green','orange')),
            CHECK (start_pos < end_pos),
            FOREIGN KEY (date) REFERENCES mira_journal_entries(date) ON DELETE CASCADE
        );

        -- value_type で文字列に格納した値の本来の型 ('bool' / 'text') を保持する。
        CREATE TABLE IF NOT EXISTS mira_settings (
            key        TEXT PRIMARY KEY,
            value      TEXT NOT NULL,
            value_type TEXT NOT NULL DEFAULT 'text'
        );

        -- source_ref: mira_scheduled_events.id の文字列化を格納する汎用キー。
        CREATE TABLE IF NOT EXISTS mira_dismissed_events (
            source_ref   TEXT PRIMARY KEY,
            dismissed_at DATETIME NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_mira_scheduled_events_scheduled_at
            ON mira_scheduled_events (scheduled_at);
        CREATE INDEX IF NOT EXISTS idx_mira_manual_markers_date
            ON mira_manual_markers (date, start_pos);
        CREATE INDEX IF NOT EXISTS idx_mira_dismissed_events_dismissed_at
            ON mira_dismissed_events (dismissed_at);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_mira_scheduled_events_unique
            ON mira_scheduled_events (title, scheduled_at);
        ",
    )?;

    // 既知の設定キーにデフォルト値を投入する (既存値は INSERT OR IGNORE で温存)。
    let defaults = [
        ("font_family", "Yomogi", "text"),
        ("font_scope", "content_only", "text"),
        ("memo_max_length", "1000", "text"),
        ("transition_enabled", "1", "bool"),
        ("snapshot_enabled", "1", "bool"),
        ("last_snapshot_seen", "", "text"),
        ("last_annual_seen", "", "text"),
        ("onboarding_completed", "0", "bool"),
        ("view_hour_start", "", "text"),
        ("view_hour_end", "", "text"),
        ("reminder_sound_enabled", "1", "bool"),
    ];

    for (key, value, value_type) in defaults {
        conn.execute("INSERT OR IGNORE INTO mira_settings (key, value, value_type) VALUES (?1, ?2, ?3)", [key, value, value_type])?;
    }

    // 既存の bool キーに 'text' が残っていた場合も 'bool' へ揃える (冪等)。
    for key in ["transition_enabled", "snapshot_enabled", "onboarding_completed", "reminder_sound_enabled"] {
        conn.execute("UPDATE mira_settings SET value_type = 'bool' WHERE key = ?1 AND value_type != 'bool'", [key])?;
    }

    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::too_many_lines)]
mod tests {
    include!("migrations_tests.rs");
}

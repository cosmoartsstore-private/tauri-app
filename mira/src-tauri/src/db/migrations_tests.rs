use super::*;

fn table_names(conn: &Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .map(std::result::Result::unwrap)
        .collect()
}

fn index_names(conn: &Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .map(std::result::Result::unwrap)
        .collect()
}

#[test]
fn fresh_schema_creates_tables_indexes_version_and_defaults() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();

    run(&conn).unwrap();

    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, CURRENT_SCHEMA_VERSION);

    assert_eq!(
        table_names(&conn),
        vec![
            "mira_dismissed_events",
            "mira_journal_entries",
            "mira_manual_markers",
            "mira_scheduled_events",
            "mira_settings",
            "mira_world_colors",
        ]
    );
    assert_eq!(
        index_names(&conn),
        vec![
            "idx_mira_dismissed_events_dismissed_at",
            "idx_mira_manual_markers_date",
            "idx_mira_scheduled_events_scheduled_at",
            "idx_mira_scheduled_events_unique",
        ]
    );

    let settings_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM mira_settings", [], |r| r.get(0))
        .unwrap();
    assert_eq!(settings_count, 11);

    let font_family: String = conn
        .query_row(
            "SELECT value FROM mira_settings WHERE key = 'font_family'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(font_family, "Yomogi");

    // 初回作成時点からすべての bool キーが value_type = 'bool' になっていること
    for key in [
        "transition_enabled",
        "snapshot_enabled",
        "onboarding_completed",
        "reminder_sound_enabled",
    ] {
        let vt: String = conn
            .query_row(
                "SELECT value_type FROM mira_settings WHERE key = ?1",
                [key],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(vt, "bool", "key={key}");
    }
}

#[test]
fn migrations_are_idempotent_and_preserve_existing_values() {
    let conn = Connection::open_in_memory().unwrap();
    run(&conn).unwrap();

    conn.execute(
        "UPDATE mira_settings SET value = 'Noto Sans JP' WHERE key = 'font_family'",
        [],
    )
    .unwrap();
    conn.execute(
        "UPDATE mira_settings SET value_type = 'text' WHERE key = 'transition_enabled'",
        [],
    )
    .unwrap();

    // 再実行および user_version=0 からの再適用でも既存値が上書きされず、bool 型も修復されること
    run(&conn).unwrap();
    conn.pragma_update(None, "user_version", 0).unwrap();
    run(&conn).unwrap();

    let font_family: String = conn
        .query_row(
            "SELECT value FROM mira_settings WHERE key = 'font_family'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(font_family, "Noto Sans JP");

    let vt: String = conn
        .query_row(
            "SELECT value_type FROM mira_settings WHERE key = 'transition_enabled'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(vt, "bool");
}

#[test]
fn check_constraints_unique_index_and_fk_cascade_are_enforced() {
    let conn = crate::db::test_fixtures::open_mira_mem();

    // 親メモ投入
    conn.execute(
        "INSERT INTO mira_journal_entries (date, user_memo, created_at, updated_at)
         VALUES ('2026-06-01', 'hello', '2026-06-01 10:00:00', '2026-06-01 10:00:00')",
        [],
    )
    .unwrap();

    // 不正色・不正範囲 (start_pos >= end_pos) は CHECK 制約で拒否
    assert!(conn
        .execute(
            "INSERT INTO mira_manual_markers (date, start_pos, end_pos, color) VALUES ('2026-06-01', 0, 2, 'purple')",
            [],
        )
        .is_err());
    assert!(conn
        .execute(
            "INSERT INTO mira_manual_markers (date, start_pos, end_pos, color) VALUES ('2026-06-01', 3, 3, 'red')",
            [],
        )
        .is_err());

    // 親が存在しない date は FK 制約で拒否
    assert!(conn
        .execute(
            "INSERT INTO mira_manual_markers (date, start_pos, end_pos, color) VALUES ('2026-06-02', 0, 2, 'red')",
            [],
        )
        .is_err());

    // 正常挿入後、親メモ削除で ON DELETE CASCADE が効くこと
    conn.execute(
        "INSERT INTO mira_manual_markers (date, start_pos, end_pos, color) VALUES ('2026-06-01', 0, 2, 'blue')",
        [],
    )
    .unwrap();
    conn.execute(
        "DELETE FROM mira_journal_entries WHERE date = '2026-06-01'",
        [],
    )
    .unwrap();
    let remaining: i64 = conn
        .query_row("SELECT COUNT(*) FROM mira_manual_markers", [], |r| r.get(0))
        .unwrap();
    assert_eq!(remaining, 0);

    // mira_scheduled_events の CHECK 制約と UNIQUE INDEX
    assert!(conn
        .execute(
            "INSERT INTO mira_scheduled_events (event_type, title, scheduled_at, source, created_at)
             VALUES ('invalid', 'A', '2026-06-01 20:00:00', 'user', '2026-06-01 10:00:00')",
            [],
        )
        .is_err());
    conn.execute(
        "INSERT INTO mira_scheduled_events (event_type, title, scheduled_at, source, created_at)
         VALUES ('reservation', 'A', '2026-06-01 20:00:00', 'user', '2026-06-01 10:00:00')",
        [],
    )
    .unwrap();
    assert!(conn
        .execute(
            "INSERT INTO mira_scheduled_events (event_type, title, scheduled_at, source, created_at)
             VALUES ('reservation', 'A', '2026-06-01 20:00:00', 'user', '2026-06-01 10:00:00')",
            [],
        )
        .is_err());
}

use super::*;

#[test]
fn open_at_path_enables_wal_foreign_keys_and_persists_across_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("mira.db");

    {
        let conn = open_at_path(&db_path).unwrap();
        assert!(db_path.exists());

        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal_mode.to_ascii_lowercase(), "wal");

        let fk: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);

        conn.execute(
            "INSERT INTO mira_journal_entries (date, user_memo, created_at, updated_at)
             VALUES ('2026-06-01', '永続化テスト', '2026-06-01 20:00:00', '2026-06-01 20:00:00')",
            [],
        )
        .unwrap();
    }

    // 再オープン後もデータと PRAGMA が維持されること
    let reopened = open_at_path(&db_path).unwrap();
    let memo: String = reopened
        .query_row(
            "SELECT user_memo FROM mira_journal_entries WHERE date = '2026-06-01'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(memo, "永続化テスト");
}

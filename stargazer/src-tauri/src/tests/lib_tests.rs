#[cfg(test)]
fn list_sessions_at(dir: &Path) -> Vec<String> {
    list_session_names_at(dir).unwrap_or_default()
}

#[cfg(test)]
fn list_events_at(root: &Path) -> Vec<String> {
    list_event_names_at(root).unwrap_or_default()
}

/**
 * 保存済み結果の選択に伴う確定当選者と現行抽選結果を、一つの状態として置換する。
 *
 * WHY: 確定当選者の変更は条件revisionを進めるため、別transactionで結果を復元すると、
 * 途中失敗時に確定当選者だけが更新され、画面と抽選結果の対応が失われる。
 */
#[cfg(test)]
fn replace_lottery_state_in_connection(
    conn: &mut rusqlite::Connection,
    rows: &[LotteryResultInput],
    expected_condition_revision: i64,
) -> rusqlite::Result<()> {
    validate_lottery_result_inputs(rows)?;
    let guaranteed_x_ids = rows
        .iter()
        .filter(|row| row.is_guaranteed)
        .map(|row| row.x_id.clone())
        .collect::<Vec<_>>();
    let tx = conn.transaction()?;
    validate_expected_condition_revision(&tx, expected_condition_revision)?;
    apply_applicant_guarantee_diff(&tx, &guaranteed_x_ids)?;
    replace_lottery_rows_in_transaction(&tx, rows)?;
    tx.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestDir(PathBuf);

    impl TestDir {
        /// 明示清掃へ所有を渡し、失敗後にDropが記録外の削除を繰り返さない。
        fn disarm(self) -> PathBuf {
            let mut directory = std::mem::ManuallyDrop::new(self);
            std::mem::take(&mut directory.0)
        }

        fn new(name: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("システム時刻がUNIX_EPOCHより前になっています")
                .as_nanos();
            let path = std::env::temp_dir()
                .join(format!("stargazer-{name}-{}-{nanos}", std::process::id()));
            std::fs::create_dir_all(&path).expect("テスト用ディレクトリを作成できません");
            Self(path)
        }

        fn db_path(&self, file_name: &str) -> PathBuf {
            self.0.join(file_name)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            if let Ok(path) = self.0.canonicalize() {
                let parent = std::env::temp_dir().canonicalize().expect("専用領域の親を解決できません");
                assert_eq!(path.parent(), Some(parent.as_path()));
                assert!(path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("stargazer-")));
                let _ = std::fs::remove_dir_all(path);
            }
        }
    }

    fn open_initialized_shared_db(path: &Path) -> rusqlite::Result<Connection> {
        let mut conn = Connection::open(path)?;
        configure_connection(&conn)?;
        initialize_schema(
            &mut conn,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )?;
        Ok(conn)
    }

    fn open_initialized_session_db(path: &Path) -> rusqlite::Result<Connection> {
        let mut conn = Connection::open(path)?;
        configure_connection(&conn)?;
        initialize_schema(
            &mut conn,
            SESSION_SCHEMA,
            "取込セッション",
            SESSION_REQUIRED_TABLES,
            SESSION_SCHEMA_QUERIES,
        )?;
        Ok(conn)
    }

    fn cast_input(name: &str) -> CastInput {
        CastInput {
            name: name.to_string(),
            is_present: true,
            contact_urls: vec![],
            ng_entries: vec![],
            aliases: vec![],
            group_name: None,
            photo_data_url: None,
            memo: None,
        }
    }

    fn applicant_input(x_id: &str) -> ApplicantInput {
        ApplicantInput {
            name: None,
            x_id: x_id.to_string(),
            vrc_url: None,
            casts: vec![],
            cast_ids: vec![],
            preference_mode: "ranked".to_string(),
            is_guaranteed: false,
            raw_extra: vec![],
        }
    }

    fn cast_patch_input() -> CastPatchInput {
        CastPatchInput {
            update_is_present: true,
            is_present: false,
            update_group_name: true,
            group_name: None,
            update_photo_data_url: false,
            photo_data_url: None,
            update_memo: true,
            memo: Some("updated".to_string()),
            update_contact_urls: true,
            contact_urls: vec!["https://example.test/new".to_string()],
            update_ng_entries: true,
            ng_entries: vec![NgUserInput {
                username: None,
                account_id: Some("@new".to_string()),
                notes: Some("NG理由".to_string()),
            }],
            update_aliases: true,
            aliases: vec!["別名A".to_string(), "別名B".to_string()],
        }
    }

    #[test]
    fn event_names_are_not_restricted_by_internal_directory_names() {
        for name in [
            SHARED_DIR,
            "SHARED",
            WEBVIEW_DATA_DIR,
            "ebwebview",
            "db",
            "LOGS",
        ] {
            assert!(validate_event_name(name).is_ok());
            assert!(is_event_directory_name(name));
        }
    }

    #[test]
    fn event_directory_filter_accepts_visible_event_names_only() {
        assert!(is_event_directory_name("Event_2026-06"));
        assert!(!is_event_directory_name("Manual Test Event"));
        assert!(!is_event_directory_name(".system"));
        assert!(!is_event_directory_name("Event.Name"));
        assert!(!is_event_directory_name(" Event"));
    }

    #[test]
    fn event_name_validation_matches_frontend_path_rules() {
        assert!(validate_event_name(&"A".repeat(64)).is_ok());
        assert!(validate_event_name(&"A".repeat(65)).is_err());
        for name in ["CON", "prn", "Aux", "NUL", "COM1", "com9", "LPT1", "lpt9"] {
            assert!(
                validate_event_name(name).is_err(),
                "{name} should be rejected"
            );
        }
        for name in ["CONCERT", "COM0", "COM10", "LPT0", "LPT10"] {
            assert!(
                validate_event_name(name).is_ok(),
                "{name} should be accepted"
            );
        }
    }

    #[test]
    fn max_length_event_database_can_be_created_beyond_legacy_windows_path_limit() {
        let dir = TestDir::new("long-event-path");
        let long_root = dir.0.join("a".repeat(120)).join("b".repeat(40));
        let event_name = "E".repeat(64);
        let final_dir = long_root.join(&event_name);
        let relative_db_path = Path::new(SHARED_DIR).join("db").join("stargazer.db");
        let expected_db_path = final_dir.join(&relative_db_path);

        assert!(validate_event_name(&event_name).is_ok());
        assert!(expected_db_path.to_string_lossy().encode_utf16().count() > 260);

        let db_path = create_initialized_directory_atomically(
            &final_dir,
            &relative_db_path,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
            |_| Ok(()),
        )
        .expect("長いパスでもイベントDBを作成できる必要があります");

        assert_eq!(db_path, expected_db_path);
        assert!(db_path.is_file());
        assert_eq!(list_events_at(&long_root), vec![event_name]);
    }

    #[test]
    fn startup_cleanup_discards_only_in_progress_and_quarantined_sessions() {
        let dir = TestDir::new("startup-session-cleanup");
        let event_dir = dir.0.join("Event_2026");
        let shared_db = event_dir.join(SHARED_DIR).join("db").join("stargazer.db");
        std::fs::create_dir_all(shared_db.parent().expect("shared DB parent"))
            .expect("shared DB directory");
        std::fs::write(&shared_db, b"").expect("shared DB marker");

        let in_progress = event_dir.join("20260808120000");
        std::fs::create_dir_all(&in_progress).expect("in-progress session");
        std::fs::write(
            in_progress.join(IN_PROGRESS_SESSION_MARKER),
            b"in progress\n",
        )
        .expect("in-progress marker");

        let quarantined = event_dir.join(".20260808130000.discarding-test");
        std::fs::create_dir_all(&quarantined).expect("quarantined session");
        let unrelated = event_dir.join("20260808140000");
        std::fs::create_dir_all(&unrelated).expect("unmarked session");

        cleanup_in_progress_sessions_at(&dir.0).expect("startup cleanup");

        assert!(!in_progress.exists());
        assert!(!quarantined.exists());
        assert!(unrelated.exists());
        assert!(shared_db.exists());
    }

    #[test]
    fn missing_database_open_does_not_create_files() {
        let dir = TestDir::new("open-existing-database");
        let db_path = dir.0.join("missing").join("shared.db");

        assert!(open_existing_schema_connection(
            &db_path,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .is_err());
        assert!(!db_path.exists());
        assert!(!db_path
            .parent()
            .expect("DB親ディレクトリが必要です")
            .exists());

        let conn = create_schema_connection(
            &db_path,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .expect("新規作成APIではDBを作成できる必要があります");
        drop(conn);
        assert!(db_path.is_file());
        assert!(create_schema_connection(
            &db_path,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .is_err());
    }

    #[test]
    fn uninitialized_existing_sqlite_is_not_claimed_as_stargazer_database() -> rusqlite::Result<()>
    {
        let dir = TestDir::new("uninitialized-existing-database");
        let db_path = dir.db_path("uninitialized.db");
        drop(Connection::open(&db_path)?);

        assert!(open_existing_schema_connection(
            &db_path,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .is_err());
        let conn = Connection::open(&db_path)?;
        let table_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_schema WHERE type = 'table'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(table_count, 0);
        Ok(())
    }

    #[test]
    fn new_shared_database_uses_current_schema() -> rusqlite::Result<()> {
        let dir = TestDir::new("current-shared-schema");
        let db_path = dir.db_path("shared.db");
        let conn = create_schema_connection(
            &db_path,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .expect("共有DBを新規作成できる必要があります");

        validate_current_schema(
            &conn,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )?;
        let foreign_keys: i64 = conn.query_row("PRAGMA foreign_keys", [], |row| row.get(0))?;
        assert_eq!(foreign_keys, 1);
        Ok(())
    }

    #[test]
    fn new_session_database_uses_current_schema_and_default_workflow() -> rusqlite::Result<()> {
        let dir = TestDir::new("current-session-schema");
        let db_path = dir.db_path("session.db");
        let conn = create_schema_connection(
            &db_path,
            SESSION_SCHEMA,
            "取込セッション",
            SESSION_REQUIRED_TABLES,
            SESSION_SCHEMA_QUERIES,
        )
        .expect("セッションDBを新規作成できる必要があります");

        validate_current_schema(
            &conn,
            "取込セッション",
            SESSION_REQUIRED_TABLES,
            SESSION_SCHEMA_QUERIES,
        )?;
        let workflow: (String, i64, Option<i64>) = conn.query_row(
            "SELECT matching_type_code, condition_revision, lottery_result_revision
             FROM session_workflow_state WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        assert_eq!(workflow, ("M001".to_string(), 0, None));
        Ok(())
    }

    #[test]
    fn failed_atomic_database_creation_leaves_no_visible_directory() {
        let dir = TestDir::new("atomic-create-failure");
        let final_dir = dir.0.join("Failed Event");
        let relative_db_path = Path::new(SHARED_DIR).join("db").join("stargazer.db");

        let result = create_initialized_directory_atomically(
            &final_dir,
            &relative_db_path,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
            |_| Err("失敗注入".to_string()),
        );

        assert!(result.is_err());
        assert!(!final_dir.exists());
        let remaining_names = std::fs::read_dir(&dir.0)
            .expect("テスト用ディレクトリを読み込める必要があります")
            .map(|entry| {
                entry
                    .expect("テスト用エントリを読み込める必要があります")
                    .file_name()
            })
            .collect::<Vec<_>>();
        assert!(remaining_names.is_empty());
    }

    #[test]
    fn atomic_event_creation_publishes_only_completed_database() {
        let dir = TestDir::new("atomic-create-success");
        let final_dir = dir.0.join("Completed_Event");
        let relative_db_path = Path::new(SHARED_DIR).join("db").join("stargazer.db");

        let db_path = create_initialized_directory_atomically(
            &final_dir,
            &relative_db_path,
            SHARED_SCHEMA,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
            |_| Ok(()),
        )
        .expect("イベントDBを作成できる必要があります");

        assert_eq!(db_path, final_dir.join(relative_db_path));
        assert_eq!(list_events_at(&dir.0), vec!["Completed_Event".to_string()]);
    }

    #[test]
    fn database_family_mismatch_is_rejected() -> rusqlite::Result<()> {
        let dir = TestDir::new("database-family");
        let session_path = dir.db_path("session.db");
        drop(open_initialized_session_db(&session_path)?);

        assert!(open_existing_schema_connection(
            &session_path,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .is_err());

        let shared_path = dir.db_path("shared.db");
        drop(open_initialized_shared_db(&shared_path)?);
        assert!(open_existing_schema_connection(
            &shared_path,
            "取込セッション",
            SESSION_REQUIRED_TABLES,
            SESSION_SCHEMA_QUERIES,
        )
        .is_err());
        assert!(session_path.is_file());
        Ok(())
    }

    #[test]
    fn shared_database_missing_required_table_is_rejected() -> rusqlite::Result<()> {
        let dir = TestDir::new("shared-missing-table");
        let db_path = dir.db_path("shared.db");
        let conn = open_initialized_shared_db(&db_path)?;
        conn.execute_batch("DROP TABLE settings;")?;
        drop(conn);

        let error = open_existing_schema_connection(
            &db_path,
            "イベント共有",
            SHARED_REQUIRED_TABLES,
            SHARED_SCHEMA_QUERIES,
        )
        .expect_err("必須テーブルがない共有DBを開いてはいけません");
        assert!(error.contains("settings"));
        Ok(())
    }

    #[test]
    fn session_database_missing_required_column_is_rejected() -> rusqlite::Result<()> {
        let dir = TestDir::new("session-missing-column");
        let db_path = dir.db_path("session.db");
        let conn = open_initialized_session_db(&db_path)?;
        conn.execute_batch(
            "DROP INDEX idx_applicant_casts_cast_id;
             ALTER TABLE applicant_casts DROP COLUMN cast_id;",
        )?;
        drop(conn);

        let error = open_existing_schema_connection(
            &db_path,
            "取込セッション",
            SESSION_REQUIRED_TABLES,
            SESSION_SCHEMA_QUERIES,
        )
        .expect_err("必須カラムがないセッションDBを開いてはいけません");
        assert!(error.contains("現行schema"));
        Ok(())
    }

    #[test]
    fn session_list_contains_valid_timestamp_directories() {
        let dir = TestDir::new("session-list");
        let missing_root = dir.0.join("missing");
        assert_eq!(list_sessions_at(&missing_root), Vec::<String>::new());

        let older = dir.0.join("20260724120000").join("db").join("stargazer.db");
        let newer = dir.0.join("20260725120000").join("db").join("stargazer.db");
        for path in [&older, &newer] {
            std::fs::create_dir_all(path.parent().expect("DB親ディレクトリが必要です"))
                .expect("テスト用DBディレクトリを作成できません");
            std::fs::write(path, []).expect("テスト用DBファイルを作成できません");
        }
        std::fs::create_dir_all(dir.0.join("20260723120000"))
            .expect("未完了セッション相当のディレクトリを作成できません");

        assert_eq!(
            list_sessions_at(&dir.0),
            vec!["20260725120000".to_string(), "20260724120000".to_string(),]
        );
    }

    #[test]
    fn same_cast_name_does_not_share_attendance_between_event_dbs() -> rusqlite::Result<()> {
        let dir = TestDir::new("event-attendance-isolation");
        let source = open_initialized_shared_db(&dir.db_path("source.db"))?;
        let target = open_initialized_shared_db(&dir.db_path("target.db"))?;
        let cast_name = "同名キャスト";

        source.execute("INSERT INTO casts (name) VALUES (?1)", [cast_name])?;
        let source_cast_id = source.last_insert_rowid();
        source.execute(
            "INSERT INTO cast_attendance (cast_id, recorded_at) VALUES (?1, '2026-06-16')",
            [source_cast_id],
        )?;
        target.execute("INSERT INTO casts (name) VALUES (?1)", [cast_name])?;

        let source_attendance_count: i64 = source.query_row(
            "SELECT COUNT(*)
             FROM cast_attendance ca
             JOIN casts c ON c.id = ca.cast_id
             WHERE c.name = ?1",
            [cast_name],
            |row| row.get(0),
        )?;
        let target_attendance_count: i64 = target.query_row(
            "SELECT COUNT(*)
             FROM cast_attendance ca
             JOIN casts c ON c.id = ca.cast_id
             WHERE c.name = ?1",
            [cast_name],
            |row| row.get(0),
        )?;

        assert_eq!(source_attendance_count, 1);
        assert_eq!(target_attendance_count, 0);
        Ok(())
    }

    #[test]
    fn persist_applicants_uses_explicit_cast_ids_including_nulls() -> rusqlite::Result<()> {
        let dir = TestDir::new("persist-applicant-cast-ids");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        let users = vec![ApplicantInput {
            name: Some("Explicit".to_string()),
            x_id: "@explicit".to_string(),
            vrc_url: None,
            casts: vec![
                "Cast A".to_string(),
                "Cast B".to_string(),
                "Cast C".to_string(),
            ],
            cast_ids: vec![Some(900), None, None],
            preference_mode: "ranked".to_string(),
            is_guaranteed: false,
            raw_extra: vec![],
        }];

        persist_applicants_in_connection(&mut conn, &users)?;

        let rows = {
            let mut stmt = conn.prepare(
                "SELECT a.x_id, ac.cast_name, ac.cast_id
                 FROM applicant_casts ac
                 JOIN applicants a ON a.id = ac.applicant_id
                 ORDER BY a.id, ac.preference_order",
            )?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };

        assert_eq!(
            rows,
            vec![
                ("explicit".to_string(), "Cast A".to_string(), Some(900)),
                ("explicit".to_string(), "Cast B".to_string(), None),
                ("explicit".to_string(), "Cast C".to_string(), None),
            ]
        );
        Ok(())
    }

    #[test]
    fn invalid_applicant_payload_is_rejected_before_replacement() -> rusqlite::Result<()> {
        let dir = TestDir::new("invalid-applicant-payload");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@existing', 'ranked')",
            [],
        )?;
        let mut invalid = applicant_input("@new");
        invalid.casts = vec!["Cast A".to_string()];

        assert!(persist_applicants_in_connection(&mut conn, &[invalid]).is_err());
        let remaining_x_id: String =
            conn.query_row("SELECT x_id FROM applicants", [], |row| row.get(0))?;

        assert_eq!(remaining_x_id, "@existing");
        Ok(())
    }

    #[test]
    fn applicant_can_be_deleted_by_id_while_other_invalid_x_ids_remain() -> rusqlite::Result<()> {
        let dir = TestDir::new("delete-invalid-applicant");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@Duplicate', 'ranked')",
            [],
        )?;
        let duplicate_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES (' @duplicate ', 'ranked')",
            [],
        )?;
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('', 'ranked')",
            [],
        )?;
        let empty_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO lottery_results (applicant_id, is_guaranteed) VALUES (?1, 0)",
            [duplicate_id],
        )?;
        delete_applicant_in_connection(&mut conn, duplicate_id)?;
        assert!(validate_stored_applicant_x_ids(&conn).is_err());
        delete_applicant_in_connection(&mut conn, empty_id)?;

        validate_stored_applicant_x_ids(&conn)?;
        let remaining_x_id: String =
            conn.query_row("SELECT x_id FROM applicants", [], |row| row.get(0))?;
        let lottery_result_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM lottery_results", [], |row| row.get(0))?;
        let (condition_revision, result_revision): (i64, Option<i64>) = conn.query_row(
            "SELECT condition_revision, lottery_result_revision
             FROM session_workflow_state
             WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;

        assert_eq!(remaining_x_id, " @duplicate ");
        assert_eq!(lottery_result_count, 0);
        assert_eq!(condition_revision, 2);
        assert_eq!(result_revision, None);
        Ok(())
    }

    #[test]
    fn lottery_result_cannot_be_replaced_while_stored_x_ids_are_invalid() -> rusqlite::Result<()> {
        let dir = TestDir::new("invalid-stored-x-id-lottery");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@Duplicate', 'ranked')",
            [],
        )?;
        let applicant_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES (' @duplicate ', 'ranked')",
            [],
        )?;
        conn.execute(
            "INSERT INTO lottery_results (applicant_id, is_guaranteed) VALUES (?1, 0)",
            [applicant_id],
        )?;
        let rows = vec![LotteryResultInput {
            x_id: "@Duplicate".to_string(),
            is_guaranteed: false,
        }];

        assert!(replace_lottery_results_in_connection(&mut conn, &rows, 0).is_err());
        let remaining_result: i64 =
            conn.query_row("SELECT applicant_id FROM lottery_results", [], |row| {
                row.get(0)
            })?;
        assert_eq!(remaining_result, applicant_id);
        Ok(())
    }

    #[test]
    fn applicant_validation_rejects_inconsistent_preference_payloads() {
        let mut invalid_mode = applicant_input("@invalid-mode");
        invalid_mode.preference_mode = "unknown".to_string();
        assert!(validate_applicant_inputs(&[invalid_mode]).is_err());

        let mut invalid_empty_cast = applicant_input("@invalid-empty-cast");
        invalid_empty_cast.casts = vec![String::new()];
        invalid_empty_cast.cast_ids = vec![Some(1)];
        assert!(validate_applicant_inputs(&[invalid_empty_cast]).is_err());
    }

    #[test]
    fn rename_cast_preserves_id_and_session_snapshot() -> rusqlite::Result<()> {
        let dir = TestDir::new("rename-cast-stable-id");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        let cast_id = insert_cast_in_connection(&mut shared, &cast_input("旧キャスト"))?;
        let session = open_initialized_session_db(&dir.db_path("session.db"))?;
        session.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@applicant', 'ranked')",
            [],
        )?;
        session.execute(
            "INSERT INTO applicant_casts
               (applicant_id, preference_order, cast_name, cast_id)
             VALUES (1, 0, '旧キャスト', ?1)",
            [cast_id],
        )?;

        rename_cast_in_connection(&mut shared, cast_id, "新キャスト")?;

        let renamed_row: (i64, String) =
            shared.query_row("SELECT id, name FROM casts", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?;
        let session_snapshot: (String, i64) = session.query_row(
            "SELECT cast_name, cast_id FROM applicant_casts",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        assert_eq!(renamed_row, (cast_id, "新キャスト".to_string()));
        assert_eq!(session_snapshot, ("旧キャスト".to_string(), cast_id));
        Ok(())
    }

    #[test]
    fn deleting_and_reinserting_same_name_does_not_relink_session_id() -> rusqlite::Result<()> {
        let dir = TestDir::new("delete-reinsert-cast-id");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        let original_id = insert_cast_in_connection(&mut shared, &cast_input("Cast A"))?;
        let session = open_initialized_session_db(&dir.db_path("session.db"))?;
        session.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@applicant', 'ranked')",
            [],
        )?;
        session.execute(
            "INSERT INTO applicant_casts
               (applicant_id, preference_order, cast_name, cast_id)
             VALUES (1, 0, 'Cast A', ?1)",
            [original_id],
        )?;

        delete_cast_in_connection(&mut shared, original_id)?;
        let replacement_id = insert_cast_in_connection(&mut shared, &cast_input("Cast A"))?;

        let stored_session_id: i64 =
            session.query_row("SELECT cast_id FROM applicant_casts", [], |row| row.get(0))?;
        assert_ne!(replacement_id, original_id);
        assert_eq!(stored_session_id, original_id);
        Ok(())
    }

    #[test]
    fn persist_applicants_failure_keeps_existing_rows_and_lottery_result() -> rusqlite::Result<()> {
        let dir = TestDir::new("persist-applicants-rollback");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        conn.execute(
            "INSERT INTO applicants (x_id, name, preference_mode) VALUES (?1, ?2, 'ranked')",
            rusqlite::params!["@old_user", "Old User"],
        )?;
        let old_applicant_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO lottery_results (applicant_id, is_guaranteed) VALUES (?1, 0)",
            [old_applicant_id],
        )?;
        conn.execute_batch(
            "CREATE TRIGGER reject_new_applicant
             BEFORE INSERT ON applicants
             WHEN NEW.x_id = 'duplicate'
             BEGIN
               SELECT RAISE(ABORT, 'テスト用の応募者保存失敗');
             END;",
        )?;

        let users = vec![
            ApplicantInput {
                name: Some("New User".to_string()),
                x_id: "@duplicate".to_string(),
                vrc_url: None,
                casts: vec!["Cast A".to_string()],
                cast_ids: vec![None],
                preference_mode: "ranked".to_string(),
                is_guaranteed: false,
                raw_extra: vec![],
            },
            ApplicantInput {
                name: Some("Duplicate User".to_string()),
                x_id: "@duplicate".to_string(),
                vrc_url: None,
                casts: vec![],
                cast_ids: vec![],
                preference_mode: "flat".to_string(),
                is_guaranteed: true,
                raw_extra: vec![],
            },
        ];

        assert!(persist_applicants_in_connection(&mut conn, &users).is_err());
        let applicant_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM applicants", [], |row| row.get(0))?;
        let lottery_result_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM lottery_results", [], |row| row.get(0))?;

        assert_eq!(applicant_count, 1);
        assert_eq!(lottery_result_count, 1);
        Ok(())
    }

    #[test]
    fn applicant_replacement_advances_revision_and_rejects_old_lottery() -> rusqlite::Result<()> {
        let dir = TestDir::new("applicant-replacement-revision");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;

        persist_applicants_in_connection(&mut conn, &[applicant_input("@same")])?;
        let revision: i64 = conn.query_row(
            "SELECT condition_revision FROM session_workflow_state WHERE id = 1",
            [],
            |row| row.get(0),
        )?;
        let old_rows = vec![LotteryResultInput {
            x_id: "@same".to_string(),
            is_guaranteed: false,
        }];

        assert_eq!(revision, 1);
        assert!(replace_lottery_results_in_connection(&mut conn, &old_rows, 0).is_err());
        let result_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM lottery_results", [], |row| row.get(0))?;
        assert_eq!(result_count, 0);
        Ok(())
    }

    #[test]
    fn lottery_result_validation_rejects_empty_and_duplicate_x_ids() {
        assert!(validate_lottery_result_inputs(&[LotteryResultInput {
            x_id: " ".to_string(),
            is_guaranteed: false,
        }])
        .is_err());
        assert!(validate_lottery_result_inputs(&[
            LotteryResultInput {
                x_id: "@duplicate".to_string(),
                is_guaranteed: false,
            },
            LotteryResultInput {
                x_id: " @DUPLICATE ".to_string(),
                is_guaranteed: true,
            },
        ])
        .is_err());
    }

    #[test]
    fn replace_lottery_results_failure_keeps_existing_rows() -> rusqlite::Result<()> {
        let dir = TestDir::new("replace-lottery-rollback");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@old_user', 'ranked')",
            [],
        )?;
        let applicant_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO lottery_results (applicant_id, is_guaranteed) VALUES (?1, 1)",
            [applicant_id],
        )?;

        let rows = vec![LotteryResultInput {
            x_id: "@missing".to_string(),
            is_guaranteed: false,
        }];

        assert!(replace_lottery_results_in_connection(&mut conn, &rows, 0).is_err());
        let remaining_applicant_id: i64 =
            conn.query_row("SELECT applicant_id FROM lottery_results", [], |row| {
                row.get(0)
            })?;
        assert_eq!(remaining_applicant_id, applicant_id);
        Ok(())
    }

    #[test]
    fn lottery_state_replace_is_atomic_and_rejects_changed_revision() -> rusqlite::Result<()> {
        let dir = TestDir::new("replace-lottery-state");
        let mut conn = open_initialized_session_db(&dir.db_path("session.db"))?;
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@first', 'ranked')",
            [],
        )?;
        let first_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO applicants (x_id, preference_mode) VALUES ('@second', 'ranked')",
            [],
        )?;
        let second_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO lottery_results (applicant_id, is_guaranteed) VALUES (?1, 0)",
            [first_id],
        )?;

        let rows = vec![LotteryResultInput {
            x_id: "@second".to_string(),
            is_guaranteed: true,
        }];
        replace_lottery_state_in_connection(&mut conn, &rows, 0)?;

        let (condition_revision, result_revision): (i64, Option<i64>) = conn.query_row(
            "SELECT condition_revision, lottery_result_revision
             FROM session_workflow_state WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let result_applicant_id: i64 =
            conn.query_row("SELECT applicant_id FROM lottery_results", [], |row| {
                row.get(0)
            })?;
        assert_eq!(condition_revision, 1);
        assert_eq!(result_revision, Some(1));
        assert_eq!(result_applicant_id, second_id);

        let stale_rows = vec![LotteryResultInput {
            x_id: "@first".to_string(),
            is_guaranteed: false,
        }];
        assert!(replace_lottery_results_in_connection(&mut conn, &stale_rows, 0).is_err());
        let unchanged_applicant_id: i64 =
            conn.query_row("SELECT applicant_id FROM lottery_results", [], |row| {
                row.get(0)
            })?;
        assert_eq!(unchanged_applicant_id, second_id);
        Ok(())
    }

    fn prepare_current_lottery_result(conn: &mut Connection) -> rusqlite::Result<()> {
        let mut guaranteed = applicant_input("@guaranteed");
        guaranteed.is_guaranteed = true;
        persist_applicants_in_connection(conn, &[guaranteed, applicant_input("@lottery")])?;
        let condition_revision = conn.query_row(
            "SELECT condition_revision FROM session_workflow_state WHERE id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )?;
        replace_lottery_results_in_connection(
            conn,
            &[
                LotteryResultInput {
                    x_id: "@guaranteed".to_string(),
                    is_guaranteed: true,
                },
                LotteryResultInput {
                    x_id: "@lottery".to_string(),
                    is_guaranteed: false,
                },
            ],
            condition_revision,
        )
    }

    fn matching_result_snapshot(cast_id: i64, cast_name: &str) -> serde_json::Value {
        let assignment = serde_json::json!({
            "castId": cast_id,
            "rank": 1,
            "rotationIndex": 0,
            "score": 100.0,
            "isNgWarning": false,
            "ngReason": null,
        });
        let guaranteed_user = serde_json::json!({
            "name": "確定当選者",
            "xId": "guaranteed",
        });
        let lottery_user = serde_json::json!({
            "name": "抽選当選者",
            "xId": "lottery",
        });
        serde_json::json!({
            "casts": [{
                "id": cast_id,
                "name": cast_name,
                "isPresent": true,
                "ngEntries": [],
            }],
            "applicants": [
                { "user": guaranteed_user.clone(), "matches": [assignment.clone()] },
                { "user": lottery_user.clone(), "matches": [assignment.clone()] },
            ],
            "tableSlots": [
                {
                    "tableIndex": 1,
                    "user": guaranteed_user,
                    "matches": [assignment.clone()],
                },
                {
                    "tableIndex": 2,
                    "user": lottery_user,
                    "matches": [assignment],
                },
            ],
            "scoreSummary": {
                "totalScore": 200.0,
                "averageScore": 100.0,
                "firstChoiceCount": 2,
                "secondChoiceCount": 0,
                "thirdChoiceCount": 0,
                "flatPreferenceCount": 0,
                "unpreferredCount": 0,
                "ngWarningCount": 0,
            },
        })
    }

    #[test]
    fn lottery_result_is_saved_as_a_validated_shared_snapshot() {
        let dir = TestDir::new("save-lottery-result");
        let mut session =
            open_initialized_session_db(&dir.db_path("session.db")).expect("session DB");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db")).expect("shared DB");
        prepare_current_lottery_result(&mut session).expect("current lottery result");

        let saved_result_id =
            save_lottery_result_in_connections(&mut session, &mut shared, "  保存結果  ")
                .expect("save result");
        let (snapshot, summary) = read_validated_saved_lottery_result(&shared, saved_result_id)
            .expect("read saved result");

        assert_eq!(summary.label, "保存結果");
        assert_eq!(summary.matching_type_code, "M001");
        assert_eq!(summary.lottery_count, 1);
        assert_eq!(summary.guaranteed_count, 1);
        assert_eq!(summary.winner_count, 2);
        assert_eq!(snapshot.applicants.len(), 2);
        assert_eq!(snapshot.winners.len(), 2);
        assert!(
            save_lottery_result_in_connections(&mut session, &mut shared, "二重保存",).is_err()
        );
    }

    #[test]
    fn stale_lottery_result_cannot_be_saved_to_shared_database() {
        let dir = TestDir::new("save-stale-lottery-result");
        let mut session =
            open_initialized_session_db(&dir.db_path("session.db")).expect("session DB");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db")).expect("shared DB");
        persist_applicants_in_connection(&mut session, &[applicant_input("@winner")])
            .expect("applicant");
        session
            .execute(
                "INSERT INTO lottery_results (applicant_id, is_guaranteed) VALUES (1, 0)",
                [],
            )
            .expect("stale lottery row");

        assert!(save_lottery_result_in_connections(&mut session, &mut shared, "保存",).is_err());
        let saved_count = shared
            .query_row("SELECT COUNT(*) FROM saved_results", [], |row| {
                row.get::<_, i64>(0)
            })
            .expect("saved result count");
        assert_eq!(saved_count, 0);
    }

    #[test]
    fn shared_snapshot_insert_failure_leaves_no_heading_row() {
        let dir = TestDir::new("save-lottery-result-rollback");
        let mut session =
            open_initialized_session_db(&dir.db_path("session.db")).expect("session DB");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db")).expect("shared DB");
        prepare_current_lottery_result(&mut session).expect("current lottery result");
        shared
            .execute_batch(
                "CREATE TRIGGER reject_saved_result
                 BEFORE INSERT ON saved_results
                 BEGIN
                   SELECT RAISE(ABORT, 'テスト用の保存失敗');
                 END;",
            )
            .expect("failure trigger");

        assert!(save_lottery_result_in_connections(&mut session, &mut shared, "保存",).is_err());
        let saved_count = shared
            .query_row("SELECT COUNT(*) FROM saved_results", [], |row| {
                row.get::<_, i64>(0)
            })
            .expect("saved result count");
        assert_eq!(saved_count, 0);
    }

    #[test]
    fn corrupt_saved_lottery_snapshot_is_rejected() {
        let dir = TestDir::new("corrupt-saved-lottery-result");
        let shared = open_initialized_shared_db(&dir.db_path("shared.db")).expect("shared DB");
        shared
            .execute(
                "INSERT INTO saved_results
                   (source_session_token, result_type, label, matching_type_code,
                    lottery_count, guaranteed_count, winner_count, snapshot_json)
                 VALUES ('source', 'lottery', '破損', 'M001', 1, 0, 1, '{}')",
                [],
            )
            .expect("corrupt snapshot fixture");
        let saved_result_id = shared.last_insert_rowid();

        assert!(read_validated_saved_lottery_result(&shared, saved_result_id).is_err());
    }

    #[test]
    fn matching_result_is_saved_as_a_validated_shared_snapshot() {
        let dir = TestDir::new("save-matching-result");
        let mut session =
            open_initialized_session_db(&dir.db_path("session.db")).expect("session DB");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db")).expect("shared DB");
        prepare_current_lottery_result(&mut session).expect("current lottery result");
        let cast_id =
            insert_cast_in_connection(&mut shared, &cast_input("Cast A")).expect("present cast");
        let snapshot = matching_result_snapshot(cast_id, "Cast A");

        let saved_result_id = save_matching_result_in_connections(
            &mut session,
            &mut shared,
            "  保存結果  ",
            "M001",
            2,
            &snapshot,
        )
        .expect("save matching result");
        let row: (
            String,
            String,
            String,
            Option<i64>,
            Option<i64>,
            i64,
            String,
        ) = shared
            .query_row(
                "SELECT result_type, label, matching_type_code, lottery_count,
                        guaranteed_count, winner_count, snapshot_json
                 FROM saved_results WHERE id = ?1",
                [saved_result_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .expect("saved matching row");

        assert_eq!(row.0, "matching");
        assert_eq!(row.1, "保存結果");
        assert_eq!(row.2, "M001");
        assert_eq!(row.3, None);
        assert_eq!(row.4, None);
        assert_eq!(row.5, 2);
        let restored = read_validated_matching_snapshot(&row.2, row.5, &row.6)
            .expect("read saved matching snapshot");
        assert_eq!(restored, snapshot);
        assert!(save_matching_result_in_connections(
            &mut session,
            &mut shared,
            "二重保存",
            "M001",
            2,
            &snapshot,
        )
        .is_err());
    }

    #[test]
    fn changed_cast_conditions_prevent_matching_result_save() {
        let dir = TestDir::new("save-stale-matching-result");
        let mut session =
            open_initialized_session_db(&dir.db_path("session.db")).expect("session DB");
        let mut shared = open_initialized_shared_db(&dir.db_path("shared.db")).expect("shared DB");
        prepare_current_lottery_result(&mut session).expect("current lottery result");
        let cast_id =
            insert_cast_in_connection(&mut shared, &cast_input("Cast A")).expect("present cast");
        let snapshot = matching_result_snapshot(cast_id, "Cast A");
        shared
            .execute("UPDATE casts SET name = 'Cast B' WHERE id = ?1", [cast_id])
            .expect("change cast name");

        assert!(save_matching_result_in_connections(
            &mut session,
            &mut shared,
            "保存",
            "M001",
            2,
            &snapshot,
        )
        .is_err());
        let saved_count = shared
            .query_row("SELECT COUNT(*) FROM saved_results", [], |row| {
                row.get::<_, i64>(0)
            })
            .expect("saved result count");
        assert_eq!(saved_count, 0);
    }

    #[test]
    fn corrupt_saved_matching_snapshot_is_rejected() {
        assert!(read_validated_matching_snapshot("M001", 1, "{}").is_err());
    }

    #[test]
    fn insert_cast_saves_aliases_and_ng_notes_in_same_transaction() -> rusqlite::Result<()> {
        let dir = TestDir::new("insert-cast-aliases");
        let mut conn = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        let mut cast = cast_input("Cast A");
        cast.aliases = vec!["別名A".to_string(), "別名B".to_string()];
        cast.ng_entries = vec![NgUserInput {
            username: Some("対象者".to_string()),
            account_id: Some("@target".to_string()),
            notes: Some("NG理由".to_string()),
        }];

        let cast_id = insert_cast_in_connection(&mut conn, &cast)?;
        let aliases = {
            let mut stmt =
                conn.prepare("SELECT alias FROM cast_aliases WHERE cast_id = ?1 ORDER BY id")?;
            let values = stmt
                .query_map([cast_id], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            values
        };
        let ng: (String, String, String) = conn.query_row(
            "SELECT username, userid, notes FROM cast_ng_entries WHERE cast_id = ?1",
            [cast_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;

        assert_eq!(aliases, vec!["別名A".to_string(), "別名B".to_string()]);
        assert_eq!(
            ng,
            (
                "対象者".to_string(),
                "target".to_string(),
                "NG理由".to_string()
            )
        );

        let mut duplicate_alias = cast_input("Cast B");
        duplicate_alias.aliases = vec!["同じ別名".to_string(), "同じ別名".to_string()];
        assert!(insert_cast_in_connection(&mut conn, &duplicate_alias).is_err());
        let duplicate_cast_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM casts WHERE name = 'Cast B'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(duplicate_cast_count, 0);
        Ok(())
    }

    #[test]
    fn update_cast_fields_replaces_related_rows() -> rusqlite::Result<()> {
        let dir = TestDir::new("update-cast-fields");
        let mut conn = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        conn.execute(
            "INSERT INTO casts (name, group_name) VALUES ('Cast A', 'Old')",
            [],
        )?;
        let cast_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO cast_urls (cast_id, url) VALUES (?1, 'https://example.test/old')",
            [cast_id],
        )?;
        conn.execute(
            "INSERT INTO cast_ng_entries (cast_id, username, userid) VALUES (?1, 'Old', '@old')",
            [cast_id],
        )?;
        conn.execute(
            "INSERT INTO cast_aliases (cast_id, alias) VALUES (?1, '旧別名')",
            [cast_id],
        )?;

        let patch = cast_patch_input();

        update_cast_fields_in_connection(&mut conn, cast_id, &patch)?;

        let row: (Option<String>, i64, Option<String>) = conn.query_row(
            "SELECT group_name, is_attend, memo FROM casts WHERE name = 'Cast A'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        let url: String = conn.query_row(
            "SELECT url FROM cast_urls WHERE cast_id = ?1",
            [cast_id],
            |row| row.get(0),
        )?;
        let ng: (String, String) = conn.query_row(
            "SELECT userid, notes FROM cast_ng_entries WHERE cast_id = ?1",
            [cast_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let aliases = {
            let mut stmt =
                conn.prepare("SELECT alias FROM cast_aliases WHERE cast_id = ?1 ORDER BY id")?;
            let values = stmt
                .query_map([cast_id], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            values
        };
        assert_eq!(row, (None, 0, Some("updated".to_string())));
        assert_eq!(url, "https://example.test/new");
        assert_eq!(ng, ("new".to_string(), "NG理由".to_string()));
        assert_eq!(aliases, vec!["別名A".to_string(), "別名B".to_string()]);
        Ok(())
    }

    #[test]
    fn update_cast_fields_alias_failure_rolls_back_and_retries() -> rusqlite::Result<()> {
        fn read_state(conn: &Connection) -> rusqlite::Result<serde_json::Value> {
            let casts = {
                let mut stmt = conn.prepare("SELECT id, name, group_name, is_attend, photo_data_url, memo, created_at FROM casts ORDER BY id")?;
                let rows = stmt.query_map([], |row| Ok(serde_json::json!([
                    row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, Option<String>>(2)?,
                    row.get::<_, i64>(3)?, row.get::<_, Option<String>>(4)?, row.get::<_, Option<String>>(5)?, row.get::<_, String>(6)?,
                ])))?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            let urls = {
                let mut stmt = conn.prepare("SELECT id, cast_id, url FROM cast_urls ORDER BY id")?;
                let rows = stmt.query_map([], |row| Ok(serde_json::json!([
                    row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?,
                ])))?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            let ng_entries = {
                let mut stmt = conn.prepare("SELECT id, cast_id, username, userid, notes FROM cast_ng_entries ORDER BY id")?;
                let rows = stmt.query_map([], |row| Ok(serde_json::json!([
                    row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?, row.get::<_, Option<String>>(4)?,
                ])))?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            let aliases = {
                let mut stmt = conn.prepare("SELECT id, cast_id, alias FROM cast_aliases ORDER BY id")?;
                let rows = stmt.query_map([], |row| Ok(serde_json::json!([
                    row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?,
                ])))?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            let sequences = {
                let mut stmt = conn.prepare("SELECT name, seq FROM sqlite_sequence ORDER BY name")?;
                let rows = stmt.query_map([], |row| Ok(serde_json::json!([
                    row.get::<_, String>(0)?, row.get::<_, i64>(1)?,
                ])))?.collect::<rusqlite::Result<Vec<_>>>()?;
                rows
            };
            Ok(serde_json::json!({ "casts": casts, "urls": urls, "ng_entries": ng_entries, "aliases": aliases, "sequences": sequences }))
        }

        // 失敗時は専用fixtureを保持し、正常終端では接続のcloseと清掃を明示確認する。
        let dir = TestDir::new("update-cast-fields-rollback");
        let db_path = dir.db_path("shared.db");
        let owned_root = dir.disarm();
        eprintln!("STARGAZER_CAST_ROLLBACK_OWNED_ROOT={}", owned_root.display());
        let mut conn = open_initialized_shared_db(&db_path)?;
        conn.execute_batch(
            "INSERT INTO casts (id, name, group_name, is_attend, photo_data_url, memo, created_at) VALUES
               (11, '対象キャスト', '旧組', 1, 'data:image/svg+xml;base64,PHN2Zy8+', '旧メモ', '2026-10-01 10:00:00'),
               (22, '対象外キャスト', '対象外組', 1, NULL, '対象外メモ', '2026-10-02 11:00:00');
             INSERT INTO cast_urls (id, cast_id, url) VALUES
               (101, 11, 'https://example.test/old-a'), (102, 11, 'https://example.test/old-b'),
               (103, 22, 'https://example.test/other');
             INSERT INTO cast_ng_entries (id, cast_id, username, userid, notes) VALUES
               (201, 11, '旧対象A', 'old_a', '旧理由A'), (202, 11, '旧対象B', 'old_b', NULL),
               (203, 22, '対象外NG', 'other_ng', '対象外理由');
             INSERT INTO cast_aliases (id, cast_id, alias) VALUES
               (301, 11, '旧別名A'), (302, 11, '旧別名B'), (303, 22, '対象外別名');",
        )?;
        let expected_before = serde_json::json!({
            "casts": [
                [11, "対象キャスト", "旧組", 1, "data:image/svg+xml;base64,PHN2Zy8+", "旧メモ", "2026-10-01 10:00:00"],
                [22, "対象外キャスト", "対象外組", 1, null, "対象外メモ", "2026-10-02 11:00:00"],
            ],
            "urls": [[101, 11, "https://example.test/old-a"], [102, 11, "https://example.test/old-b"], [103, 22, "https://example.test/other"]],
            "ng_entries": [[201, 11, "旧対象A", "old_a", "旧理由A"], [202, 11, "旧対象B", "old_b", null], [203, 22, "対象外NG", "other_ng", "対象外理由"]],
            "aliases": [[301, 11, "旧別名A"], [302, 11, "旧別名B"], [303, 22, "対象外別名"]],
            "sequences": [["cast_aliases", 303], ["cast_ng_entries", 203], ["cast_urls", 103], ["casts", 22]],
        });
        assert_eq!(read_state(&conn)?, expected_before);

        let patch = CastPatchInput {
            update_is_present: true,
            is_present: false,
            update_group_name: true,
            group_name: None,
            update_photo_data_url: true,
            photo_data_url: Some("data:image/svg+xml;base64,PHN2ZyBpZD0ibmV3Ii8+".to_string()),
            update_memo: true,
            memo: Some("新メモ".to_string()),
            update_contact_urls: true,
            contact_urls: vec!["https://example.test/new-a".to_string(), "https://example.test/new-b".to_string()],
            update_ng_entries: true,
            ng_entries: vec![
                NgUserInput { username: Some("新対象A".to_string()), account_id: Some("@NEW_A".to_string()), notes: Some("新理由A".to_string()) },
                NgUserInput { username: None, account_id: Some("new_b".to_string()), notes: None },
            ],
            update_aliases: true,
            aliases: vec!["新別名A".to_string(), "新別名B".to_string()],
        };
        // 先行更新と1番目の新aliasを同じtransaction内で確認してから、2番目だけを実ABORTする。
        conn.execute_batch(
            "CREATE TRIGGER reject_second_updated_alias BEFORE INSERT ON cast_aliases
             WHEN NEW.cast_id = 11 AND NEW.alias = '新別名B'
             BEGIN
               SELECT CASE WHEN
                 EXISTS (SELECT 1 FROM casts WHERE id = 11 AND is_attend = 0 AND group_name IS NULL
                   AND photo_data_url = 'data:image/svg+xml;base64,PHN2ZyBpZD0ibmV3Ii8+' AND memo = '新メモ')
                 AND (SELECT COUNT(*) FROM cast_urls WHERE cast_id = 11) = 2
                 AND EXISTS (SELECT 1 FROM cast_urls WHERE cast_id = 11 AND url = 'https://example.test/new-a')
                 AND EXISTS (SELECT 1 FROM cast_urls WHERE cast_id = 11 AND url = 'https://example.test/new-b')
                 AND (SELECT COUNT(*) FROM cast_ng_entries WHERE cast_id = 11) = 2
                 AND EXISTS (SELECT 1 FROM cast_ng_entries WHERE cast_id = 11 AND userid = 'NEW_A')
                 AND EXISTS (SELECT 1 FROM cast_ng_entries WHERE cast_id = 11 AND userid = 'new_b')
                 AND (SELECT COUNT(*) FROM cast_aliases WHERE cast_id = 11) = 1
                 AND EXISTS (SELECT 1 FROM cast_aliases WHERE cast_id = 11 AND alias = '新別名A')
               THEN RAISE(ABORT, 'cast-alias-second-insert-abort')
               ELSE RAISE(ABORT, 'cast-alias-unexpected-write-stage') END;
             END;",
        )?;
        match update_cast_fields_in_connection(&mut conn, 11, &patch) {
            Err(rusqlite::Error::SqliteFailure(error, Some(message))) => {
                assert_eq!(error.extended_code, rusqlite::ffi::SQLITE_CONSTRAINT_TRIGGER);
                assert_eq!(message, "cast-alias-second-insert-abort");
            }
            result => panic!("2番目のalias INSERTの実ABORTと異なります: {result:?}"),
        }
        assert!(conn.is_autocommit());
        assert_eq!(read_state(&conn)?, expected_before);
        conn.close().map_err(|(_, error)| error)?;

        // schema再作成やpayload変更を挟まず、再接続後の旧状態を確認してtriggerだけを解除する。
        let mut conn = Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        configure_connection(&conn)?;
        assert_eq!(read_state(&conn)?, expected_before);
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM sqlite_schema WHERE type = 'trigger' AND name = 'reject_second_updated_alias'", [], |row| row.get::<_, i64>(0))?, 1);
        conn.execute_batch("DROP TRIGGER reject_second_updated_alias;")?;
        update_cast_fields_in_connection(&mut conn, 11, &patch)?;
        assert!(conn.is_autocommit());
        let expected_after = serde_json::json!({
            "casts": [
                [11, "対象キャスト", null, 0, "data:image/svg+xml;base64,PHN2ZyBpZD0ibmV3Ii8+", "新メモ", "2026-10-01 10:00:00"],
                [22, "対象外キャスト", "対象外組", 1, null, "対象外メモ", "2026-10-02 11:00:00"],
            ],
            "urls": [[103, 22, "https://example.test/other"], [104, 11, "https://example.test/new-a"], [105, 11, "https://example.test/new-b"]],
            "ng_entries": [[203, 22, "対象外NG", "other_ng", "対象外理由"], [204, 11, "新対象A", "NEW_A", "新理由A"], [205, 11, null, "new_b", null]],
            "aliases": [[303, 22, "対象外別名"], [304, 11, "新別名A"], [305, 11, "新別名B"]],
            "sequences": [["cast_aliases", 305], ["cast_ng_entries", 205], ["cast_urls", 105], ["casts", 22]],
        });
        assert_eq!(read_state(&conn)?, expected_after);
        conn.close().map_err(|(_, error)| error)?;
        let conn = Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        configure_connection(&conn)?;
        assert_eq!(read_state(&conn)?, expected_after);
        conn.close().map_err(|(_, error)| error)?;

        let cleanup_root = owned_root.canonicalize().expect("専用rootを解決できません");
        let temp_root = std::env::temp_dir().canonicalize().expect("専用rootの親を解決できません");
        assert_eq!(cleanup_root.parent(), Some(temp_root.as_path()));
        assert!(cleanup_root.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("stargazer-update-cast-fields-rollback-")));
        std::fs::remove_dir_all(&cleanup_root).expect("接続を閉じた専用rootの清掃に失敗しました");
        assert!(matches!(std::fs::symlink_metadata(&owned_root), Err(error) if error.kind() == std::io::ErrorKind::NotFound));
        Ok(())
    }

    #[test]
    fn missing_cast_id_fails_update_rename_and_delete() -> rusqlite::Result<()> {
        let dir = TestDir::new("missing-cast-write-target");
        let mut conn = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        let missing_cast_id = 999_999;

        assert!(
            update_cast_fields_in_connection(&mut conn, missing_cast_id, &cast_patch_input())
                .is_err()
        );
        assert!(rename_cast_in_connection(&mut conn, missing_cast_id, "New Name").is_err());
        assert!(delete_cast_in_connection(&mut conn, missing_cast_id).is_err());
        Ok(())
    }

    #[test]
    fn record_cast_attendance_replaces_same_day_rows() -> rusqlite::Result<()> {
        let dir = TestDir::new("record-attendance");
        let mut conn = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        conn.execute("INSERT INTO casts (name) VALUES ('Cast A')", [])?;
        let cast_a_id = conn.last_insert_rowid();
        conn.execute("INSERT INTO casts (name) VALUES ('Cast B')", [])?;
        let cast_b_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO cast_attendance (cast_id, recorded_at) VALUES (?1, '2026-06-18')",
            [cast_a_id],
        )?;

        record_cast_attendance_in_connection(&mut conn, &[cast_b_id], "2026-06-18")?;

        let names: String = conn.query_row(
            "SELECT GROUP_CONCAT(c.name, ',')
             FROM cast_attendance ca
             JOIN casts c ON c.id = ca.cast_id
             WHERE DATE(ca.recorded_at) = DATE('2026-06-18')",
            [],
            |row| row.get(0),
        )?;

        assert_eq!(names, "Cast B");
        Ok(())
    }

    #[test]
    fn missing_cast_id_aborts_attendance_replacement() -> rusqlite::Result<()> {
        let dir = TestDir::new("record-attendance-missing-cast");
        let mut conn = open_initialized_shared_db(&dir.db_path("shared.db"))?;
        conn.execute("INSERT INTO casts (name) VALUES ('Cast A')", [])?;
        let cast_a_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO cast_attendance (cast_id, recorded_at) VALUES (?1, '2026-06-18')",
            [cast_a_id],
        )?;

        assert!(record_cast_attendance_in_connection(
            &mut conn,
            &[cast_a_id, 999_999],
            "2026-06-18",
        )
        .is_err());

        let stored_cast_id: i64 = conn.query_row(
            "SELECT cast_id FROM cast_attendance
             WHERE DATE(recorded_at) = DATE('2026-06-18')",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(stored_cast_id, cast_a_id);
        Ok(())
    }

    include!("lib_command_tests.rs");
    include!("lib_native_ipc_tests.rs");
    include!("lib_startup_tests.rs");
    include!("lib_device_settings_tests.rs");
    include!("lib_history_restart_tests.rs");
    include!("lib_restore_recovery_tests.rs");
include!("lib_hidden_settings_tests.rs");
}

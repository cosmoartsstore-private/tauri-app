// 端末設定の永続値、保存失敗時の保持、復元と後続編集を実SQLite/ZIPで確認する。

#[test]
fn command_device_settings_repeated_selection_preserves_confirmed_file_and_all_five_values() -> CommandTestResult {
    isolated_command_test("command_device_settings_repeated_selection_preserves_confirmed_file_and_all_five_values", |directory, _| {
        let expected = durable_settings_sample();
        persist_device_settings_at(&resolve_data_root(), &expected)?;
        let before = std::fs::read(directory.0.join("Data").join(DEVICE_SETTINGS_DB_FILE))?;
        let values = serde_json::to_value(&expected)?;
        for key in DEVICE_SETTING_KEYS {
            set_device_setting(key.to_string(), values[key].as_str().map(str::to_string))?;
            assert_eq!(get_device_settings()?, expected);
            assert_eq!(std::fs::read(resolve_data_root().join(DEVICE_SETTINGS_DB_FILE))?, before);
        }
        Ok(())
    })
}

fn durable_settings_sample() -> DataBackupDeviceSettings {
    DataBackupDeviceSettings {
        stargazer_theme_id: Some("skyblue".to_string()),
        stargazer_theme_customization: Some(r##"{"dark":{"accent":"#445566","colors":["#223344"],"direction":37,"intensity":24},"skyblue":{"hue":199}}"##.to_string()),
        stargazer_import_column_mappings: Some(r#"{"version":1,"entries":[{"headers":["name","X ID"],"mapping":{"name":0,"x_id":1,"vrc_url":-1,"cast1":-1,"cast2":-1,"cast3":-1,"castInputType":"single"}}]}"#.to_string()),
        stargazer_applicant_display_columns: Some(r#"{"version":1,"entries":[{"schema":["備考"],"selectedColumnIds":["vrc_url","raw_extra:0"]}]}"#.to_string()),
        stargazer_last_location: Some(r#"{"eventName":"OwnedEvent"}"#.to_string()),
    }
}

#[test]
fn device_settings_missing_store_is_empty_without_creating_or_importing_old_values() {
    let directory = TestDir::new("device-settings-missing");
    let root = directory.0.join("Data");
    assert_eq!(read_device_settings_at(&root).unwrap(), DataBackupDeviceSettings::default());
    assert!(!root.exists());
}

#[test]
fn device_settings_all_five_values_survive_connection_reopen_verbatim() {
    let directory = TestDir::new("device-settings-roundtrip");
    let root = directory.0.join("Data");
    let expected = durable_settings_sample();
    persist_device_settings_at(&root, &expected).unwrap();
    assert_eq!(read_device_settings_at(&root).unwrap(), expected);
    // public fieldと実SQLiteの値を独立して照合する。非nullの5設定を空値へ読み替えない。
    let conn = Connection::open_with_flags(root.join(DEVICE_SETTINGS_DB_FILE), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let count: i64 = conn.query_row("SELECT count(*) FROM device_settings", [], |row| row.get(0)).unwrap();
    assert_eq!(count, 5);
    let actual: String = conn.query_row("SELECT value FROM device_settings WHERE key='stargazer_theme_id'", [], |row| row.get(0)).unwrap();
    assert_eq!(actual, "skyblue");
    let location: String = conn.query_row("SELECT value FROM device_settings WHERE key='stargazer:lastLocation'", [], |row| row.get(0)).unwrap();
    assert_eq!(location, r#"{"eventName":"OwnedEvent"}"#);
    let customization: String = conn.query_row("SELECT value FROM device_settings WHERE key='stargazer_theme_customization'", [], |row| row.get(0)).unwrap();
    assert_eq!(Some(customization), expected.stargazer_theme_customization);
    assert!(root.read_dir().unwrap().all(|entry| entry.unwrap().path().file_name().unwrap() == DEVICE_SETTINGS_DB_FILE));
}

#[test]
fn device_settings_null_values_remove_previously_saved_choices() {
    let directory = TestDir::new("device-settings-clear");
    persist_device_settings_at(&directory.0, &durable_settings_sample()).unwrap();
    persist_device_settings_at(&directory.0, &DataBackupDeviceSettings::default()).unwrap();
    assert_eq!(read_device_settings_at(&directory.0).unwrap(), DataBackupDeviceSettings::default());
    let conn = Connection::open(directory.0.join(DEVICE_SETTINGS_DB_FILE)).unwrap();
    assert_eq!(conn.query_row("SELECT count(*) FROM device_settings WHERE value IS NULL", [], |row| row.get::<_, i64>(0)).unwrap(), 5);
}

#[test]
fn device_settings_invalid_new_value_keeps_every_old_value_and_file_byte() {
    let directory = TestDir::new("device-settings-invalid-write");
    let before = durable_settings_sample();
    persist_device_settings_at(&directory.0, &before).unwrap();
    let bytes = std::fs::read(directory.0.join(DEVICE_SETTINGS_DB_FILE)).unwrap();
    let mut invalid = before.clone();
    invalid.stargazer_theme_id = Some("unknown".to_string());
    assert!(persist_device_settings_at(&directory.0, &invalid).is_err());
    assert_eq!(std::fs::read(directory.0.join(DEVICE_SETTINGS_DB_FILE)).unwrap(), bytes);
    assert_eq!(read_device_settings_at(&directory.0).unwrap(), before);
}

#[test]
fn device_settings_non_current_schema_is_rejected_without_rebuilding_or_deleting() {
    let directory = TestDir::new("device-settings-invalid-schema");
    let path = directory.0.join(DEVICE_SETTINGS_DB_FILE);
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE device_settings(key TEXT PRIMARY KEY, value TEXT, previous_format TEXT); INSERT INTO device_settings VALUES('stargazer_theme_id', 'skyblue', 'original');").unwrap();
    drop(conn);
    let bytes = std::fs::read(&path).unwrap();
    assert!(read_device_settings_at(&directory.0).unwrap_err().contains("現行形式"));
    assert!(persist_device_settings_at(&directory.0, &durable_settings_sample()).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
}

#[test]
fn device_settings_incomplete_store_is_rejected_without_filling_missing_keys() {
    let directory = TestDir::new("device-settings-missing-key");
    persist_device_settings_at(&directory.0, &durable_settings_sample()).unwrap();
    let path = directory.0.join(DEVICE_SETTINGS_DB_FILE);
    let conn = Connection::open(&path).unwrap();
    conn.execute("DELETE FROM device_settings WHERE key='stargazer_theme_id'", []).unwrap();
    drop(conn);
    let bytes = std::fs::read(&path).unwrap();
    assert!(read_device_settings_at(&directory.0).unwrap_err().contains("現行形式"));
    assert!(persist_device_settings_at(&directory.0, &durable_settings_sample()).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
}

#[test]
fn device_settings_legacy_restore_marker_is_not_used_as_a_fallback() {
    let directory = TestDir::new("device-settings-old-marker");
    let marker = directory.0.join(DATA_RESTORE_TOKEN_FILE);
    std::fs::write(&marker, "1-2-3").unwrap();
    assert!(read_device_settings_at(&directory.0).unwrap_err().contains("現行形式"));
    assert_eq!(std::fs::read_to_string(marker).unwrap(), "1-2-3");
    assert!(!directory.0.join(DEVICE_SETTINGS_DB_FILE).exists());
}

#[test]
fn device_settings_real_write_lock_failure_keeps_five_values_and_allows_retry() {
    let directory = TestDir::new("device-settings-write-lock");
    let before = durable_settings_sample();
    persist_device_settings_at(&directory.0, &before).unwrap();
    let blocker = Connection::open(directory.0.join(DEVICE_SETTINGS_DB_FILE)).unwrap();
    blocker.execute_batch("BEGIN EXCLUSIVE").unwrap();
    let mut after = before.clone();
    after.stargazer_theme_id = Some("dark".to_string());
    after.stargazer_last_location = Some(r#"{"eventName":"AfterBackup"}"#.to_string());
    assert!(persist_device_settings_at(&directory.0, &after).is_err());
    blocker.execute_batch("ROLLBACK").unwrap();
    drop(blocker);
    assert_eq!(read_device_settings_at(&directory.0).unwrap(), before);
    persist_device_settings_at(&directory.0, &after).unwrap();
    assert_eq!(read_device_settings_at(&directory.0).unwrap(), after);
}

#[test]
fn device_settings_command_failed_restore_and_later_edit_use_the_same_durable_values() -> CommandTestResult {
    use std::os::windows::fs::OpenOptionsExt;
    isolated_command_test("device_settings_command_failed_restore_and_later_edit_use_the_same_durable_values", |directory, _registry| {
        create_event("OwnedEvent".to_string())?;
        set_device_setting("stargazer_theme_id".to_string(), Some("skyblue".to_string()))?;
        set_device_setting("stargazer:lastLocation".to_string(), Some(r#"{"eventName":"OwnedEvent"}"#.to_string()))?;
        let archive_settings = get_device_settings()?;
        let archive = directory.0.join("original.zip");
        create_data_backup_archive(archive.to_string_lossy().into_owned(), archive_settings.clone())?;
        let original_archive = std::fs::read(&archive)?;
        create_event("AfterBackup".to_string())?;
        set_device_setting("stargazer_theme_id".to_string(), Some("dark".to_string()))?;
        set_device_setting("stargazer:lastLocation".to_string(), Some(r#"{"eventName":"AfterBackup"}"#.to_string()))?;
        let before_failure = get_device_settings()?;
        let prepared = prepare_data_backup_restore(archive.to_string_lossy().into_owned())?;
        assert!(set_device_setting("stargazer_theme_id".to_string(), Some("skyblue".to_string())).is_err());
        let shared = resolve_data_root().join("OwnedEvent/shared/db/stargazer.db");
        let blocker = OpenOptions::new().read(true).share_mode(0).open(&shared)?;
        assert!(commit_prepared_data_backup_restore(prepared.restore_token).is_err());
        drop(blocker);
        assert_eq!(get_device_settings()?, before_failure);
        assert_eq!(std::fs::read(&archive)?, original_archive);
        set_device_setting("stargazer_theme_id".to_string(), Some("skyblue".to_string()))?;
        let after_edit = get_device_settings()?;
        assert_eq!(after_edit.stargazer_theme_id.as_deref(), Some("skyblue"));
        assert_eq!(after_edit.stargazer_last_location, before_failure.stargazer_last_location);
        let prepared = prepare_data_backup_restore(archive.to_string_lossy().into_owned())?;
        let restored = commit_prepared_data_backup_restore(prepared.restore_token)?;
        assert_eq!(restored.settings, archive_settings);
        assert_eq!(get_device_settings()?, archive_settings);
        set_device_setting("stargazer_theme_id".to_string(), Some("dark".to_string()))?;
        let after_restore_edit = get_device_settings()?;
        assert_eq!(after_restore_edit.stargazer_theme_id.as_deref(), Some("dark"));
        assert_eq!(after_restore_edit.stargazer_last_location, archive_settings.stargazer_last_location);
        assert_eq!(std::fs::read(&archive)?, original_archive);
        Ok(())
    })
}

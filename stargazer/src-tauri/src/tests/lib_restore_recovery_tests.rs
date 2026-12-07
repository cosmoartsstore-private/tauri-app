fn verify_restore_placement_and_retired_data_lock(name: &str, lock_database: bool, sharing: u32) -> CommandTestResult {
    isolated_command_test(name, |directory, _| {
        create_event("RestoreNew".to_string())?;
        set_event_meta_atomic("RestoreNew".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("復元後の新値".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        let zip = directory.0.join("recovery.zip");
        create_data_backup_archive(zip.to_string_lossy().into_owned(), DataBackupDeviceSettings::default())?;
        let original_zip = std::fs::read(&zip)?;
        delete_event("RestoreNew".to_string())?;
        create_event("OldCurrent".to_string())?;
        set_event_meta_atomic("OldCurrent".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("失敗時に維持する旧値".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        let database = event_shared_db_path("OldCurrent");
        let old_bytes = std::fs::read(&database)?;
        let extra = resolve_data_root().join("OldCurrent/shared/保持する追加file.bin");
        let extra_bytes = b"old data\0\xff\n";
        std::fs::write(&extra, extra_bytes)?;
        let empty = resolve_data_root().join("OldCurrent/shared/empty-folder"); std::fs::create_dir(&empty)?;
        let prepared = prepare_data_backup_restore(zip.to_string_lossy().into_owned())?;
        let staging = lock_pending_data_restore()?.as_ref().ok_or("専用stageがありません")?.staging_data_root.clone();
        let stage_lock = OpenOptions::new().read(true).share_mode(3).custom_flags(0x0200_0000).open(&staging)?;
        let held = std::sync::Arc::new(Mutex::new(None::<File>));
        let held_hook = held.clone();
        let retired = std::sync::Arc::new(Mutex::new(None::<PathBuf>));
        let retired_hook = retired.clone();
        let lock_error = std::sync::Arc::new(Mutex::new(None::<i32>));
        let lock_error_hook = lock_error.clone();
        *RESTORE_AFTER_RETIRE_TEST_HOOK.lock().unwrap() = Some(Box::new(move |previous| {
            *retired_hook.lock().unwrap() = Some(previous.to_path_buf());
            let target = if lock_database { previous.join("OldCurrent/shared/db/stargazer.db") } else { previous.to_path_buf() };
            match OpenOptions::new().read(true).share_mode(sharing).custom_flags(0x0200_0000).open(target) {
                Ok(file) => *held_hook.lock().unwrap() = Some(file),
                Err(error) => *lock_error_hook.lock().unwrap() = error.raw_os_error(),
            }
        }));
        let error = match commit_prepared_data_backup_restore(prepared.restore_token) {
            Err(error) => error,
            Ok(_) => panic!("専用stageの共有違反が発生しませんでした"),
        };
        let previous = retired.lock().unwrap().clone().ok_or_else(|| format!("旧Data退避後へ到達していません: {error}"))?;
        let current_data_accessible_before_release = database.is_file();
        let previous_database = previous.join("OldCurrent/shared/db/stargazer.db");
        let old_bytes_preserved_at_current = current_data_accessible_before_release && std::fs::read(&database).is_ok_and(|bytes| bytes == old_bytes);
        let secondary_lock_acquired = held.lock().unwrap().is_some();
        held.lock().unwrap().take();
        drop(stage_lock);
        let current_data_accessible_after_release = database.is_file();
        let old_bytes_preserved_at_retired = previous_database.is_file() && std::fs::read(&previous_database)? == old_bytes;
        native_browser_archive(&format!("{name}-observation.json"), &serde_json::json!({ "error": error, "old_root": directory.0.join("Data"), "retired_root": previous,
            "secondary_lock_target": if lock_database { "existing database" } else { "retired root" }, "secondary_lock_sharing": sharing, "secondary_lock_acquired": secondary_lock_acquired, "secondary_lock_os_error": *lock_error.lock().unwrap(),
            "old_bytes_preserved_at_current": old_bytes_preserved_at_current, "old_bytes_preserved_at_retired": old_bytes_preserved_at_retired,
            "current_data_accessible_before_release": current_data_accessible_before_release, "current_data_accessible_after_release": current_data_accessible_after_release,
            "error_names_retired_path": error.contains(&previous.to_string_lossy().to_string()), "zip_preserved": std::fs::read(&zip)? == original_zip,
            "required_outcome": "失敗後も元のDataの同じイベントを再表示できる", "accepted": old_bytes_preserved_at_current && current_data_accessible_after_release }))?;
        assert!(old_bytes_preserved_at_current && current_data_accessible_after_release, "復元失敗後に旧イベントのDataへ通常の保存先から接続できません: {error}");
        if lock_database {
            assert!(secondary_lock_acquired, "既存DBの共有違反が再現されていません");
            assert!(old_bytes_preserved_at_retired && error.contains("元のDataは通常の保存先へ復旧しました") && error.contains(&previous.to_string_lossy().to_string()));
        } else {
            assert!(!secondary_lock_acquired, "退避中の旧Dataのrootへrenameを妨げる新規handleが取得されました");
            assert_eq!(*lock_error.lock().unwrap(), Some(32));
        }
        assert_eq!(std::fs::read(&database)?, old_bytes);
        assert_eq!(std::fs::read(&extra)?, extra_bytes); assert!(empty.is_dir());
        assert!(!std::fs::read_dir(&directory.0)?.any(|entry| entry.is_ok_and(|entry| entry.file_name().to_string_lossy().starts_with(".Data.rollback-"))));
        assert_eq!(list_events()?, ["OldCurrent"]);
        assert_eq!(get_event_meta_read_only("OldCurrent".to_string())?.notes.as_deref(), Some("失敗時に維持する旧値"));
        let retry = prepare_data_backup_restore(zip.to_string_lossy().into_owned())?;
        assert!(commit_prepared_data_backup_restore(retry.restore_token)?.cleanup_warning.is_none());
        assert_eq!(list_events()?, ["RestoreNew"]);
        assert_eq!(get_event_meta_read_only("RestoreNew".to_string())?.notes.as_deref(), Some("復元後の新値"));
        assert_eq!(std::fs::read(&zip)?, original_zip);
        assert!(!std::fs::read_dir(&directory.0)?.any(|entry| entry.is_ok_and(|entry| entry.file_name().to_string_lossy().starts_with(".Data.rollback-"))));
        Ok(())
    })
}

#[test]
fn command_restore_stage_and_retired_root_lock_failure_preserves_old_data() -> CommandTestResult {
    verify_restore_placement_and_retired_data_lock("command_restore_stage_and_retired_root_lock_failure_preserves_old_data", false, 3)
}

#[test]
fn command_restore_stage_and_retired_db_lock_failure_preserves_old_data() -> CommandTestResult {
    verify_restore_placement_and_retired_data_lock("command_restore_stage_and_retired_db_lock_failure_preserves_old_data", true, 3)
}

#[test]
fn command_restore_stage_and_retired_exclusive_db_lock_failure_preserves_old_data() -> CommandTestResult {
    verify_restore_placement_and_retired_data_lock("command_restore_stage_and_retired_exclusive_db_lock_failure_preserves_old_data", true, 0)
}

#[test]
fn command_restore_rollback_copy_failure_preserves_current_data_and_retries() -> CommandTestResult {
    isolated_command_test("command_restore_rollback_copy_failure_preserves_current_data_and_retries", |directory, _| {
        create_event("NewBackup".to_string())?;
        let zip = directory.0.join("recovery.zip");
        create_data_backup_archive(zip.to_string_lossy().into_owned(), DataBackupDeviceSettings::default())?;
        let original_zip = std::fs::read(&zip)?;
        delete_event("NewBackup".to_string())?;
        create_event("CurrentBeforeCopy".to_string())?;
        set_event_meta_atomic("CurrentBeforeCopy".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("移動前に保持する値".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        let database = event_shared_db_path("CurrentBeforeCopy");
        let original = std::fs::read(&database)?;
        let prepared = prepare_data_backup_restore(zip.to_string_lossy().into_owned())?;
        let held = OpenOptions::new().read(true).share_mode(0).open(&database)?;
        let error = match commit_prepared_data_backup_restore(prepared.restore_token) { Err(error) => error, Ok(_) => panic!("排他的lock中に旧DBを複製できています") };
        let current_path_preserved = database.is_file();
        drop(held);
        let before_retire = !std::fs::read_dir(&directory.0)?.any(|entry| entry.is_ok_and(|entry| { let name = entry.file_name(); let name = name.to_string_lossy(); name.starts_with(".Data.rollback-") || name.starts_with(".Data.before-restore-") }));
        native_browser_archive("stargazer-rollback-copy-failure-observation.json", &serde_json::json!({ "error": error, "current_path_preserved": current_path_preserved, "old_bytes_preserved": std::fs::read(&database)? == original, "no_retire_or_partial_copy": before_retire, "zip_preserved": std::fs::read(&zip)? == original_zip }))?;
        assert!(error.contains("旧Dataを復旧用に複製できませんでした") && current_path_preserved && before_retire);
        assert_eq!(std::fs::read(&database)?, original);
        assert_eq!(get_event_meta_read_only("CurrentBeforeCopy".to_string())?.notes.as_deref(), Some("移動前に保持する値"));
        let retry = prepare_data_backup_restore(zip.to_string_lossy().into_owned())?;
        assert!(commit_prepared_data_backup_restore(retry.restore_token)?.cleanup_warning.is_none());
        assert_eq!(list_events()?, ["NewBackup"]);
        assert_eq!(std::fs::read(&zip)?, original_zip);
        Ok(())
    })
}

#[test]
fn command_restore_retired_db_cleanup_warning_keeps_restored_data_usable() -> CommandTestResult {
    isolated_command_test("command_restore_retired_db_cleanup_warning_keeps_restored_data_usable", |directory, _| {
        create_event("RestoredAfterWarning".to_string())?;
        set_event_meta_atomic("RestoredAfterWarning".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("復元成功後に利用する値".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        let zip = directory.0.join("warning-recovery.zip");
        create_data_backup_archive(zip.to_string_lossy().into_owned(), DataBackupDeviceSettings::default())?;
        let original_zip = std::fs::read(&zip)?;
        delete_event("RestoredAfterWarning".to_string())?; create_event("RetiredBeforeWarning".to_string())?;
        let old_bytes = std::fs::read(event_shared_db_path("RetiredBeforeWarning"))?;
        let held = std::sync::Arc::new(Mutex::new(None::<File>)); let hook_held = held.clone();
        let retired = std::sync::Arc::new(Mutex::new(None::<PathBuf>)); let hook_retired = retired.clone();
        *RESTORE_AFTER_RETIRE_TEST_HOOK.lock().unwrap() = Some(Box::new(move |previous| {
            *hook_retired.lock().unwrap() = Some(previous.to_path_buf());
            *hook_held.lock().unwrap() = Some(OpenOptions::new().read(true).share_mode(3).open(previous.join("RetiredBeforeWarning/shared/db/stargazer.db")).expect("旧DB cleanupの専用共有違反を作れません"));
        }));
        let prepared = prepare_data_backup_restore(zip.to_string_lossy().into_owned())?;
        let output = commit_prepared_data_backup_restore(prepared.restore_token)?;
        let previous = retired.lock().unwrap().clone().ok_or("旧Data退避へ到達していません")?;
        let warning = output.cleanup_warning.ok_or("使用中の旧DBを削除した警告がありません")?;
        assert!(warning.contains("復元前のDataを削除できませんでした") && warning.contains(&previous.to_string_lossy().to_string()));
        assert_eq!(std::fs::read(previous.join("RetiredBeforeWarning/shared/db/stargazer.db"))?, old_bytes);
        assert_eq!(list_events()?, ["RestoredAfterWarning"]);
        assert_eq!(get_event_meta_read_only("RestoredAfterWarning".to_string())?.notes.as_deref(), Some("復元成功後に利用する値"));
        assert_eq!(std::fs::read(&zip)?, original_zip);
        native_browser_archive("stargazer-restored-data-cleanup-warning-observation.json", &serde_json::json!({ "warning": warning, "retired_root": previous, "retired_database_bytes_preserved": true, "new_data_reopened": true, "restore_success_distinct_from_cleanup_warning": true, "original_zip_preserved": true }))?;
        held.lock().unwrap().take();
        let retry = prepare_data_backup_restore(zip.to_string_lossy().into_owned())?;
        assert!(commit_prepared_data_backup_restore(retry.restore_token)?.cleanup_warning.is_none());
        assert_eq!(get_event_meta_read_only("RestoredAfterWarning".to_string())?.notes.as_deref(), Some("復元成功後に利用する値"));
        assert_eq!(std::fs::read(&zip)?, original_zip);
        Ok(())
    })
}

// 保存履歴を実DB・ZIPへ固定し、再生成した別processでも同じ結果を再利用できることを確認する。
fn verify_owned_saved_history() -> CommandTestResult {
    assert_eq!(list_events()?, ["AlphaHistory", "BetaHistory"]);
    for event in ["AlphaHistory", "BetaHistory"] {
        let lottery = list_event_saved_lottery_results(event.to_string())?;
        let matching = list_event_saved_matching_results(event.to_string())?;
        assert_eq!(lottery.len(), 1);
        assert_eq!(matching.len(), 1);
        assert_eq!((lottery[0].saved_result_id, lottery[0].label.as_str(), lottery[0].winner_count), (1, format!("{event} lottery").as_str(), 2));
        assert_eq!((matching[0].saved_result_id, matching[0].label.as_str(), matching[0].winner_count), (2, format!("{event} matching").as_str(), 2));
        assert!(!lottery[0].created_at.is_empty() && !matching[0].created_at.is_empty());
        let detail = get_event_saved_matching_result(event.to_string(), 2)?;
        assert_eq!(detail.snapshot, matching_result_snapshot(1, &format!("{event} saved cast")));
        let (_, conn) = open_event_shared_db(event)?;
        assert_eq!(conn.query_row("SELECT name FROM casts WHERE id=1", [], |row| row.get::<_, String>(0))?, format!("{event} current cast"));
        assert_eq!(conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
        drop(conn);
        let restored = create_session_from_saved_lottery_atomic(event.to_string(), 1)?;
        let (_, conn) = open_session_db(event, &restored)?;
        let winners = conn.prepare("SELECT a.x_id FROM lottery_results r JOIN applicants a ON a.id=r.applicant_id ORDER BY a.x_id")?.query_map([], |row| row.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        assert_eq!(winners, ["guaranteed", "lottery"]);
        assert_eq!(conn.query_row("SELECT is_lottery_read_only FROM session_workflow_state", [], |row| row.get::<_, i64>(0))?, 1);
        drop(conn);
        assert!(delete_applicant_atomic(event.to_string(), restored.clone(), 1).is_err());
        discard_session(event.to_string(), restored)?;
        assert!(list_session_names_at(&event_dir(event))?.is_empty());
        assert_eq!(get_event_saved_matching_result(event.to_string(), 2)?.snapshot, detail.snapshot);
    }
    Ok(())
}

#[test]
fn command_all_saved_history_survives_backup_restore_and_cold_process_reopen() -> CommandTestResult {
    const NAME: &str = "command_all_saved_history_survives_backup_restore_and_cold_process_reopen";
    if let Some(root) = std::env::var_os("STARGAZER_HISTORY_REOPEN_ROOT") {
        let root = PathBuf::from(root).canonicalize()?;
        assert_eq!(root.parent(), Some(std::env::temp_dir().canonicalize()?.as_path()));
        assert!(root.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with(&format!("stargazer-{NAME}-"))));
        let path = std::env::var("STARGAZER_HISTORY_REOPEN_REGISTRY")?;
        assert!(path.starts_with("Software\\Stargazer.Tests\\fixture-"));
        let original = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        let isolated = original.open_subkey_with_flags(&path, winreg::enums::KEY_ALL_ACCESS)?;
        assert_eq!(PathBuf::from(isolated.get_value::<String, _>("HistoryOwner")?).canonicalize()?, root);
        let settings = isolated.open_subkey("Software\\CosmoArtsStore\\Stargazer")?;
        assert_eq!(PathBuf::from(settings.get_value::<String, _>("InstallLocation")?).canonicalize()?, root);
        let status = unsafe { RegOverridePredefKey(winreg::enums::HKEY_CURRENT_USER, isolated.raw_handle()) };
        assert_eq!(status, 0);
        let mut registry = CommandTestRegistry { path, original, isolated, owns_key: false, override_active: true };
        assert_eq!(resolve_app_root().canonicalize()?, root);
        verify_owned_saved_history()?;
        assert_eq!(get_device_settings()?.stargazer_theme_id.as_deref(), Some("skyblue"));
        registry.release_override()?;
        return Ok(());
    }
    isolated_command_test(NAME, |directory, registry| {
        registry.isolated.set_value("HistoryOwner", &directory.0.to_string_lossy().as_ref())?;
        for event in ["AlphaHistory", "BetaHistory"] {
            let timestamp = command_lottery_session(event)?;
            assert_eq!(save_lottery_result_atomic(event.to_string(), timestamp.clone(), format!("{event} lottery"))?, 1);
            discard_session(event.to_string(), timestamp)?;
            let mut guaranteed = applicant_input("@guaranteed");
            guaranteed.is_guaranteed = true;
            let timestamp = create_import_session_atomic(event.to_string(), vec![guaranteed, applicant_input("@lottery")])?;
            let (_, conn) = open_session_db(event, &timestamp)?;
            let revision = conn.query_row("SELECT condition_revision FROM session_workflow_state WHERE id=1", [], |row| row.get::<_, i64>(0))?;
            drop(conn);
            replace_lottery_results_atomic(event.to_string(), timestamp.clone(), vec![LotteryResultInput { x_id: "guaranteed".to_string(), is_guaranteed: true }, LotteryResultInput { x_id: "lottery".to_string(), is_guaranteed: false }], revision)?;
            let cast = insert_cast_atomic(event.to_string(), cast_input(&format!("{event} saved cast")))?;
            assert_eq!(cast, 1);
            assert_eq!(save_matching_result_atomic(event.to_string(), timestamp.clone(), format!("{event} matching"), "M001".to_string(), 2, matching_result_snapshot(cast, &format!("{event} saved cast")))?, 2);
            discard_session(event.to_string(), timestamp)?;
            rename_cast_atomic(event.to_string(), cast, format!("{event} current cast"))?;
        }
        let mut settings = durable_settings_sample();
        settings.stargazer_theme_id = Some("skyblue".to_string());
        settings.stargazer_last_location = Some("{\"eventName\":\"AlphaHistory\"}".to_string());
        let backup = directory.0.join("履歴と端末設定.zip");
        create_data_backup_archive(backup.to_string_lossy().into_owned(), settings.clone())?;
        let original_zip = std::fs::read(&backup)?;
        delete_event("BetaHistory".to_string())?;
        create_event("DiscardedAfterRestore".to_string())?;
        let prepared = prepare_data_backup_restore(backup.to_string_lossy().into_owned())?;
        let result = commit_prepared_data_backup_restore(prepared.restore_token)?;
        assert!(result.cleanup_warning.is_none());
        assert_eq!(result.settings, settings);
        assert_eq!(std::fs::read(&backup)?, original_zip);
        verify_owned_saved_history()?;
        let stdout = directory.0.join("history-reopen.stdout.log");
        let stderr = directory.0.join("history-reopen.stderr.log");
        let status = Command::new(std::env::current_exe()?).args(["--exact", &format!("tests::{NAME}"), "--nocapture"])
            .env("STARGAZER_HISTORY_REOPEN_ROOT", &directory.0).env("STARGAZER_HISTORY_REOPEN_REGISTRY", &registry.path)
            .creation_flags(0x0800_0000).stdout(std::fs::File::create(&stdout)?).stderr(std::fs::File::create(&stderr)?).status()?;
        assert!(status.success(), "別processからの履歴再読込に失敗しました: {} {}", std::fs::read_to_string(&stdout)?, std::fs::read_to_string(&stderr)?);
        assert!(std::fs::read_to_string(&stdout)?.contains("test result: ok. 1 passed; 0 failed;"));
        native_browser_archive("stargazer-saved-history-cold-reopen-evidence.json", &serde_json::json!({ "events": ["AlphaHistory", "BetaHistory"], "lottery_saved_id": 1, "matching_saved_id": 2, "history_per_event": 2, "backup_bytes_preserved": true, "cold_process_exit": status.code(), "child_stdout": std::fs::read_to_string(stdout)?, "child_stderr": std::fs::read_to_string(stderr)?, "saved_snapshot_and_current_cast_separate": true, "restored_lottery_read_only": true, "device_settings_preserved": true, "release_ui_verified": false }))?;
        Ok(())
    })
}

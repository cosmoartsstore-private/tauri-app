// 実際のcommandを専用DataとSQLiteへ接続し、返却値・保存内容・失敗時の残存状態を検証する。
type CommandTestResult = Result<(), Box<dyn std::error::Error>>;

#[link(name = "advapi32")]
extern "system" {
    fn RegOverridePredefKey(key: *mut std::ffi::c_void, replacement: *mut std::ffi::c_void) -> i32;
}

/// HKCUの差替えは単独の子processに限定し、利用者のインストール設定へ接続させない。
struct CommandTestRegistry { path: String, original: winreg::RegKey, isolated: winreg::RegKey, owns_key: bool, override_active: bool }
impl CommandTestRegistry {
    fn new() -> std::io::Result<Self> {
        let original = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).expect("現在時刻を取得できません").as_nanos();
        let path = format!("Software\\Stargazer.Tests\\fixture-{}-{nonce}", std::process::id());
        let (isolated, _) = original.create_subkey(&path)?;
        let status = unsafe { RegOverridePredefKey(winreg::enums::HKEY_CURRENT_USER, isolated.raw_handle()) };
        if status != 0 { original.delete_subkey_all(&path)?; return Err(std::io::Error::from_raw_os_error(status)); }
        Ok(Self { path, original, isolated, owns_key: true, override_active: true })
    }
    /// 親が記録・削除する専用keyを借用し、child側に未記録のkeyを作らない。
    fn borrow_owned(root: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let original = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        let path = std::env::var("STARGAZER_STARTUP_TEST_REGISTRY")?;
        let expected = format!("Software\\Stargazer.Tests\\startup-{}", root.file_name().ok_or("専用領域名がありません")?.to_str().ok_or("専用領域名を読めません")?);
        if path != expected { return Err("借用するHKCUが親所有のkeyではありません".into()); }
        let isolated = original.open_subkey_with_flags(&path, winreg::enums::KEY_ALL_ACCESS)?;
        if PathBuf::from(isolated.get_value::<String, _>("Owner")?).canonicalize()? != root.canonicalize()? { return Err("借用するHKCUのOwnerが一致しません".into()); }
        let settings = isolated.open_subkey("Software\\CosmoArtsStore\\Stargazer")?;
        if PathBuf::from(settings.get_value::<String, _>("InstallLocation")?).canonicalize()? != root.canonicalize()? { return Err("借用するHKCUのInstallLocationが一致しません".into()); }
        let status = unsafe { RegOverridePredefKey(winreg::enums::HKEY_CURRENT_USER, isolated.raw_handle()) };
        if status != 0 { return Err(std::io::Error::from_raw_os_error(status).into()); }
        Ok(Self { path, original, isolated, owns_key: false, override_active: true })
    }
    fn release_override(&mut self) -> std::io::Result<()> {
        // 明示解除の失敗後にDropが未記録の再試行をしない。
        self.override_active = false;
        let status = unsafe { RegOverridePredefKey(winreg::enums::HKEY_CURRENT_USER, std::ptr::null_mut()) };
        if status == 0 { Ok(()) } else { Err(std::io::Error::from_raw_os_error(status)) }
    }
}
impl Drop for CommandTestRegistry {
    fn drop(&mut self) {
        if self.override_active { let _ = self.release_override(); }
        if self.owns_key { let _ = self.original.delete_subkey_all(&self.path); }
    }
}

fn isolated_command_test(name: &str, verify: impl FnOnce(&TestDir, &CommandTestRegistry) -> CommandTestResult) -> CommandTestResult {
    use std::os::windows::process::CommandExt;
    if std::env::var("STARGAZER_COMMAND_TEST_CHILD").ok().as_deref() != Some(name) {
        let logs = TestDir::new("command-child-output");
        let stdout = std::fs::File::create(logs.0.join("stdout.log"))?; let stderr = std::fs::File::create(logs.0.join("stderr.log"))?;
        let mut child = Command::new(std::env::current_exe()?)
            .args(["--exact", &format!("tests::{name}"), "--nocapture"])
            .env("STARGAZER_COMMAND_TEST_CHILD", name).creation_flags(0x0800_0000).stdout(stdout).stderr(stderr).spawn()?;
        // pipe容量で停止させず、OS境界の停止時も自分で起動した子processだけを終了する。
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
        let status = loop {
            if let Some(status) = child.try_wait()? { break status; }
            if std::time::Instant::now() >= deadline {
                child.kill()?; let status = child.wait()?;
                let observation = serde_json::json!({ "case": name, "child_pid": child.id(), "parent_pid": std::process::id(), "timeout": true, "exit_code": status.code(),
                    "stdout": std::fs::read_to_string(logs.0.join("stdout.log")).ok(), "stderr": std::fs::read_to_string(logs.0.join("stderr.log")).ok(), "root_cause_resolved": false });
                if let Err(error) = native_browser_archive(&format!("stargazer-command-child-{}-{}-failure.json", std::process::id(), child.id()), &observation) { eprintln!("専用childの失敗記録を保存できません: {error}"); }
                return Err(format!("{name}: 専用子processが120秒以内に終了しませんでした").into());
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        let stdout = std::fs::read_to_string(logs.0.join("stdout.log"))?; let stderr = std::fs::read_to_string(logs.0.join("stderr.log"))?;
        if !status.success() {
            let observation = serde_json::json!({ "case": name, "child_pid": child.id(), "parent_pid": std::process::id(), "timeout": false, "exit_code": status.code(),
                "stdout": stdout, "stderr": stderr, "root_cause_resolved": false });
            if let Err(error) = native_browser_archive(&format!("stargazer-command-child-{}-{}-failure.json", std::process::id(), child.id()), &observation) { eprintln!("専用childの失敗記録を保存できません: {error}"); }
        }
        assert!(status.success(), "{name}: {stdout} {stderr}");
        assert!(stdout.contains("test result: ok. 1 passed; 0 failed;"), "{name}: 専用子processで対象testの完了を確認できません: {stdout}");
        return Ok(());
    }
    let directory = TestDir::new(name); let registry = CommandTestRegistry::new()?;
    let (settings, _) = registry.isolated.create_subkey("Software\\CosmoArtsStore\\Stargazer")?;
    settings.set_value("InstallLocation", &directory.0.to_string_lossy().as_ref())?;
    assert_eq!(resolve_app_root(), directory.0);
    assert_eq!(resolve_data_root(), directory.0.join("Data"));
    verify(&directory, &registry)
}

fn command_lottery_session(event: &str) -> Result<String, String> {
    create_event(event.to_string())?;
    let mut guaranteed = applicant_input("@guaranteed"); guaranteed.is_guaranteed = true;
    let timestamp = create_import_session_atomic(event.to_string(), vec![guaranteed, applicant_input("@lottery")])?;
    let (_, conn) = open_session_db(event, &timestamp)?;
    let revision = conn.query_row("SELECT condition_revision FROM session_workflow_state WHERE id = 1", [], |row| row.get::<_, i64>(0)).map_err(|error| error.to_string())?;
    drop(conn);
    replace_lottery_results_atomic(event.to_string(), timestamp.clone(), vec![
        LotteryResultInput { x_id: "@guaranteed".to_string(), is_guaranteed: true },
        LotteryResultInput { x_id: "@lottery".to_string(), is_guaranteed: false },
    ], revision)?;
    Ok(timestamp)
}

#[test]
fn command_event_crud_and_meta_preserve_current_schema() -> CommandTestResult {
    isolated_command_test("command_event_crud_and_meta_preserve_current_schema", |directory, _| {
        assert!(list_events()?.is_empty());
        assert!(create_event("../outside".to_string()).is_err());
        assert!(create_event("Event A".to_string()).is_err());
        create_event("Event_A".to_string())?; create_event("Event_B".to_string())?;
        assert_eq!(list_events()?, ["Event_A", "Event_B"]);
        assert!(create_event("event_a".to_string()).is_err());
        verify_event_shared_db("Event_A".to_string())?;
        let initial = get_event_meta_read_only("Event_A".to_string())?;
        assert!(initial.notes.is_none()); assert!(initial.photo_data_url.is_none());
        set_event_meta_atomic("Event_A".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("日本語のメモ".to_string()), update_photo_data_url: true, photo_data_url: Some("data:image/png;base64,AQ==".to_string()) })?;
        set_event_meta_atomic("Event_A".to_string(), EventMetaPatchInput { update_notes: false, notes: None, update_photo_data_url: true, photo_data_url: None })?;
        let updated = get_event_meta_read_only("Event_A".to_string())?;
        assert_eq!(updated.notes.as_deref(), Some("日本語のメモ")); assert!(updated.photo_data_url.is_none());
        let active_meta = get_event_meta("Event_A".to_string())?;
        assert_eq!(active_meta.notes.as_deref(), Some("日本語のメモ")); assert!(active_meta.photo_data_url.is_none());
        assert!(rename_event("Event_A".to_string(), "event_b".to_string()).is_err());
        assert!(rename_event("missing".to_string(), "renamed".to_string()).is_err());
        rename_event("Event_A".to_string(), "renamed".to_string())?;
        rename_event("renamed".to_string(), "renamed".to_string())?;
        assert_eq!(get_event_meta_read_only("renamed".to_string())?.notes.as_deref(), Some("日本語のメモ"));
        assert!(!event_dir("Event_A").exists());
        let obsolete = directory.0.join("Data/obsolete/shared/db/stargazer.db");
        std::fs::create_dir_all(obsolete.parent().expect("DB parentがありません"))?;
        let conn = Connection::open(&obsolete)?; conn.execute_batch("CREATE TABLE obsolete (id INTEGER)")?; drop(conn);
        assert!(verify_event_shared_db("obsolete".to_string()).is_err()); assert!(obsolete.exists());
        delete_event("renamed".to_string())?; delete_event("renamed".to_string())?;
        assert_eq!(list_events()?, ["Event_B", "obsolete"]); assert!(obsolete.exists());
        Ok(())
    })
}

#[test]
fn command_event_rename_sharing_failure_preserves_databases_and_retries_same_names() -> CommandTestResult {
    use std::os::windows::fs::OpenOptionsExt;

    isolated_command_test("command_event_rename_sharing_failure_preserves_databases_and_retries_same_names", |directory, registry| {
        let old = "RenameLocked"; let new = "RenameRecovered"; let other = "RenameOther";
        for (event, notes) in [(old, "改名で保持するメモ\n引用符\"保存\""), (other, "別イベントのメモ")] {
            create_event(event.into())?;
            set_event_meta_atomic(event.into(), EventMetaPatchInput { update_notes: true, notes: Some(notes.into()), update_photo_data_url: false, photo_data_url: None })?;
        }
        let cast = insert_cast_atomic(old.into(), cast_input("改名で保持するキャスト"))?;
        update_cast_fields_atomic(old.into(), cast, cast_patch_input())?;
        record_cast_attendance_atomic(old.into(), vec![cast], "2026-10-11".into())?;
        insert_cast_atomic(other.into(), cast_input("別イベントのキャスト"))?;
        let unrelated = directory.0.join("outside-data.bin"); std::fs::write(&unrelated, b"outside Data remains unchanged")?;
        let old_path = event_dir(old); let new_path = event_dir(new);
        assert!(old_path.canonicalize()?.starts_with(directory.0.canonicalize()?));
        let baseline = native_data_rename_tree(&resolve_data_root())?;
        let target_before = native_data_rename_tree(&old_path)?; let other_before = native_data_rename_tree(&event_dir(other))?;
        let lock = OpenOptions::new().read(true).share_mode(3).custom_flags(0x0200_0000).open(&old_path)?;
        let conflict = std::fs::rename(&old_path, &new_path).err().ok_or("改名を拒否するdirectory handleが成立しませんでした")?;
        assert_eq!(conflict.raw_os_error(), Some(32)); assert!(!new_path.exists());
        let error = rename_event(old.into(), new.into()).err().ok_or("共有違反中のイベント改名が成功しました")?;
        let failed = native_data_rename_tree(&resolve_data_root())?;
        native_browser_archive("stargazer-event-rename-sharing-failed.json", &serde_json::json!({
            "case": "tests::command_event_rename_sharing_failure_preserves_databases_and_retries_same_names", "owned_root": directory.0, "owned_registry": registry.path,
            "windows_sharing_error": conflict.raw_os_error(), "production_error": error, "baseline": baseline, "failed": failed,
            "locked_path": old_path, "destination_exists": new_path.exists(), "production_result_replaced": false,
        }))?;
        assert_eq!(error, format!("リネームに失敗しました: {conflict}")); assert_eq!(failed, baseline);
        assert_eq!(list_events()?, [old, other]); assert_eq!(std::fs::read(&unrelated)?, b"outside Data remains unchanged");
        drop(lock);
        rename_event(old.into(), new.into())?;
        assert!(!old_path.exists()); assert_eq!(list_events()?, [other, new]);
        let renamed = native_data_rename_tree(&new_path)?; let other_after = native_data_rename_tree(&event_dir(other))?;
        assert_eq!(renamed, target_before); assert_eq!(other_after, other_before);
        assert_eq!(std::fs::read(&unrelated)?, b"outside Data remains unchanged");
        assert_eq!(get_event_meta_read_only(new.into())?.notes.as_deref(), Some("改名で保持するメモ\n引用符\"保存\""));
        let conn = Connection::open(event_shared_db_path(new))?;
        assert_eq!(conn.query_row("SELECT name FROM casts WHERE id=?1", [cast], |row| row.get::<_, String>(0))?, "改名で保持するキャスト");
        assert_eq!(conn.query_row("SELECT cast_id FROM cast_attendance WHERE recorded_at='2026-10-11'", [], |row| row.get::<_, i64>(0))?, cast);
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM cast_aliases WHERE cast_id=?1", [cast], |row| row.get::<_, i64>(0))?, 2);
        assert_eq!(conn.query_row("SELECT userid FROM cast_ng_entries WHERE cast_id=?1", [cast], |row| row.get::<_, String>(0))?, "new");
        drop(conn);
        native_browser_archive("stargazer-event-rename-sharing-retried.json", &serde_json::json!({
            "owned_root": directory.0, "source_exists": old_path.exists(), "renamed": renamed, "other_before": other_before, "other_after": other_after,
            "saved_cast_id": cast, "same_names_retry_succeeded": true, "sql_readback_succeeded": true,
        }))?;
        Ok(())
    })
}

#[test]
fn command_event_delete_sharing_failure_preserves_other_events_and_retries_same_target() -> CommandTestResult {
    use std::os::windows::fs::OpenOptionsExt;

    isolated_command_test("command_event_delete_sharing_failure_preserves_other_events_and_retries_same_target", |directory, registry| {
        let target = "DeleteLocked"; let other = "DeleteOther";
        for (event, notes) in [(target, "削除対象のメモ"), (other, "削除対象外の保持メモ\n")] {
            create_event(event.into())?;
            set_event_meta_atomic(event.into(), EventMetaPatchInput { update_notes: true, notes: Some(notes.into()), update_photo_data_url: false, photo_data_url: None })?;
        }
        let other_cast = insert_cast_atomic(other.into(), cast_input("削除対象外のキャスト"))?;
        record_cast_attendance_atomic(other.into(), vec![other_cast], "2026-10-11".into())?;
        let unrelated = directory.0.join("outside-data.bin"); std::fs::write(&unrelated, b"outside Data remains unchanged")?;
        let locked_db = event_shared_db_path(target); let target_bytes = std::fs::read(&locked_db)?;
        assert!(locked_db.canonicalize()?.starts_with(directory.0.canonicalize()?));
        let other_before = native_data_rename_tree(&event_dir(other))?;
        // 対象DBの読込みを許可したまま、削除だけを実OS handleで拒否する。
        let lock = OpenOptions::new().read(true).share_mode(1).open(&locked_db)?;
        let probe = locked_db.with_extension("owned-delete-probe");
        let conflict = std::fs::rename(&locked_db, &probe).err().ok_or("対象DBの削除拒否handleが成立しませんでした")?;
        assert_eq!(conflict.raw_os_error(), Some(32)); assert!(!probe.exists());
        let error = delete_event(target.into()).err().ok_or("共有違反中のイベント削除が成功しました")?;
        let other_failed = native_data_rename_tree(&event_dir(other))?;
        let failed_target = native_data_rename_tree(&event_dir(target))?;
        native_browser_archive("stargazer-event-delete-sharing-failed.json", &serde_json::json!({
            "case": "tests::command_event_delete_sharing_failure_preserves_other_events_and_retries_same_target", "owned_root": directory.0, "owned_registry": registry.path,
            "windows_sharing_error": conflict.raw_os_error(), "production_error": error, "other_before": other_before, "other_failed": other_failed,
            "failed_target": failed_target, "locked_database_bytes": std::fs::read(&locked_db)?, "target_before_bytes": target_bytes,
            "production_result_replaced": false,
        }))?;
        assert_eq!(error, format!("削除に失敗しました: {conflict}")); assert_eq!(other_failed, other_before);
        assert_eq!(std::fs::read(&locked_db)?, target_bytes); assert_eq!(std::fs::read(&unrelated)?, b"outside Data remains unchanged");
        drop(lock);
        delete_event(target.into())?; delete_event(target.into())?;
        assert!(!event_dir(target).exists()); assert_eq!(list_events()?, [other]);
        let other_after = native_data_rename_tree(&event_dir(other))?; assert_eq!(other_after, other_before);
        assert_eq!(std::fs::read(&unrelated)?, b"outside Data remains unchanged");
        assert_eq!(get_event_meta_read_only(other.into())?.notes.as_deref(), Some("削除対象外の保持メモ\n"));
        let conn = Connection::open(event_shared_db_path(other))?;
        assert_eq!(conn.query_row("SELECT name FROM casts WHERE id=?1", [other_cast], |row| row.get::<_, String>(0))?, "削除対象外のキャスト");
        assert_eq!(conn.query_row("SELECT cast_id FROM cast_attendance WHERE recorded_at='2026-10-11'", [], |row| row.get::<_, i64>(0))?, other_cast);
        drop(conn);
        native_browser_archive("stargazer-event-delete-sharing-retried.json", &serde_json::json!({
            "owned_root": directory.0, "target_exists": event_dir(target).exists(), "other_before": other_before, "other_after": other_after,
            "same_target_retry_succeeded": true, "sql_readback_succeeded": true,
        }))?;
        Ok(())
    })
}

#[test]
fn command_cast_updates_and_attendance_are_atomic() -> CommandTestResult {
    isolated_command_test("command_cast_updates_and_attendance_are_atomic", |_, _| {
        let event = "cast"; create_event(event.to_string())?;
        let first = insert_cast_atomic(event.to_string(), cast_input("Cast A"))?;
        let second = insert_cast_atomic(event.to_string(), cast_input("Cast B"))?;
        update_cast_fields_atomic(event.to_string(), first, cast_patch_input())?;
        // 改名のtrimはCastManagementPageの責務であり、commandへはその確定値を渡す。
        rename_cast_atomic(event.to_string(), first, "更新名".to_string())?;
        assert!(rename_cast_atomic(event.to_string(), first, "Cast B".to_string()).is_err());
        assert!(update_cast_fields_atomic(event.to_string(), 999_999, cast_patch_input()).is_err());
        set_all_cast_presence_atomic(event.to_string(), true)?;
        let (_, conn) = open_event_shared_db(event)?;
        let row: (String, i64, Option<String>) = conn.query_row("SELECT name, is_attend, memo FROM casts WHERE id = ?1", [first], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
        assert_eq!(row, ("更新名".to_string(), 1, Some("updated".to_string())));
        assert_eq!(conn.query_row("SELECT userid FROM cast_ng_entries WHERE cast_id = ?1", [first], |row| row.get::<_, String>(0))?, "new");
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM cast_aliases WHERE cast_id = ?1", [first], |row| row.get::<_, i64>(0))?, 2);
        drop(conn);
        record_cast_attendance_atomic(event.to_string(), vec![first], "2026-10-08".to_string())?;
        record_cast_attendance_atomic(event.to_string(), vec![second], "2026-10-08".to_string())?;
        assert!(record_cast_attendance_atomic(event.to_string(), vec![first, 999_999], "2026-10-08".to_string()).is_err());
        let (_, conn) = open_event_shared_db(event)?;
        assert_eq!(conn.query_row("SELECT cast_id FROM cast_attendance WHERE recorded_at = '2026-10-08'", [], |row| row.get::<_, i64>(0))?, second);
        drop(conn);
        delete_cast_atomic(event.to_string(), first)?;
        assert!(delete_cast_atomic(event.to_string(), first).is_err());
        let (_, conn) = open_event_shared_db(event)?;
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM casts", [], |row| row.get::<_, i64>(0))?, 1);
        for table in ["cast_urls", "cast_ng_entries", "cast_aliases"] {
            assert_eq!(conn.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE cast_id = ?1"), [first], |row| row.get::<_, i64>(0))?, 0);
        }
        Ok(())
    })
}

#[test]
fn command_session_preferences_workflow_and_discard_preserve_boundaries() -> CommandTestResult {
    isolated_command_test("command_session_preferences_workflow_and_discard_preserve_boundaries", |_, _| {
        let event = "session"; create_event(event.to_string())?; create_event("other".to_string())?;
        let cast_id = insert_cast_atomic(event.to_string(), cast_input("希望キャスト"))?;
        assert!(create_import_session_atomic(event.to_string(), vec![]).is_err());
        let timestamp = create_import_session_atomic(event.to_string(), vec![applicant_input("@first"), applicant_input("@second")])?;
        verify_session_db(event.to_string(), timestamp.clone())?;
        assert!(create_import_session_atomic("other".to_string(), vec![applicant_input("@third")]).is_err());
        let (_, conn) = open_session_db(event, &timestamp)?;
        let first = conn.query_row("SELECT id FROM applicants WHERE x_id = 'first'", [], |row| row.get::<_, i64>(0))?;
        let second = conn.query_row("SELECT id FROM applicants WHERE x_id = 'second'", [], |row| row.get::<_, i64>(0))?;
        let mut workflow = read_session_workflow_input(&conn)?; drop(conn);
        update_applicant_cast_preferences_atomic(event.to_string(), timestamp.clone(), first, ApplicantCastPreferencesInput { cast_ids: vec![Some(cast_id), None] })?;
        assert!(update_applicant_cast_preferences_atomic(event.to_string(), timestamp.clone(), first, ApplicantCastPreferencesInput { cast_ids: vec![Some(999_999)] }).is_err());
        replace_applicant_guarantees_atomic(event.to_string(), timestamp.clone(), vec!["@first".to_string()])?;
        workflow.lottery_count = 2; workflow.rotation_count = 3;
        persist_session_workflow_state_atomic(event.to_string(), timestamp.clone(), workflow.clone())?;
        let (_, conn) = open_session_db(event, &timestamp)?;
        assert_eq!(conn.query_row("SELECT cast_name, cast_id FROM applicant_casts WHERE applicant_id = ?1", [first], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))?, ("希望キャスト".to_string(), cast_id));
        assert_eq!(conn.query_row("SELECT is_guaranteed FROM applicants WHERE id = ?1", [first], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(read_session_workflow_input(&conn)?.rotation_count, 3); drop(conn);
        workflow.lottery_count = 0;
        assert!(persist_session_workflow_state_atomic(event.to_string(), timestamp.clone(), workflow).is_err());
        let mut invalid = applicant_input("@invalid"); invalid.preference_mode = "unsupported".to_string();
        assert!(persist_applicants_atomic(event.to_string(), timestamp.clone(), vec![invalid]).is_err());
        delete_applicant_atomic(event.to_string(), timestamp.clone(), second)?;
        assert!(delete_applicant_atomic(event.to_string(), timestamp.clone(), second).is_err());
        let (_, conn) = open_session_db(event, &timestamp)?;
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM applicants", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(read_session_workflow_input(&conn)?.lottery_count, 2); drop(conn);
        let marker = session_in_progress_marker_path(event, &timestamp); std::fs::remove_file(&marker)?;
        assert!(discard_session(event.to_string(), timestamp.clone()).is_err()); assert!(session_dir(event, &timestamp).exists());
        std::fs::write(marker, b"")?; discard_session(event.to_string(), timestamp.clone())?;
        discard_session(event.to_string(), timestamp.clone())?;
        assert!(!session_dir(event, &timestamp).exists()); assert!(verify_event_shared_db(event.to_string()).is_ok());
        let next = create_import_session_atomic("other".to_string(), vec![applicant_input("@third")])?;
        discard_session("other".to_string(), next)?;
        Ok(())
    })
}

#[test]
fn command_import_preserves_problem_x_ids_and_lottery_rejects_them() -> CommandTestResult {
    isolated_command_test("command_import_preserves_problem_x_ids_and_lottery_rejects_them", |_, _| {
        let event = "problem_ids"; create_event(event.to_string())?;
        // DB仕様6.1の契約: 問題行は保存して修正可能にし、抽選確定の境界で拒否する。
        let timestamp = create_import_session_atomic(event.to_string(), vec![applicant_input("@same"), applicant_input("SAME"), applicant_input("invalid/id")])?;
        let (_, conn) = open_session_db(event, &timestamp)?;
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM applicants", [], |row| row.get::<_, i64>(0))?, 3);
        assert_eq!(conn.query_row("SELECT x_id FROM applicants ORDER BY id DESC LIMIT 1", [], |row| row.get::<_, String>(0))?, "invalid/id");
        let revision = conn.query_row("SELECT condition_revision FROM session_workflow_state WHERE id = 1", [], |row| row.get::<_, i64>(0))?; drop(conn);
        assert!(replace_lottery_results_atomic(event.to_string(), timestamp.clone(), vec![LotteryResultInput { x_id: "@same".to_string(), is_guaranteed: false }], revision).is_err());
        let (_, conn) = open_session_db(event, &timestamp)?;
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM lottery_results", [], |row| row.get::<_, i64>(0))?, 0);
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM applicants", [], |row| row.get::<_, i64>(0))?, 3); drop(conn);
        discard_session(event.to_string(), timestamp)?; Ok(())
    })
}

#[test]
fn command_saved_lottery_reopens_an_immutable_snapshot() -> CommandTestResult {
    isolated_command_test("command_saved_lottery_reopens_an_immutable_snapshot", |_, _| {
        let event = "lottery"; let timestamp = command_lottery_session(event)?;
        let saved_id = save_lottery_result_atomic(event.to_string(), timestamp.clone(), "  抽選結果  ".to_string())?;
        let summary = list_event_saved_lottery_results(event.to_string())?;
        assert_eq!(summary.len(), 1); assert_eq!(summary[0].saved_result_id, saved_id); assert_eq!(summary[0].label, "抽選結果"); assert_eq!(summary[0].winner_count, 2);
        assert!(save_lottery_result_atomic(event.to_string(), timestamp.clone(), "再保存".to_string()).is_err());
        assert!(persist_applicants_atomic(event.to_string(), timestamp.clone(), vec![applicant_input("@changed")]).is_err());
        discard_session(event.to_string(), timestamp)?;
        let restored = create_session_from_saved_lottery_atomic(event.to_string(), saved_id)?;
        let (_, conn) = open_session_db(event, &restored)?;
        assert_eq!(conn.query_row("SELECT is_lottery_read_only FROM session_workflow_state", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM lottery_results", [], |row| row.get::<_, i64>(0))?, 2);
        let workflow = read_session_workflow_input(&conn)?; drop(conn);
        assert!(replace_applicant_guarantees_atomic(event.to_string(), restored.clone(), vec![]).is_err());
        assert!(replace_lottery_results_atomic(event.to_string(), restored.clone(), vec![], 0).is_err());
        assert!(save_lottery_result_atomic(event.to_string(), restored.clone(), "複製".to_string()).is_err());
        persist_session_workflow_state_atomic(event.to_string(), restored.clone(), workflow)?;
        discard_session(event.to_string(), restored)?;
        let (_, conn) = open_event_shared_db(event)?; conn.execute("UPDATE saved_results SET snapshot_json = '{}' WHERE id = ?1", [saved_id])?; drop(conn);
        assert!(list_event_saved_lottery_results(event.to_string()).is_err());
        assert!(create_session_from_saved_lottery_atomic(event.to_string(), saved_id).is_err());
        assert!(list_session_names_at(&event_dir(event))?.is_empty());
        Ok(())
    })
}

#[test]
fn command_saved_matching_validates_history_and_saved_session_writes() -> CommandTestResult {
    isolated_command_test("command_saved_matching_validates_history_and_saved_session_writes", |_, _| {
        let event = "matching"; let timestamp = command_lottery_session(event)?;
        let cast_id = insert_cast_atomic(event.to_string(), cast_input("Cast A"))?;
        let snapshot = matching_result_snapshot(cast_id, "Cast A");
        assert!(save_matching_result_atomic(event.to_string(), timestamp.clone(), "不正".to_string(), "M001".to_string(), 1, snapshot.clone()).is_err());
        assert!(list_event_saved_matching_results(event.to_string())?.is_empty());
        let saved_id = save_matching_result_atomic(event.to_string(), timestamp.clone(), "  固定結果  ".to_string(), "M001".to_string(), 2, snapshot.clone())?;
        let detail = get_event_saved_matching_result(event.to_string(), saved_id)?;
        assert_eq!(detail.label, "固定結果"); assert_eq!(detail.winner_count, 2); assert_eq!(detail.snapshot, snapshot);
        assert_eq!(list_event_saved_matching_results(event.to_string())?[0].saved_result_id, saved_id);
        assert!(get_event_saved_matching_result(event.to_string(), 0).is_err());
        assert!(get_event_saved_matching_result(event.to_string(), saved_id + 1).is_err());
        assert!(delete_applicant_atomic(event.to_string(), timestamp.clone(), 1).is_err());
        assert!(save_matching_result_atomic(event.to_string(), timestamp.clone(), "再保存".to_string(), "M001".to_string(), 2, snapshot.clone()).is_err());
        discard_session(event.to_string(), timestamp)?;
        assert_eq!(get_event_saved_matching_result(event.to_string(), saved_id)?.snapshot, snapshot);
        let (_, conn) = open_event_shared_db(event)?; conn.execute("UPDATE saved_results SET snapshot_json = '{}' WHERE id = ?1", [saved_id])?; drop(conn);
        assert!(list_event_saved_matching_results(event.to_string()).is_err()); assert!(get_event_saved_matching_result(event.to_string(), saved_id).is_err());
        Ok(())
    })
}

#[test]
fn command_data_backup_settings_token_follows_data_and_rejects_invalid_state() -> CommandTestResult {
    isolated_command_test("command_data_backup_settings_token_follows_data_and_rejects_invalid_state", |directory, _| {
        use std::os::windows::fs::OpenOptionsExt;
        let settings = DataBackupDeviceSettings { stargazer_theme_id: Some("dark".to_string()), stargazer_theme_customization: None, stargazer_import_column_mappings: None, stargazer_applicant_display_columns: None, stargazer_last_location: None };
        let zip = directory.0.join("token-state.zip").to_string_lossy().into_owned();
        assert_eq!(get_data_restore_token()?, None);
        create_event("Restored".to_string())?; create_data_backup_archive(zip.clone(), settings.clone())?;
        delete_event("Restored".to_string())?; create_event("Old".to_string())?;
        let marker = resolve_data_root().join(DATA_RESTORE_TOKEN_FILE); std::fs::write(&marker, "1-2-3")?;
        let prepared = prepare_data_backup_restore(zip.clone())?;
        assert_eq!(serde_json::to_value(&prepared.settings)?, serde_json::to_value(&settings)?);
        assert_eq!(get_data_restore_token()?.as_deref(), Some("1-2-3"));
        cancel_prepared_data_backup_restore(prepared.restore_token)?;
        assert_eq!(get_data_restore_token()?.as_deref(), Some("1-2-3"));
        let prepared = prepare_data_backup_restore(zip.clone())?;
        let old_data = OpenOptions::new().read(true).share_mode(3).custom_flags(0x0200_0000).open(resolve_data_root())?;
        let error = commit_prepared_data_backup_restore(prepared.restore_token).err().ok_or("旧Dataの退避拒否が成功扱いになりました")?;
        assert!(error.contains("現在のDataを安全な位置へ退避できませんでした"));
        assert_eq!(get_data_restore_token()?.as_deref(), Some("1-2-3")); assert_eq!(list_events()?, ["Old"]);
        drop(old_data);
        let retry = prepare_data_backup_restore(zip)?; let token = retry.restore_token.clone();
        commit_prepared_data_backup_restore(retry.restore_token)?;
        assert_eq!(get_data_restore_token()?, Some(token.clone())); assert_eq!(list_events()?, ["Restored"]);
        let committed_data = std::fs::read(event_shared_db_path("Restored"))?;
        for invalid in ["", "1-2", "1-2-3\n", "broken"] {
            std::fs::write(&marker, invalid)?;
            assert_eq!(get_data_restore_token().err().as_deref(), Some("復元した端末設定の確定状態が不正です。Dataと設定は変更していません"));
            assert_eq!(std::fs::read_to_string(&marker)?, invalid); assert_eq!(std::fs::read(event_shared_db_path("Restored"))?, committed_data);
        }
        std::fs::write(&marker, token)?;
        Ok(())
    })
}

#[test]
fn command_backup_restore_registry_and_startup_use_only_owned_data() -> CommandTestResult {
    isolated_command_test("command_backup_restore_registry_and_startup_use_only_owned_data", |directory, registry| {
        let settings = DataBackupDeviceSettings { stargazer_theme_id: Some("dark".to_string()), stargazer_theme_customization: None, stargazer_import_column_mappings: None, stargazer_applicant_display_columns: None, stargazer_last_location: Some("{\"eventName\":\"original\"}".to_string()) };
        let path = directory.0.join("snapshot.zip").to_string_lossy().into_owned();
        create_event("original".to_string())?;
        set_event_meta_atomic("original".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("保存内容".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        assert!(create_data_backup_archive("relative.zip".to_string(), settings.clone()).is_err());
        assert!(create_data_backup_archive(directory.0.join("Data/inside.zip").to_string_lossy().into_owned(), settings.clone()).is_err());
        create_data_backup_archive(path.clone(), settings.clone())?;
        create_event("later".to_string())?;
        let prepared = prepare_data_backup_restore(path.clone())?;
        let staging = lock_pending_data_restore()?.as_ref().expect("復元待機状態がありません").staging_data_root.clone();
        assert!(staging.is_dir()); assert!(prepare_data_backup_restore(path.clone()).is_err());
        assert!(cancel_prepared_data_backup_restore("wrong".to_string()).is_err());
        assert!(commit_prepared_data_backup_restore("wrong".to_string()).is_err());
        assert_eq!(list_events()?, ["later", "original"]);
        cancel_prepared_data_backup_restore(prepared.restore_token)?; assert!(!staging.exists());
        cancel_prepared_data_backup_restore("already-cancelled".to_string())?;
        let prepared = prepare_data_backup_restore(path.clone())?;
        let restored = commit_prepared_data_backup_restore(prepared.restore_token)?;
        assert_eq!(restored.settings.stargazer_last_location, settings.stargazer_last_location); assert!(restored.cleanup_warning.is_none());
        assert_eq!(list_events()?, ["original"]); assert_eq!(get_event_meta_read_only("original".to_string())?.notes.as_deref(), Some("保存内容"));
        assert!(commit_prepared_data_backup_restore("completed".to_string()).is_err());
        let timestamp = create_import_session_atomic("original".to_string(), vec![applicant_input("@work")])?;
        assert!(create_data_backup_archive(path.clone(), settings.clone()).is_err()); assert!(prepare_data_backup_restore(path.clone()).is_err());
        discard_session("original".to_string(), timestamp)?;
        std::fs::write(directory.0.join("broken.zip"), b"not a zip")?;
        assert!(prepare_data_backup_restore(directory.0.join("broken.zip").to_string_lossy().into_owned()).is_err());
        assert!(lock_pending_data_restore()?.is_none()); assert_eq!(list_events()?, ["original"]);
        assert!(!check_stellarecord_available());
        let (key, _) = registry.isolated.create_subkey("Software\\CosmoArtsStore\\StellaRecord")?;
        key.set_value("DbPath", &directory.0.join("missing.db").to_string_lossy().as_ref())?; assert!(!check_stellarecord_available());
        std::fs::write(directory.0.join("existing.db"), b"owned")?;
        key.set_value("DbPath", &directory.0.join("existing.db").to_string_lossy().as_ref())?; assert!(check_stellarecord_available());
        assert!(open_external_url("  ".to_string()).is_err()); assert!(get_startup_session_cleanup_error().is_none());
        STARTUP_SESSION_CLEANUP_ERROR.set(Some("隔離した起動失敗".to_string())).expect("起動errorは未設定のはずです");
        assert!(get_startup_session_cleanup_error().expect("errorがありません").contains("隔離した起動失敗"));
        Ok(())
    })
}

/// 端末設定の保存文字列とmanifest keyを、productionの定数やserializerから独立した期待値として保持する。
fn backup_settings_manifest_fixture() -> serde_json::Value {
    serde_json::json!({
        "format": "com.cosmoartsstore.stargazer-data-backup", "format_version": 2, "created_at": "2026-10-09T06:00:00+09:00", "application_version": "0.1.0", "events": ["SettingsOwned"],
        "settings": { "stargazer_theme_id": "skyblue",
            "stargazer_theme_customization": "{ \"dark\": {\"accent\":\" #aBc \" ,\"colors\":[\"#ABC\",\"123456\",\"#aBcDeF\"],\"direction\":360,\"intensity\":100}, \"skyblue\":{\"hue\":0} }",
            "stargazer_import_column_mappings": "{\"version\":1,\"entries\":[{\"headers\":[\"氏名\",\"x_id\",\"希望1\",\"希望2\",\"追加情報\"],\"mapping\":{\"name\":0,\"x_id\":1,\"vrc_url\":-1,\"cast1\":2,\"cast2\":3,\"cast3\":-1,\"castInputType\":\"multiple\"}}]}",
            "stargazer_applicant_display_columns": "{\"version\":1,\"entries\":[{\"schema\":[\"追加情報 日本語\",\"引用\\\"符\\n次行\"],\"selectedColumnIds\":[\"raw_extra:1\",\"vrc_url\",\"raw_extra:0\"]}]}",
            "stargazer:lastLocation": "{\"eventName\":\"SettingsOwned\"}" }
    })
}

fn backup_settings_nested_fixture(key: &str) -> serde_json::Value {
    serde_json::from_str(backup_settings_manifest_fixture()["settings"][key].as_str().expect("端末設定の期待文字列がありません")).expect("端末設定のfixture JSONが不正です")
}

fn backup_settings_manifest_with(key: &str, nested: &serde_json::Value) -> serde_json::Value {
    let mut manifest = backup_settings_manifest_fixture(); manifest["settings"][key] = serde_json::Value::String(nested.to_string()); manifest
}

fn backup_settings_manifest_result(value: &serde_json::Value) -> Result<(), String> {
    validate_manifest_bytes(&serde_json::to_vec(value).expect("manifest fixtureをencodeできません")).map(|_| ())
}

#[test]
fn backup_settings_manifest_preserves_current_strings_and_null_fields() {
    let expected = backup_settings_manifest_fixture();
    let actual = validate_manifest_bytes(&serde_json::to_vec(&expected).expect("manifestをencodeできません")).expect("現行端末設定を拒否しました");
    assert_eq!(serde_json::to_value(actual.settings).expect("返却設定をencodeできません"), expected["settings"]);
    let mut empty = expected.clone(); for value in empty["settings"].as_object_mut().expect("設定objectがありません").values_mut() { *value = serde_json::Value::Null; }
    assert_eq!(backup_settings_manifest_result(&empty), Ok(()));
    let empty_actual = validate_manifest_bytes(&serde_json::to_vec(&empty).expect("manifestをencodeできません")).expect("null設定を拒否しました");
    assert_eq!(serde_json::to_value(empty_actual.settings).expect("返却設定をencodeできません"), empty["settings"]);
    for key in expected["settings"].as_object().expect("設定objectがありません").keys() {
        let mut missing = expected.clone(); missing["settings"].as_object_mut().expect("設定objectがありません").remove(key);
        assert_eq!(backup_settings_manifest_result(&missing), Err("Stargazerの現行バックアップ形式ではありません".into()), "必須key: {key}");
        let mut wrong_type = expected.clone(); wrong_type["settings"][key] = false.into();
        assert_eq!(backup_settings_manifest_result(&wrong_type), Err("Stargazerの現行バックアップ形式ではありません".into()), "型: {key}");
    }
    let mut extra = expected.clone(); extra["settings"]["unknown"] = serde_json::Value::Null;
    assert_eq!(backup_settings_manifest_result(&extra), Err("Stargazerの現行バックアップ形式ではありません".into()));
}

#[test]
fn backup_settings_manifest_theme_boundaries_and_invalid_colors() {
    let key = "stargazer_theme_customization"; let base = backup_settings_nested_fixture(key);
    for (direction, intensity, hue, colors) in [(0, 0, 0, vec!["abc"]), (360, 100, 360, vec!["#123", "aBc", "#123456", "ABCDEF", " #aBcDeF "])] {
        let mut value = base.clone(); value["dark"]["direction"] = direction.into(); value["dark"]["intensity"] = intensity.into(); value["skyblue"]["hue"] = hue.into(); value["dark"]["colors"] = serde_json::json!(colors);
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Ok(()));
    }
    let invalid = serde_json::json!([
        ["/dark/accent", ""], ["/dark/accent", "#12"], ["/dark/accent", "#abcd"], ["/dark/accent", "#12345g"], ["/dark/accent", "＃abc"], ["/dark/accent", 123],
        ["/dark/colors", []], ["/dark/colors", ["#abc", "#abc", "#abc", "#abc", "#abc", "#abc"]], ["/dark/colors", ["#abc", null]], ["/dark/colors", ["#abc", "invalid"]], ["/dark/colors", {}],
        ["/dark/direction", -1], ["/dark/direction", 361], ["/dark/direction", 1.5], ["/dark/direction", "0"], ["/dark/intensity", -1], ["/dark/intensity", 101], ["/dark/intensity", null],
        ["/skyblue/hue", -1], ["/skyblue/hue", 361], ["/skyblue/hue", false]
    ]);
    for row in invalid.as_array().expect("不正値tableがありません") {
        let pointer = row[0].as_str().expect("変更対象がありません"); let mut value = base.clone(); *value.pointer_mut(pointer).expect("変更対象のkeyがありません") = row[1].clone();
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Err("バックアップ内のテーマカラー設定が現行形式ではありません".into()), "境界: {pointer}={}", row[1]);
    }
    for pointer in ["/dark", "/skyblue"] {
        let mut value = base.clone(); value.pointer_mut(pointer).expect("変更対象がありません")["extra"] = true.into();
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Err("バックアップ内のテーマカラー設定が現行形式ではありません".into()));
    }
    let mut malformed = backup_settings_manifest_fixture(); malformed["settings"][key] = "{".into();
    assert_eq!(backup_settings_manifest_result(&malformed), Err("バックアップ内の端末設定 'stargazer_theme_customization' が不正です".into()));
}

#[test]
fn backup_settings_manifest_import_mapping_boundaries_and_invalid_shapes() {
    let key = "stargazer_import_column_mappings"; let base = backup_settings_nested_fixture(key);
    assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &serde_json::json!({"version":1,"entries":[]}))), Ok(()));
    for mode in ["single", "multiple"] {
        let mut value = base.clone(); value["entries"][0]["mapping"]["castInputType"] = mode.into(); value["entries"][0]["mapping"]["cast3"] = 4.into();
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Ok(()));
    }
    let invalid = serde_json::json!([
        ["/version", 0], ["/version", "1"], ["/entries", {}], ["/entries/0/headers", {}], ["/entries/0/headers", ["氏名", 1]],
        ["/entries/0/mapping", {}], ["/entries/0/mapping/castInputType", "unknown"], ["/entries/0/mapping/castInputType", null],
        ["/entries/0/mapping/name", -2], ["/entries/0/mapping/name", 5], ["/entries/0/mapping/x_id", 1.5], ["/entries/0/mapping/vrc_url", "-1"], ["/entries/0/mapping/cast1", null]
    ]);
    for row in invalid.as_array().expect("不正値tableがありません") {
        let pointer = row[0].as_str().expect("変更対象がありません"); let mut value = base.clone(); *value.pointer_mut(pointer).expect("変更対象のkeyがありません") = row[1].clone();
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Err("バックアップ内の取込列設定が現行形式ではありません".into()), "境界: {pointer}={}", row[1]);
    }
    for pointer in ["", "/entries/0", "/entries/0/mapping"] {
        let mut value = base.clone(); value.pointer_mut(pointer).expect("変更対象がありません")["extra"] = true.into();
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Err("バックアップ内の取込列設定が現行形式ではありません".into()));
    }
    let mut malformed = backup_settings_manifest_fixture(); malformed["settings"][key] = "{".into();
    assert_eq!(backup_settings_manifest_result(&malformed), Err("バックアップ内の端末設定 'stargazer_import_column_mappings' が不正です".into()));
}

#[test]
fn backup_settings_manifest_display_columns_preserves_order_and_rejects_duplicates() {
    let key = "stargazer_applicant_display_columns"; let base = backup_settings_nested_fixture(key);
    assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &serde_json::json!({"version":1,"entries":[]}))), Ok(()));
    for columns in [serde_json::json!([]), serde_json::json!(["vrc_url"]), serde_json::json!(["raw_extra:1", "raw_extra:0"])] {
        let mut value = base.clone(); value["entries"][0]["selectedColumnIds"] = columns;
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Ok(()));
    }
    let invalid = serde_json::json!([
        ["/version", 2], ["/entries", null], ["/entries/0/schema", {}], ["/entries/0/schema", ["追加情報", false]], ["/entries/0/selectedColumnIds", "vrc_url"],
        ["/entries/0/selectedColumnIds", [1]], ["/entries/0/selectedColumnIds", ["name"]], ["/entries/0/selectedColumnIds", ["raw_extra:-1"]],
        ["/entries/0/selectedColumnIds", ["raw_extra:x"]], ["/entries/0/selectedColumnIds", ["raw_extra:01"]], ["/entries/0/selectedColumnIds", ["raw_extra:2"]]
    ]);
    for row in invalid.as_array().expect("不正値tableがありません") {
        let pointer = row[0].as_str().expect("変更対象がありません"); let mut value = base.clone(); *value.pointer_mut(pointer).expect("変更対象のkeyがありません") = row[1].clone();
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &value)), Err("バックアップ内の応募データ表示項目設定が現行形式ではありません".into()), "境界: {pointer}={}", row[1]);
    }
    let mut duplicate_schema = base.clone(); duplicate_schema["entries"].as_array_mut().expect("entriesがありません").push(base["entries"][0].clone());
    assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &duplicate_schema)), Err("バックアップ内の応募データ表示項目設定が重複しています".into()));
    let mut duplicate_column = base.clone(); duplicate_column["entries"][0]["selectedColumnIds"] = serde_json::json!(["vrc_url", "vrc_url"]);
    assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &duplicate_column)), Err("バックアップ内の応募データ表示項目設定が重複しています".into()));
    let mut extra = base.clone(); extra["entries"][0]["extra"] = true.into();
    assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with(key, &extra)), Err("バックアップ内の応募データ表示項目設定が現行形式ではありません".into()));
    let mut malformed = backup_settings_manifest_fixture(); malformed["settings"][key] = "{".into();
    assert_eq!(backup_settings_manifest_result(&malformed), Err("バックアップ内の端末設定 'stargazer_applicant_display_columns' が不正です".into()));
}

#[test]
fn backup_settings_manifest_theme_and_last_event_keep_distinct_error_messages() {
    for theme in ["dark", "skyblue"] {
        let mut value = backup_settings_manifest_fixture(); value["settings"]["stargazer_theme_id"] = theme.into(); assert_eq!(backup_settings_manifest_result(&value), Ok(()));
    }
    let mut value = backup_settings_manifest_fixture(); value["settings"]["stargazer_theme_id"] = "light".into();
    assert_eq!(backup_settings_manifest_result(&value), Err("バックアップ内のテーマ設定が現行形式ではありません".into()));
    for location in [serde_json::json!({}), serde_json::json!({"eventName":0}), serde_json::json!({"eventName":"../outside"}), serde_json::json!({"eventName":"SettingsOwned","extra":true})] {
        assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with("stargazer:lastLocation", &location)), Err("バックアップ内の最終使用イベント設定が現行形式ではありません".into()));
    }
    assert_eq!(backup_settings_manifest_result(&backup_settings_manifest_with("stargazer:lastLocation", &serde_json::json!({"eventName":"missing"}))), Err("バックアップ内の最終使用イベントがイベントデータに存在しません".into()));
    value["settings"]["stargazer_theme_id"] = "dark".into(); value["settings"]["stargazer:lastLocation"] = "{".into();
    assert_eq!(backup_settings_manifest_result(&value), Err("バックアップ内の端末設定 'stargazer:lastLocation' が不正です".into()));
}

#[test]
fn command_backup_settings_round_trip_preserves_json_and_invalid_requests_leave_state() -> CommandTestResult {
    isolated_command_test("command_backup_settings_round_trip_preserves_json_and_invalid_requests_leave_state", |directory, registry| {
        let expected = backup_settings_manifest_fixture(); let event = "SettingsOwned"; let path = directory.0.join("snapshot_日本語 ★.zip"); let path_text = path.to_string_lossy().into_owned();
        let settings: DataBackupDeviceSettings = serde_json::from_value(expected["settings"].clone())?;
        create_event(event.into())?; set_event_meta_atomic(event.into(), EventMetaPatchInput { update_notes: true, notes: Some("保存メモ\n日本語と\"引用符\"".into()), update_photo_data_url: false, photo_data_url: None })?;
        std::fs::write(&path, b"previous owned backup")?; let before = std::fs::read(event_shared_db_path(event))?;
        for (key, raw, error) in [
            ("stargazer_theme_id", "invalid", "バックアップ内のテーマ設定が現行形式ではありません"),
            ("stargazer_theme_customization", "{}", "バックアップ内のテーマカラー設定が現行形式ではありません"),
            ("stargazer_import_column_mappings", "{}", "バックアップ内の取込列設定が現行形式ではありません"),
            ("stargazer_applicant_display_columns", "{}", "バックアップ内の応募データ表示項目設定が現行形式ではありません"),
            ("stargazer:lastLocation", "{\"eventName\":\"missing\"}", "バックアップ内の最終使用イベントがイベントデータに存在しません"),
        ] {
            let mut invalid = expected["settings"].clone(); invalid[key] = raw.into();
            assert_eq!(create_data_backup_archive(path_text.clone(), serde_json::from_value(invalid)?), Err(error.into()));
            assert_eq!(std::fs::read(&path)?, b"previous owned backup"); assert_eq!(std::fs::read(event_shared_db_path(event))?, before); assert!(lock_pending_data_restore()?.is_none());
        }
        create_data_backup_archive(path_text.clone(), settings)?; let saved = std::fs::read(&path)?;
        let mut archive = zip::ZipArchive::new(File::open(&path)?)?; assert_eq!(archive.len(), 2);
        let mut manifest_bytes = Vec::new(); archive.by_name("stargazer-backup.json")?.read_to_end(&mut manifest_bytes)?;
        let actual: serde_json::Value = serde_json::from_slice(&manifest_bytes)?;
        assert_eq!(actual["format"], "com.cosmoartsstore.stargazer-data-backup"); assert_eq!(actual["format_version"], 2); assert_eq!(actual["events"], expected["events"]); assert_eq!(actual["settings"], expected["settings"]);
        let entry_name = format!("Data/{event}/shared/db/stargazer.db"); let mut database = Vec::new(); archive.by_name(&entry_name)?.read_to_end(&mut database)?; drop(archive);
        assert!(database.starts_with(b"SQLite format 3\0"));
        // 現行形式のSQLiteを保持したZIPへ不正設定だけを加え、復元拒否時のData保持と待機状態を確認する。
        for (index, key, raw, error) in [
            (0, "stargazer_theme_customization", "{}", "バックアップ内のテーマカラー設定が現行形式ではありません"),
            (1, "stargazer_import_column_mappings", "{}", "バックアップ内の取込列設定が現行形式ではありません"),
            (2, "stargazer_applicant_display_columns", "{}", "バックアップ内の応募データ表示項目設定が現行形式ではありません"),
            (3, "stargazer_theme_id", "invalid", "バックアップ内のテーマ設定が現行形式ではありません"),
            (4, "stargazer:lastLocation", "{\"eventName\":\"missing\"}", "バックアップ内の最終使用イベントがイベントデータに存在しません"),
        ] {
            let invalid_path = directory.0.join(format!("invalid-{index}.zip")); let mut writer = zip::ZipWriter::new(File::create(&invalid_path)?); let options = zip::write::SimpleFileOptions::default();
            let mut invalid = actual.clone(); invalid["settings"][key] = raw.into(); writer.start_file("stargazer-backup.json", options)?; writer.write_all(&serde_json::to_vec(&invalid)?)?;
            writer.start_file(&entry_name, options)?; writer.write_all(&database)?; writer.finish()?.sync_all()?;
            let current = std::fs::read(event_shared_db_path(event))?;
            let mut before = std::fs::read_dir(&directory.0)?.map(|entry| entry.map(|value| value.file_name())).collect::<std::io::Result<Vec<_>>>()?; before.sort();
            assert_eq!(prepare_data_backup_restore(invalid_path.to_string_lossy().into_owned()).err().expect("不正な設定の復元を受け入れました"), error);
            assert_eq!(std::fs::read(event_shared_db_path(event))?, current); assert!(lock_pending_data_restore()?.is_none()); assert_eq!(std::fs::read(&path)?, saved);
            let mut after = std::fs::read_dir(&directory.0)?.map(|entry| entry.map(|value| value.file_name())).collect::<std::io::Result<Vec<_>>>()?; after.sort(); assert_eq!(after, before, "復元拒否後に専用一時Dataが残っています");
        }
        create_event("later".into())?;
        let prepared = prepare_data_backup_restore(path_text)?; let restored = commit_prepared_data_backup_restore(prepared.restore_token)?;
        let restored_settings = serde_json::to_value(restored.settings)?; assert_eq!(restored_settings, expected["settings"]); assert!(restored.cleanup_warning.is_none()); assert_eq!(list_events()?, [event]);
        assert_eq!(get_event_meta_read_only(event.into())?.notes.as_deref(), Some("保存メモ\n日本語と\"引用符\"")); assert_eq!(std::fs::read(&path)?, saved); assert!(lock_pending_data_restore()?.is_none());
        native_browser_archive("stargazer-backup-settings-command-evidence.json", &serde_json::json!({ "owned_root": directory.0, "owned_registry": registry.path,
            "input_settings": expected["settings"], "manifest_settings": actual["settings"], "restored_settings": restored_settings,
            "zip_entries": ["stargazer-backup.json", &entry_name], "zip_bytes": &saved,
            "invalid_export_cases": 5, "invalid_restore_cases": 5, "database_bytes_preserved_after_rejection": true, "original_zip_preserved": true,
            "invalid_restore_staging_removed": true, "pending_restore_empty": true, "actual_commands": true, "actual_browser_ipc": false, "verification_complete": false }))?;
        Ok(())
    })
}

#[test]
fn command_backup_cancel_sharing_failure_preserves_data_and_retries() -> CommandTestResult {
    use std::os::windows::fs::OpenOptionsExt;
    isolated_command_test("command_backup_cancel_sharing_failure_preserves_data_and_retries", |directory, registry| {
        let event = "CancelLock"; let other = "CancelOther";
        let notes = "共有違反でも保持するメモ\n引用符\"保存\"";
        let settings = DataBackupDeviceSettings { stargazer_theme_id: Some("dark".into()), stargazer_theme_customization: None, stargazer_import_column_mappings: None, stargazer_applicant_display_columns: None, stargazer_last_location: Some("{\"eventName\":\"CancelLock\"}".into()) };
        for name in [event, other] { create_event(name.into())?; }
        set_event_meta_atomic(event.into(), EventMetaPatchInput { update_notes: true, notes: Some(notes.into()), update_photo_data_url: false, photo_data_url: None })?;
        set_event_meta_atomic(other.into(), EventMetaPatchInput { update_notes: true, notes: Some("別イベントの旧Data".into()), update_photo_data_url: false, photo_data_url: None })?;
        let cast_id = insert_cast_atomic(event.into(), cast_input("削除失敗後も保持するキャスト"))?;
        let path = directory.0.join("cancel_日本語 ★.zip"); let path_text = path.to_string_lossy().into_owned();
        create_data_backup_archive(path_text.clone(), settings.clone())?;
        let baseline = native_backup_cancel_snapshot(&directory.0)?;
        assert!(baseline["pending_token"].is_null()); assert_eq!(baseline["staging"], serde_json::json!({}));
        let prepared = prepare_data_backup_restore(path_text.clone())?;
        let staging = lock_pending_data_restore()?.as_ref().ok_or("準備済み復元の一時Dataがありません")?.staging_data_root.clone();
        let locked_path = staging.join(event).join("shared/db/stargazer.db");
        assert!(staging.canonicalize()?.starts_with(directory.0.canonicalize()?)); assert_eq!(staging.file_name().and_then(|name| name.to_str()), Some(format!(".Data.restoring-{}", prepared.restore_token).as_str()));
        let before_lock = native_backup_cancel_snapshot(&directory.0)?;
        assert_eq!(before_lock["data"], baseline["data"]); assert_eq!(before_lock["zip_bytes"], baseline["zip_bytes"]);
        // 読取りを許可した実Windows handleで削除だけを拒否し、記録用のreaderはDBを読み続ける。
        let lock = OpenOptions::new().read(true).share_mode(1).open(&locked_path)?;
        let conflict = OpenOptions::new().write(true).open(&locked_path).err().ok_or("共有違反の専用lockが成立しませんでした")?;
        assert_eq!(conflict.raw_os_error(), Some(32));
        let error = cancel_prepared_data_backup_restore(prepared.restore_token.clone()).err().ok_or("lock中の一時Data削除が成功しました")?;
        assert_eq!(error, format!("復元用の一時Dataを削除できませんでした: {}", std::io::Error::from_raw_os_error(32)));
        let failed = native_backup_cancel_snapshot(&directory.0)?;
        assert_eq!(failed["data"], baseline["data"]); assert_eq!(failed["zip_bytes"], baseline["zip_bytes"]);
        assert!(failed["pending_token"].is_null()); assert!(locked_path.is_file());
        assert_eq!(std::fs::read(&locked_path)?, std::fs::read(event_shared_db_path(event))?);
        assert_eq!(commit_prepared_data_backup_restore(prepared.restore_token.clone()).err().ok_or("削除失敗後の旧tokenでcommitできました")?, "検証済みの復元用Dataがありません");
        assert_eq!(native_backup_cancel_snapshot(&directory.0)?, failed);
        drop(lock);
        cancel_prepared_data_backup_restore(prepared.restore_token.clone())?;
        let same_token_retry = native_backup_cancel_snapshot(&directory.0)?;
        assert_eq!(same_token_retry["data"], baseline["data"]); assert_eq!(same_token_retry["zip_bytes"], baseline["zip_bytes"]);
        // 同じtokenによる後始末の成否は観測として残し、残存を解消済みの契約へ置き換えない。
        let same_token_cleanup_complete = !staging.exists();
        let retry = prepare_data_backup_restore(path_text.clone())?; assert_ne!(retry.restore_token, prepared.restore_token);
        let retry_state = native_backup_cancel_snapshot(&directory.0)?;
        assert_eq!(retry_state["data"], baseline["data"]); assert_eq!(retry_state["zip_bytes"], baseline["zip_bytes"]);
        let committed = commit_prepared_data_backup_restore(retry.restore_token.clone())?;
        assert_eq!(serde_json::to_value(committed.settings)?, serde_json::to_value(&settings)?); assert!(committed.cleanup_warning.is_none());
        assert_eq!(list_events()?, [event, other]); assert!(lock_pending_data_restore()?.is_none());
        let after_commit = native_backup_cancel_snapshot(&directory.0)?;
        assert_eq!(after_commit["zip_bytes"], baseline["zip_bytes"]);
        assert_eq!(after_commit["data"]["directories"], baseline["data"]["directories"]);
        for name in [event, other] {
            let entry = format!("{name}/shared/db/stargazer.db");
            assert_eq!(after_commit["data"]["files"][&entry], baseline["data"]["files"][&entry]);
        }
        assert_eq!(get_device_settings()?, settings);
        let settings_bytes = std::fs::read(resolve_data_root().join(DEVICE_SETTINGS_DB_FILE))?;
        for (name, bytes) in after_commit["data"]["files"].as_object().ok_or("復元後のData記録が不正です")? {
            if name.ends_with("-wal") { assert_eq!(bytes, &serde_json::json!([])); }
            else if name == DATA_RESTORE_TOKEN_FILE { assert_eq!(bytes, &serde_json::json!(retry.restore_token.as_bytes())); }
            else if name == DEVICE_SETTINGS_DB_FILE { assert_eq!(bytes, &serde_json::json!(settings_bytes)); }
            else { assert!(baseline["data"]["files"].get(name).is_some()); }
        }
        let new_staging_name = format!(".Data.restoring-{}", retry.restore_token);
        assert!(after_commit["staging"].get(&new_staging_name).is_none());
        for name in [event, other] {
            let connection = Connection::open_with_flags(event_shared_db_path(name), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            assert_eq!(connection.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
            assert_eq!(connection.query_row("SELECT value FROM meta WHERE key='notes'", [], |row| row.get::<_, String>(0))?, if name == event { notes } else { "別イベントの旧Data" });
            if name == event { assert_eq!(connection.query_row("SELECT name FROM casts WHERE id=?1", [cast_id], |row| row.get::<_, String>(0))?, "削除失敗後も保持するキャスト"); }
        }
        native_browser_archive("stargazer-cancel-sharing-failure-evidence.json", &serde_json::json!({
            "case": "tests::command_backup_cancel_sharing_failure_preserves_data_and_retries", "owned_root": directory.0, "owned_registry": registry.path,
            "windows_sharing_error": conflict.raw_os_error(), "cancel_error": error, "failed_restore_token": prepared.restore_token, "retry_restore_token": retry.restore_token,
            "locked_path": locked_path, "failed_staging_root": staging, "baseline": baseline, "prepared": before_lock, "failed": failed,
            "same_token_retry": same_token_retry, "retry_prepared": retry_state, "after_commit": after_commit,
            "same_token_cleanup_complete": same_token_cleanup_complete, "original_data_preserved": true, "original_zip_preserved": true,
            "retry_commit_verified": true, "native_sql_verified": true, "actual_filesystem_lock": true, "actual_commands": true,
            "actual_browser_ipc": false, "actual_frontend_main": false, "physical_input_verified": false, "verification_complete": false
        }))?;
        Ok(())
    })
}

#[test]
fn command_backup_restore_stage_placement_failure_rolls_back_and_retries() -> CommandTestResult {
    use std::io::Read;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::IntoRawHandle;

    // 復元のdirectory移動を全byteで検証する。SHMを含む全fileを記録し、除外や正規化はしない。
    fn tree(root: &Path) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
        fn collect(root: &Path, path: &Path, files: &mut std::collections::BTreeMap<String, Vec<u8>>, directories: &mut Vec<String>) -> std::io::Result<()> {
            let metadata = std::fs::symlink_metadata(path)?;
            assert_eq!(metadata.file_attributes() & 0x400, 0, "所有fixtureにreparse pointがあります");
            let name = path.strip_prefix(root).map_err(std::io::Error::other)?.to_str().ok_or_else(|| std::io::Error::other("fixture pathがUTF-8ではありません"))?.replace('\\', "/");
            if metadata.is_dir() {
                directories.push(name);
                for entry in std::fs::read_dir(path)? { collect(root, &entry?.path(), files, directories)?; }
            } else {
                assert!(metadata.is_file(), "所有fixtureが通常のfileではありません");
                files.insert(name, std::fs::read(path)?);
            }
            Ok(())
        }
        if !root.try_exists()? { return Ok(serde_json::json!({ "exists": false, "files": {}, "directories": [] })); }
        let mut files = std::collections::BTreeMap::new(); let mut directories = Vec::new();
        collect(root, root, &mut files, &mut directories)?; directories.sort();
        Ok(serde_json::json!({ "exists": true, "files": files, "directories": directories }))
    }

    fn snapshot(root: &Path, zip: &Path, registry: &CommandTestRegistry) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
        let boundary = root.canonicalize()?; assert_eq!(boundary, resolve_app_root().canonicalize()?);
        assert_eq!(zip.parent().ok_or("ZIPの親がありません")?.canonicalize()?, boundary);
        let mut staging = std::collections::BTreeMap::new(); let mut previous = std::collections::BTreeMap::new();
        for entry in std::fs::read_dir(&boundary)? {
            let entry = entry?; let name = entry.file_name().into_string().map_err(|_| "fixture名がUTF-8ではありません")?;
            if name.starts_with(".Data.restoring-") { staging.insert(name, tree(&entry.path())?); }
            else if name.starts_with(".Data.before-restore-") { previous.insert(name, tree(&entry.path())?); }
        }
        let pending = {
            let guard = lock_pending_data_restore()?;
            guard.as_ref().map(|value| serde_json::json!({ "token": value.restore_token, "events": value.events, "settings": value.settings }))
        };
        let key = registry.isolated.open_subkey("Software\\CosmoArtsStore\\Stargazer")?;
        let mut registry_values = std::collections::BTreeMap::new();
        for value in key.enum_values() {
            let (name, value) = value?;
            registry_values.insert(name, serde_json::json!({ "type": format!("{:?}", value.vtype), "bytes": value.bytes }));
        }
        let marker = registry.isolated.get_raw_value("StagePlacementOwner")?;
        Ok(serde_json::json!({ "data": tree(&boundary.join("Data"))?, "staging": staging, "previous": previous, "pending": pending,
            "zip_bytes": std::fs::read(zip)?, "outside": tree(&boundary.join("outside-data"))?, "registry_values": registry_values,
            "registry_marker": { "type": format!("{:?}", marker.vtype), "bytes": marker.bytes } }))
    }

    fn assert_no_shm(value: &serde_json::Value) {
        assert!(value["files"].as_object().expect("全fileの記録がありません").keys().all(|name| !name.ends_with(".db-shm")), "SQL再接続前の旧DataにSHMが残っています");
    }

    fn close_probe_file(path: &str, file: std::fs::File) -> serde_json::Value {
        let handle = file.into_raw_handle();
        let result = unsafe { CloseHandle(handle.cast()) };
        let error = if result == 0 { Some(std::io::Error::last_os_error()) } else { None };
        serde_json::json!({ "path": path, "probe_handle": handle as usize, "close_return": result, "close_ok": result != 0,
            "raw_os_error": error.as_ref().and_then(std::io::Error::raw_os_error), "error": error.as_ref().map(ToString::to_string) })
    }

    // share0はこの測定点のread/write/delete access・write mappingとの競合を検証する。metadata handleや全connectionの不存在は証明しない。
    fn probe_sqlite_file_sharing(directory: &TestDir, registry: &CommandTestRegistry, label: &str, root: &Path, expected: &serde_json::Value) -> CommandTestResult {
        let boundary = directory.0.canonicalize()?; let actual = root.canonicalize()?;
        assert!(actual.starts_with(&boundary)); assert_ne!(actual, boundary);
        let before = tree(root)?; let expected_matches_before = &before == expected;
        let mut opens = Vec::new(); let mut handles = Vec::new();
        for name in before["files"].as_object().ok_or("probe対象の全file記録がありません")?.keys() {
            if !matches!(Path::new(name).file_name().and_then(|name| name.to_str()), Some("stargazer.db" | "stargazer.db-wal" | "stargazer.db-shm")) { continue; }
            let path = root.join(name); let path_text = path.to_string_lossy().into_owned();
            match OpenOptions::new().read(true).share_mode(0).open(&path) {
                Ok(file) => { opens.push(serde_json::json!({ "path": &path_text, "opened": true, "raw_os_error": null, "error": null })); handles.push((path_text, file)); }
                Err(error) => { opens.push(serde_json::json!({ "path": &path_text, "opened": false, "raw_os_error": error.raw_os_error(), "error": error.to_string() })); }
            }
        }
        // 途中のopen失敗でも、取得済みhandleをすべてcloseして元の結果とともに保存する。
        let closes = handles.into_iter().map(|(path, file)| close_probe_file(&path, file)).collect::<Vec<_>>();
        let after = tree(root);
        let all_open_ok = opens.iter().all(|value| value["opened"].as_bool() == Some(true));
        let all_close_ok = closes.iter().all(|value| value["close_ok"].as_bool() == Some(true));
        let all_bytes_unchanged = after.as_ref().is_ok_and(|value| value == &before);
        native_browser_archive(&format!("stargazer-restore-sharing-{label}.json"), &serde_json::json!({
            "case": "tests::command_backup_restore_stage_placement_failure_rolls_back_and_retries", "label": label,
            "owned_root": directory.0, "owned_registry": registry.path, "child_pid": std::process::id(), "tree_root": root,
            "probe_access": "read", "probe_share_mode": 0, "probe_file_count": opens.len(), "open_results": opens, "close_results": closes,
            "expected_matches_before": expected_matches_before, "before": &before, "after": after.as_ref().ok(), "after_tree_error": after.as_ref().err().map(ToString::to_string),
            "all_open_ok": all_open_ok, "all_close_ok": all_close_ok, "all_bytes_unchanged": all_bytes_unchanged,
            "all_connections_absent_verified": false, "actual_browser_ipc": false, "actual_frontend_main": false, "fixture_cleanup_asserted": false
        }))?;
        assert!(expected_matches_before, "probe前の全byteが保存snapshotと一致しません: {label}");
        assert!(all_open_ok, "所有SQLite fileへのshare0 accessが失敗しました: {label}");
        assert!(all_close_ok, "取得したprobe handleのcloseが失敗しました: {label}");
        assert!(all_bytes_unchanged, "非破壊probeで全file/directory byteが変化しました: {label}");
        Ok(())
    }

    fn assert_residue(before: &serde_json::Value, after: &serde_json::Value) {
        for (name, bytes) in after["files"].as_object().expect("残存stageの全file記録がありません") { assert_eq!(Some(bytes), before["files"].get(name), "残存stageのbyteが変化しました: {name}"); }
        for name in after["directories"].as_array().expect("残存stageの全directory記録がありません") { assert!(before["directories"].as_array().expect("準備済みstageのdirectory記録がありません").contains(name)); }
    }

    fn assert_sql(path: &Path, notes: &str, cast_id: i64, cast_name: &str) -> CommandTestResult {
        let connection = Connection::open_with_flags(sqlite_open_path(path), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        assert_eq!(connection.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
        assert_eq!(connection.query_row("SELECT value FROM meta WHERE key='notes'", [], |row| row.get::<_, String>(0))?, notes);
        assert_eq!(connection.query_row("SELECT COUNT(*) FROM casts", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(connection.query_row("SELECT name FROM casts WHERE id=?1", [cast_id], |row| row.get::<_, String>(0))?, cast_name);
        connection.close().map_err(|(_, error)| error)?;
        Ok(())
    }

    isolated_command_test("command_backup_restore_stage_placement_failure_rolls_back_and_retries", |directory, registry| {
        let restored_event = "StageRestoredNew"; let old_event = "RollbackOldA"; let other_event = "RollbackOldB";
        let restored_notes = "配置成功後の新しいメモ\n引用符\"復元\""; let old_notes = "rollbackで保持する旧メモ\n"; let other_notes = "変更しない別イベント\n";
        let restored_cast = "新Dataだけのキャスト"; let old_cast = "旧Dataだけのキャスト"; let other_cast = "別イベントの保持対象";
        let mut expected_settings = backup_settings_manifest_fixture()["settings"].clone();
        expected_settings["stargazer:lastLocation"] = "{\"eventName\":\"StageRestoredNew\"}".into();
        let settings: DataBackupDeviceSettings = serde_json::from_value(expected_settings.clone())?;
        let zip = directory.0.join("stage配置_日本語 ★.zip"); let zip_text = zip.to_string_lossy().into_owned();
        std::fs::create_dir(directory.0.join("outside-data"))?; std::fs::write(directory.0.join("outside-data/keep.bin"), b"outside Data remains unchanged")?;
        registry.isolated.set_value("StagePlacementOwner", &directory.0.to_string_lossy().as_ref())?;
        let record = |stage: &str, value: serde_json::Value| -> CommandTestResult {
            native_browser_archive(&format!("stargazer-restore-stage-{stage}.json"), &serde_json::json!({
                "case": "tests::command_backup_restore_stage_placement_failure_rolls_back_and_retries", "stage": stage,
                "owned_root": directory.0, "owned_registry": registry.path, "child_pid": std::process::id(), "value": value,
                "actual_browser_ipc": false, "actual_frontend_main": false, "fixture_cleanup_asserted": false, "verification_complete": false
            }))
        };

        create_event(restored_event.into())?;
        set_event_meta_atomic(restored_event.into(), EventMetaPatchInput { update_notes: true, notes: Some(restored_notes.into()), update_photo_data_url: false, photo_data_url: None })?;
        let restored_cast_id = insert_cast_atomic(restored_event.into(), cast_input(restored_cast))?;
        create_data_backup_archive(zip_text.clone(), settings)?;
        let zip_bytes = std::fs::read(&zip)?; let mut archive = zip::ZipArchive::new(std::fs::File::open(&zip)?)?;
        assert_eq!(archive.len(), 2);
        let mut manifest_bytes = Vec::new(); archive.by_name("stargazer-backup.json")?.read_to_end(&mut manifest_bytes)?;
        let manifest: serde_json::Value = serde_json::from_slice(&manifest_bytes)?;
        assert_eq!(manifest["events"], serde_json::json!(["StageRestoredNew"])); assert_eq!(manifest["settings"], expected_settings);
        let mut zip_database = Vec::new(); archive.by_name("Data/StageRestoredNew/shared/db/stargazer.db")?.read_to_end(&mut zip_database)?; drop(archive);
        assert_eq!(std::fs::read(event_shared_db_path(restored_event))?, zip_database);

        // controlだけにSQLを開き、live時の共有違反とclose後のaccessを確認する。ZIP/source/旧Data/stageにはcontrol用SQLを開かない。
        let control_root = directory.0.join("outside-data/control"); std::fs::create_dir(&control_root)?;
        let control_db = control_root.join("stargazer.db");
        std::fs::copy(event_shared_db_path(restored_event), &control_db)?;
        assert_eq!(std::fs::read(&control_db)?, zip_database);
        let control = Connection::open_with_flags(sqlite_open_path(&control_db), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        assert_eq!(control.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
        let live_probe = OpenOptions::new().read(true).share_mode(0).open(&control_db);
        let live_probe_error = live_probe.as_ref().err().and_then(std::io::Error::raw_os_error);
        let live_probe_message = live_probe.as_ref().err().map(ToString::to_string);
        let unexpected_probe_close = live_probe.ok().map(|file| close_probe_file(&control_db.to_string_lossy(), file));
        let control_close = control.close().map_err(|(_, error)| error.to_string());
        native_browser_archive("stargazer-restore-sharing-control-live.json", &serde_json::json!({
            "case": "tests::command_backup_restore_stage_placement_failure_rolls_back_and_retries", "label": "control-live",
            "owned_root": directory.0, "owned_registry": registry.path, "child_pid": std::process::id(), "control_db": &control_db,
            "live_probe_error": live_probe_error, "live_probe_message": live_probe_message, "unexpected_probe_close": unexpected_probe_close,
            "control_connection_close": &control_close, "actual_browser_ipc": false, "actual_frontend_main": false, "fixture_cleanup_asserted": false
        }))?;
        assert_eq!(live_probe_error, Some(32)); assert_eq!(control_close, Ok(()));
        let control_closed = tree(&control_root)?;
        probe_sqlite_file_sharing(directory, registry, "control-closed", &control_root, &control_closed)?;
        assert_eq!(std::fs::read(event_shared_db_path(restored_event))?, zip_database); assert_eq!(std::fs::read(&zip)?, zip_bytes);

        // 新旧のevent名・SQL literal・対象外fileを分け、ZIPにない旧Dataの混入も検出する。
        delete_event(restored_event.into())?;
        let mut old_cast_ids = Vec::new();
        for (name, notes, cast) in [(old_event, old_notes, old_cast), (other_event, other_notes, other_cast)] {
            create_event(name.into())?;
            set_event_meta_atomic(name.into(), EventMetaPatchInput { update_notes: true, notes: Some(notes.into()), update_photo_data_url: false, photo_data_url: None })?;
            old_cast_ids.push(insert_cast_atomic(name.into(), cast_input(cast))?);
        }
        std::fs::create_dir_all(resolve_data_root().join("retained/empty-child"))?;
        std::fs::write(resolve_data_root().join("retained/keep.bin"), b"old Data non-database bytes")?;
        let baseline = snapshot(&directory.0, &zip, registry)?;
        record("baseline", serde_json::json!({ "snapshot": &baseline, "restore_settings": &expected_settings }))?;
        assert_no_shm(&baseline["data"]); assert_eq!(baseline["data"]["exists"], true);
        assert!(baseline["pending"].is_null()); assert_eq!(baseline["staging"], serde_json::json!({})); assert_eq!(baseline["previous"], serde_json::json!({}));
        assert_eq!(list_events()?, [old_event, other_event]);

        let prepared = prepare_data_backup_restore(zip_text.clone())?;
        let staging = lock_pending_data_restore()?.as_ref().ok_or("準備済みstageがありません")?.staging_data_root.clone();
        assert_eq!(staging.canonicalize()?.parent(), Some(directory.0.canonicalize()?.as_path()));
        let stage_name = format!(".Data.restoring-{}", prepared.restore_token);
        assert_eq!(staging.file_name().and_then(|name| name.to_str()), Some(stage_name.as_str()));
        let prepared_state = snapshot(&directory.0, &zip, registry)?;
        record("prepared", serde_json::json!({ "snapshot": &prepared_state, "restore_token": &prepared.restore_token, "stage_path": &staging }))?;
        assert_no_shm(&prepared_state["data"]);
        probe_sqlite_file_sharing(directory, registry, "prepared-stage", &staging, &prepared_state["staging"][&stage_name])?;
        assert_eq!(prepared_state["data"], baseline["data"]); assert_eq!(prepared_state["zip_bytes"], baseline["zip_bytes"]);
        assert_eq!(prepared_state["outside"], baseline["outside"]); assert_eq!(prepared_state["registry_values"], baseline["registry_values"]);
        assert_eq!(prepared_state["registry_marker"], baseline["registry_marker"]); assert_eq!(prepared_state["previous"], serde_json::json!({}));
        assert_eq!(prepared_state["pending"]["events"], serde_json::json!(["StageRestoredNew"]));
        assert_eq!(prepared_state["staging"][&stage_name]["files"]["StageRestoredNew/shared/db/stargazer.db"], serde_json::json!(&zip_database));

        // stage rootだけのDELETE共有を拒否する。検証失敗を配置故障の成功へ補正しない。
        let lock = OpenOptions::new().read(true).share_mode(3).custom_flags(0x0200_0000).open(&staging)?;
        let conflict = OpenOptions::new().access_mode(0x0001_0000).share_mode(7).custom_flags(0x0200_0000).open(&staging).err();
        let validation = {
            let guard = lock_pending_data_restore()?;
            validate_staged_restore(guard.as_ref().ok_or("lock中のpendingがありません")?)
        };
        let locked = snapshot(&directory.0, &zip, registry)?;
        record("locked", serde_json::json!({ "snapshot": &locked, "stage_path": &staging, "delete_probe_error": conflict.as_ref().and_then(std::io::Error::raw_os_error), "validation_result": &validation }))?;
        assert_eq!(conflict.as_ref().and_then(std::io::Error::raw_os_error), Some(32)); assert_eq!(validation, Ok(()));
        assert_no_shm(&locked["data"]);
        probe_sqlite_file_sharing(directory, registry, "locked-stage", &staging, &locked["staging"][&stage_name])?;
        // WAL0のfixtureではREAD_ONLY再検証後もstage全byteを一致させる。一般のSHM不変契約には拡張しない。
        assert_eq!(locked, prepared_state);
        let result = commit_prepared_data_backup_restore(prepared.restore_token.clone());
        let failed = snapshot(&directory.0, &zip, registry)?;
        let deleted_files = locked["staging"][&stage_name]["files"].as_object().ok_or("準備済みstageのfile集合が不正です")?.keys()
            .filter(|name| failed["staging"][&stage_name]["files"].get(*name).is_none()).collect::<Vec<_>>();
        let deleted_directories = locked["staging"][&stage_name]["directories"].as_array().ok_or("準備済みstageのdirectory集合が不正です")?.iter()
            .filter(|name| !failed["staging"][&stage_name]["directories"].as_array().is_some_and(|directories| directories.contains(name))).collect::<Vec<_>>();
        record("commit-failed", serde_json::json!({ "result": &result, "snapshot": &failed, "original_token": &prepared.restore_token,
            "stage_root_handle_held": true, "previous_stage": &locked["staging"][&stage_name], "deleted_stage_files": deleted_files, "deleted_stage_directories": deleted_directories }))?;
        let error = result.err().ok_or("stage配置を拒否したcommitが成功しました")?;
        assert_eq!(error, format!("復元したDataを配置できませんでした: {}", std::io::Error::from_raw_os_error(32)));
        assert_no_shm(&failed["data"]);
        probe_sqlite_file_sharing(directory, registry, "failed-stage", &staging, &failed["staging"][&stage_name])?;
        // SQL接続を開く前の全byte一致を先にassertし、再接続のsidecar生成とrollbackを混同しない。
        assert_eq!(failed["data"], baseline["data"]); assert_eq!(failed["zip_bytes"], baseline["zip_bytes"]);
        assert_eq!(failed["outside"], baseline["outside"]); assert_eq!(failed["registry_values"], baseline["registry_values"]);
        assert_eq!(failed["registry_marker"], baseline["registry_marker"]); assert_eq!(failed["previous"], serde_json::json!({}));
        assert!(failed["pending"].is_null()); assert_eq!(failed["staging"].as_object().ok_or("stage集合が不正です")?.len(), 1);
        assert_eq!(failed["staging"][&stage_name]["exists"], true); assert_residue(&locked["staging"][&stage_name], &failed["staging"][&stage_name]);
        assert_eq!(list_events()?, [old_event, other_event]);
        let consumed = commit_prepared_data_backup_restore(prepared.restore_token.clone());
        let consumed_state = snapshot(&directory.0, &zip, registry)?;
        record("consumed-token", serde_json::json!({ "result": &consumed, "snapshot": &consumed_state }))?;
        assert_eq!(consumed.err().ok_or("消費済みtokenでcommitできました")?, "検証済みの復元用Dataがありません");
        assert_eq!(consumed_state, failed);

        drop(lock);
        let released = OpenOptions::new().access_mode(0x0001_0000).share_mode(7).custom_flags(0x0200_0000).open(&staging);
        record("released", serde_json::json!({ "delete_probe_succeeded": released.is_ok(), "delete_probe_error": released.as_ref().err().and_then(std::io::Error::raw_os_error), "snapshot": snapshot(&directory.0, &zip, registry)? }))?;
        drop(released?);
        let cancelled = cancel_prepared_data_backup_restore(prepared.restore_token.clone());
        let cancel_state = snapshot(&directory.0, &zip, registry)?;
        record("consumed-cancel", serde_json::json!({ "result": &cancelled, "snapshot": &cancel_state, "orphan_stage_exists": staging.try_exists()? }))?;
        assert_eq!(cancelled, Ok(())); assert_eq!(cancel_state, failed);

        let retry = prepare_data_backup_restore(zip_text.clone())?; assert_ne!(retry.restore_token, prepared.restore_token);
        let retry_staging = lock_pending_data_restore()?.as_ref().ok_or("新tokenのpendingがありません")?.staging_data_root.clone();
        let retry_name = format!(".Data.restoring-{}", retry.restore_token);
        assert_eq!(retry_staging.canonicalize()?.parent(), Some(directory.0.canonicalize()?.as_path()));
        assert_eq!(retry_staging.file_name().and_then(|name| name.to_str()), Some(retry_name.as_str()));
        let retry_state = snapshot(&directory.0, &zip, registry)?;
        record("retry-prepared", serde_json::json!({ "snapshot": &retry_state, "retry_token": &retry.restore_token, "retry_stage_path": &retry_staging }))?;
        assert_no_shm(&retry_state["data"]);
        probe_sqlite_file_sharing(directory, registry, "retry-stage", &retry_staging, &retry_state["staging"][&retry_name])?;
        assert_eq!(retry_state["data"], baseline["data"]); assert_eq!(retry_state["zip_bytes"], baseline["zip_bytes"]);
        assert_eq!(retry_state["staging"][&stage_name], cancel_state["staging"][&stage_name]);
        assert_eq!(retry_state["staging"][&retry_name], locked["staging"][&stage_name]); assert_eq!(retry_state["previous"], serde_json::json!({}));
        assert_eq!(retry_state["pending"]["token"], retry.restore_token);
        let wrong_commit = commit_prepared_data_backup_restore(prepared.restore_token.clone());
        let wrong_cancel = cancel_prepared_data_backup_restore(prepared.restore_token.clone());
        let protected = snapshot(&directory.0, &zip, registry)?;
        record("retry-protected", serde_json::json!({ "commit_result": &wrong_commit, "cancel_result": &wrong_cancel, "snapshot": &protected }))?;
        assert_eq!(wrong_commit.err().ok_or("旧tokenで新pendingをcommitできました")?, "復元処理の識別情報が一致しません");
        assert_eq!(wrong_cancel, Err("復元処理の識別情報が一致しません".to_string())); assert_eq!(protected, retry_state);

        // ここまで旧DataをSQLへ再接続していない。以降のread-only副作用も実mapのまま別記録する。
        for (index, (name, notes, cast)) in [(old_event, old_notes, old_cast), (other_event, other_notes, other_cast)].into_iter().enumerate() {
            assert_sql(&event_shared_db_path(name), notes, old_cast_ids[index], cast)?;
        }
        let reopened = snapshot(&directory.0, &zip, registry)?;
        record("old-sql-reopened", serde_json::json!({ "before_sql": &protected, "after_sql": &reopened, "rollback_all_bytes_asserted_before_sql": true }))?;
        probe_sqlite_file_sharing(directory, registry, "old-sql-reopened-data", &resolve_data_root(), &reopened["data"])?;
        assert_eq!(reopened["zip_bytes"], baseline["zip_bytes"]);
        assert_eq!(reopened["staging"], retry_state["staging"]); assert_eq!(reopened["pending"], retry_state["pending"]);
        assert_eq!(reopened["outside"], baseline["outside"]); assert_eq!(reopened["registry_values"], baseline["registry_values"]); assert_eq!(reopened["registry_marker"], baseline["registry_marker"]);

        let committed = commit_prepared_data_backup_restore(retry.restore_token.clone());
        let after_commit = snapshot(&directory.0, &zip, registry)?;
        record("retry-committed", serde_json::json!({ "result": &committed, "snapshot": &after_commit }))?;
        let output = committed?;
        assert_eq!(serde_json::to_value(output.settings)?, expected_settings); assert!(output.cleanup_warning.is_none());
        probe_sqlite_file_sharing(directory, registry, "retry-committed-data", &resolve_data_root(), &after_commit["data"])?;
        let mut committed_stage = retry_state["staging"][&retry_name].clone();
        committed_stage["files"][DATA_RESTORE_TOKEN_FILE] = serde_json::json!(retry.restore_token.as_bytes());
        assert_eq!(serde_json::to_value(get_device_settings()?)?, expected_settings);
        committed_stage["files"][DEVICE_SETTINGS_DB_FILE] = serde_json::json!(std::fs::read(resolve_data_root().join(DEVICE_SETTINGS_DB_FILE))?);
        assert_eq!(after_commit["data"], committed_stage);
        assert_eq!(after_commit["data"]["files"]["StageRestoredNew/shared/db/stargazer.db"], serde_json::json!(&zip_database));
        assert_eq!(after_commit["zip_bytes"], baseline["zip_bytes"]); assert_eq!(std::fs::read(&zip)?, zip_bytes);
        assert_eq!(after_commit["outside"], baseline["outside"]); assert_eq!(after_commit["registry_values"], baseline["registry_values"]); assert_eq!(after_commit["registry_marker"], baseline["registry_marker"]);
        assert!(after_commit["pending"].is_null()); assert_eq!(after_commit["previous"], serde_json::json!({}));
        assert!(after_commit["staging"].get(&retry_name).is_none()); assert!(!retry_staging.try_exists()?);
        assert_eq!(after_commit["staging"][&stage_name], cancel_state["staging"][&stage_name]);
        assert_eq!(list_events()?, [restored_event]); assert!(!resolve_data_root().join("retained").try_exists()?);
        assert_sql(&event_shared_db_path(restored_event), restored_notes, restored_cast_id, restored_cast)?;
        let final_state = snapshot(&directory.0, &zip, registry)?;
        record("final", serde_json::json!({ "snapshot": &final_state, "data_before_sql": &after_commit["data"], "old_data_before_fault": &baseline["data"],
            "source_zip_bytes": &zip_bytes, "failed_restore_token": &prepared.restore_token, "retry_restore_token": &retry.restore_token,
            "stage_root_handle_released": true, "orphan_stage_exists": staging.try_exists()?, "api_orphan_cleanup_verified": false,
            "old_retreat_and_rollback_inferred_from_error_and_post_state": true, "intermediate_previous_path_directly_observed": false }))?;
        probe_sqlite_file_sharing(directory, registry, "final-data", &resolve_data_root(), &final_state["data"])?;
        assert_eq!(final_state["zip_bytes"], baseline["zip_bytes"]);
        assert_eq!(final_state["data"]["files"]["StageRestoredNew/shared/db/stargazer.db"], serde_json::json!(&zip_database));
        assert_eq!(final_state["staging"], after_commit["staging"]); assert!(final_state["pending"].is_null()); assert_eq!(final_state["previous"], serde_json::json!({}));
        assert_eq!(final_state["outside"], baseline["outside"]); assert_eq!(final_state["registry_values"], baseline["registry_values"]); assert_eq!(final_state["registry_marker"], baseline["registry_marker"]);
        Ok(())
    })
}

#[test]
fn command_typed_read_and_write_queries_preserve_sql_semantics() -> CommandTestResult {
    isolated_command_test("command_typed_read_and_write_queries_preserve_sql_semantics", |_, _| {
        let event = "typed_ipc";
        create_event(event.to_string())?;
        let mut alpha = cast_input("Cast Alpha");
        alpha.aliases = vec!["AlphaAlias".to_string()];
        alpha.contact_urls = vec!["https://example.test/alpha".to_string()];
        alpha.ng_entries = vec![NgUserInput { username: Some("Blocked".to_string()), account_id: Some("@blocked_user".to_string()), notes: Some("メモ".to_string()) }];
        let cast_id = insert_cast_atomic(event.to_string(), alpha)?;
        let casts_out = get_all_casts(event.to_string())?;
        assert_eq!(casts_out.casts.len(), 1);
        assert_eq!(casts_out.casts[0].id, cast_id);
        assert_eq!(casts_out.casts[0].name, "Cast Alpha");
        assert_eq!(casts_out.aliases.len(), 1);
        assert_eq!(casts_out.urls.len(), 1);
        assert_eq!(casts_out.ng_entries.len(), 1);

        assert!(!has_cast_attendance_for_date(event.to_string(), "2026-10-08".to_string())?);
        record_cast_attendance_atomic(event.to_string(), vec![cast_id], "2026-10-08".to_string())?;
        record_cast_attendance_atomic(event.to_string(), vec![], "2026-10-09".to_string())?;
        assert!(has_cast_attendance_for_date(event.to_string(), "2026-10-08".to_string())?);
        assert!(has_cast_attendance_for_date(event.to_string(), "2026-10-09".to_string())?);
        assert_eq!(get_cast_attendance_record_dates(event.to_string())?, vec!["2026-10-09", "2026-10-08"]);
        let history = get_cast_attendance_history(event.to_string())?;
        assert_eq!(history.len(), 1);
        assert_eq!((history[0].recorded_at.as_str(), history[0].cast_name.as_str(), history[0].attendance_count), ("2026-10-08", "Cast Alpha", 1));

        assert!(get_event_setting(event.to_string(), "tweet_template".to_string())?.is_none());
        set_event_setting_atomic(event.to_string(), "tweet_template".to_string(), "初回".to_string())?;
        assert_eq!(get_event_setting(event.to_string(), "tweet_template".to_string())?.as_deref(), Some("初回"));
        set_event_setting_atomic(event.to_string(), "tweet_template".to_string(), "更新後".to_string())?;
        assert_eq!(get_event_setting(event.to_string(), "tweet_template".to_string())?.as_deref(), Some("更新後"));
        set_event_setting_atomic(event.to_string(), "tweet_template".to_string(), String::new())?;
        assert_eq!(get_event_setting(event.to_string(), "tweet_template".to_string())?.as_deref(), Some(""));

        assert!(upsert_caution_user_atomic(event.to_string(), CautionUserUpsertInput {
            username: "Bad".to_string(), account_id: "https://example.com/bad".to_string(),
            update_notes: false, notes: None, update_ng_cast_count: false, ng_cast_count: 0, registered_at: "2026-10-10T00:00:00.000Z".to_string(),
        }).is_err());
        upsert_caution_user_atomic(event.to_string(), CautionUserUpsertInput {
            username: "First".to_string(), account_id: "@Sample_User".to_string(),
            update_notes: true, notes: Some("初期メモ".to_string()), update_ng_cast_count: true, ng_cast_count: 2, registered_at: "2026-10-10T00:00:00.000Z".to_string(),
        })?;
        // 未指定の notes・ng_cast_count は既存値を保持して更新する。
        upsert_caution_user_atomic(event.to_string(), CautionUserUpsertInput {
            username: "Updated".to_string(), account_id: "sample_user".to_string(),
            update_notes: false, notes: None, update_ng_cast_count: false, ng_cast_count: 0, registered_at: "2026-10-11T00:00:00.000Z".to_string(),
        })?;
        let cautions = get_all_caution_users(event.to_string())?;
        assert_eq!(cautions.len(), 1);
        assert_eq!((cautions[0].username.as_str(), cautions[0].account_id.as_str(), cautions[0].notes.as_deref(), cautions[0].ng_cast_count), ("Updated", "sample_user", Some("初期メモ"), 2));
        delete_caution_user_atomic(event.to_string(), "@SAMPLE_USER".to_string())?;
        assert!(get_all_caution_users(event.to_string())?.is_empty());

        let timestamp = create_import_session_atomic(event.to_string(), vec![applicant_input("@first"), applicant_input("@second")])?;
        let loaded = load_applicants(event.to_string(), timestamp.clone())?;
        assert_eq!(loaded.shared_casts.len(), 1);
        assert_eq!(loaded.applicants.len(), 2);
        let workflow = get_session_workflow_row(event.to_string(), timestamp.clone())?.ok_or("workflow行がありません")?;
        assert_eq!(workflow.matching_type_code, "M001");
        assert_eq!(workflow.is_lottery_result_current, 0);
        replace_lottery_results_atomic(event.to_string(), timestamp.clone(), vec![LotteryResultInput { x_id: "@first".to_string(), is_guaranteed: false }], workflow.condition_revision)?;
        let lottery = get_lottery_results(event.to_string(), timestamp.clone())?;
        assert_eq!(lottery.len(), 1);
        assert_eq!((lottery[0].is_guaranteed, lottery[0].x_id.as_str()), (0, "first"));
        let workflow_after = get_session_workflow_row(event.to_string(), timestamp.clone())?.ok_or("workflow行がありません")?;
        assert_eq!(workflow_after.is_lottery_result_current, 1);
        discard_session(event.to_string(), timestamp)?;
        Ok(())
    })
}

#[test]
fn unregister_from_stellarecord_conn_removes_only_matching_path_and_tolerates_missing_table() -> CommandTestResult {
    let conn = Connection::open_in_memory()?;
    unregister_from_stellarecord_conn(&conn, r"C:\Apps\Stargazer\Stargazer.exe")?;

    conn.execute_batch(APPS_SCHEMA)?;
    conn.execute(
        "INSERT INTO apps (name, description, path) VALUES (?1, ?2, ?3), (?4, ?5, ?6)",
        rusqlite::params![
            "Stargazer",
            "desc",
            r"C:\Apps\Stargazer\Stargazer.exe",
            "Mira",
            "other",
            r"C:\Apps\Mira\Mira.exe"
        ],
    )?;

    unregister_from_stellarecord_conn(&conn, r"C:\Apps\Stargazer\Stargazer.exe")?;
    unregister_from_stellarecord_conn(&conn, r"C:\Apps\Stargazer\Stargazer.exe")?;

    let mut stmt = conn.prepare("SELECT name, path FROM apps ORDER BY name")?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    assert_eq!(rows, vec![("Mira".to_string(), r"C:\Apps\Mira\Mira.exe".to_string())]);
    Ok(())
}

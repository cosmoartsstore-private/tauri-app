// 実Browserのrepository・command dispatch・SQLite IPCを専用HKCUと現行schemaへ接続する。
use std::borrow::Cow;
use std::os::windows::process::CommandExt;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};

struct NativeIpcAssets { files: std::collections::BTreeMap<String, Vec<u8>> }
impl tauri::Assets<tauri::Wry> for NativeIpcAssets {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        self.files.get(key.as_ref()).map(|bytes| Cow::Borrowed(bytes.as_slice()))
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(self.files.iter().map(|(name, bytes)| (Cow::Borrowed(name.as_str()), Cow::Borrowed(bytes.as_slice()))))
    }
    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> { Box::new(std::iter::empty()) }
}

/// test実行が作成する設定directoryも固有の識別子へ限定し、閉じた後だけ削除する。
struct NativeIpcConfigDirectory { path: PathBuf, parent: PathBuf, identifier: String, parent_owned: bool }
impl NativeIpcConfigDirectory {
    fn create(path: PathBuf, identifier: String) -> StartupTestResult<Self> {
        assert!(identifier.starts_with("com.cosmoartsstore.stargazer.tests-"));
        assert_eq!(path.file_name().and_then(|name| name.to_str()), Some(identifier.as_str()));
        let parent = path.parent().ok_or_else(|| std::io::Error::other("設定directoryの親がありません"))?.canonicalize()?;
        std::fs::create_dir(&path)?;
        let directory = Self { path: path.canonicalize()?, parent, identifier, parent_owned: std::env::var_os("STARGAZER_STARTUP_TEST_ROOT").is_some() };
        if directory.parent_owned {
            let root = native_owned_child_root()?;
            let record = serde_json::json!({ "path": directory.path, "parent": directory.parent, "identifier": directory.identifier, "child_pid": std::process::id(), "root": root });
            let mut manifest = OpenOptions::new().write(true).create_new(true).open(root.join("owned-native-config.json"))?;
            manifest.write_all(&serde_json::to_vec_pretty(&record)?)?;
        }
        Ok(directory)
    }
}
impl Drop for NativeIpcConfigDirectory {
    fn drop(&mut self) {
        if self.parent_owned { return; }
        if let Ok(path) = self.path.canonicalize() {
            assert_eq!(path.parent(), Some(self.parent.as_path()));
            assert_eq!(path.file_name().and_then(|name| name.to_str()), Some(self.identifier.as_str()));
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

#[derive(serde::Serialize)]
struct NativeIpcInputs { event_name: String, other_event_name: String, data_root: String, backup_cancel_path: Option<String> }
#[derive(serde::Deserialize)]
struct NativeIpcReport { ok: bool, error: String, checks: Vec<String>, worker: Option<serde_json::Value>, worker_context: Option<serde_json::Value>, worker_unmount: Option<serde_json::Value>, device_settings: Option<serde_json::Value>, backup_cancel: Option<serde_json::Value>, headless_outputs: Option<serde_json::Value> }

#[test]
fn command_browser_hidden_stellarecord_registration_uses_actual_app_handle() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_hidden_stellarecord_registration_uses_actual_app_handle", |directory, registry| {
        let database = if let Some(root) = std::env::var_os("STARGAZER_SIBLING_REGISTRATION_ROOT") {
            let root = PathBuf::from(root).canonicalize()?;
            let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("検証rootがありません")?.canonicalize()?;
            assert_eq!(root, workspace.join(".AgentWorkSpace/checks/headless-closure-20261020-cross-app/registration").canonicalize()?);
            assert_eq!(std::fs::read_to_string(root.join("owner.marker"))?.trim(), "stella-sibling-registration-fixture-v1");
            let database = root.join("db/current.sqlite");
            assert!(database.is_file());
            database
        } else {
            let database = directory.0.join("sibling-current.sqlite");
            Connection::open(&database)?.close().map_err(|(_, error)| error)?;
            database
        };
        let (key, _) = registry.isolated.create_subkey("Software\\CosmoArtsStore\\StellaRecord")?;
        key.set_value("DbPath", &database.to_string_lossy().as_ref())?;
        let report = native_repository_browser(directory, serde_json::json!({}), "registration")?;
        assert_eq!(report.checks, ["actual-sdk-and-native-app-handle-registration"]);
        let conn = Connection::open_with_flags(&database, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let (description, path, icon): (String, String, Option<Vec<u8>>) = conn.query_row("SELECT description,path,icon FROM apps WHERE name='Stargazer'", [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
        assert_eq!(description, "イベント抽選・キャストマッチング用デスクトップアプリ");
        assert_eq!(PathBuf::from(&path).canonicalize()?, std::env::current_exe()?.canonicalize()?);
        if std::env::var_os("STARGAZER_SIBLING_REGISTRATION_ROOT").is_some() {
            let root = database.parent().and_then(Path::parent).ok_or("共有登録fixtureのrootがありません")?;
            std::fs::write(root.join("stargazer-expected-exe-path.txt"), format!("{}\n", std::env::current_exe()?.to_string_lossy()))?;
        }
        assert_eq!(conn.query_row("SELECT count(*) FROM apps WHERE name='Stargazer'", [], |row| row.get::<_, i64>(0))?, 1);
        let digest = Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", "(Get-FileHash -LiteralPath $env:STARGAZER_REGISTRATION_EXE -Algorithm SHA256).Hash"]).env("STARGAZER_REGISTRATION_EXE", &path).creation_flags(0x0800_0000).output()?;
        assert!(digest.status.success());
        let digest = String::from_utf8(digest.stdout)?.trim().to_lowercase();
        assert_eq!(digest.len(), 64);
        native_browser_archive("stargazer-sibling-registration-receipt.json", &serde_json::json!({ "expected_name": "Stargazer", "expected_description": description, "expected_path": path, "expected_binary_sha256": digest, "icon_present": icon.is_some(), "icon_bytes": icon.as_ref().map(Vec::len), "database": database, "actual_sdk": true, "actual_app_handle": true, "upsert_repeated_without_duplicate": true, "registered_test_executable_launched": false, "release_product_executable_registered": false, "consumer_read_pending": true }))?;
        Ok(())
    })
}

#[test]
fn command_browser_hidden_template_durable_retry_and_saved_result_exports() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_hidden_template_durable_retry_and_saved_result_exports", |directory, _| {
        let event = "HeadlessOwned";
        let timestamp = command_lottery_session(event)?;
        let cast = insert_cast_atomic(event.to_string(), cast_input("保存時のキャスト"))?;
        let saved = save_matching_result_atomic(event.to_string(), timestamp.clone(), "保存した出力対象".to_string(), "M001".to_string(), 2, matching_result_snapshot(cast, "保存時のキャスト"))?;
        discard_session(event.to_string(), timestamp)?;
        rename_cast_atomic(event.to_string(), cast, "現在のキャスト".to_string())?;
        let report = native_repository_browser(directory, serde_json::json!({ "event_name": event, "saved_id": saved }), "headless")?;
        assert_eq!(report.checks, ["actual-template-save-blur-and-reopen", "actual-template-failed-write-restores-saved-value-and-retries-navigation", "actual-template-preview-and-clipboard-payload", "actual-saved-history-tsv-and-real-png-artifacts"]);
        let outputs = report.headless_outputs.ok_or("出力結果がありません")?;
        assert_eq!(outputs["copies"], serde_json::json!(["再試行 HeadlessOwned / 現在のキャスト"]));
        let artifacts = outputs["artifacts"].as_array().ok_or("出力fileの一覧がありません")?;
        assert_eq!(artifacts.len(), 3);
        let mut files = Vec::new();
        for (index, artifact) in artifacts.iter().enumerate() {
            let bytes: Vec<u8> = serde_json::from_value(artifact["bytes"].clone())?;
            let filename = artifact["filename"].as_str().ok_or("出力名がありません")?;
            assert_eq!(Path::new(filename).file_name(), Some(std::ffi::OsStr::new(filename)));
            let path = directory.0.join(filename);
            std::fs::write(&path, &bytes)?;
            if index == 0 {
                assert!(filename.ends_with(".tsv"));
                assert_eq!(std::fs::read_to_string(&path)?, "キャスト名\t第1ラウンド\r\n保存時のキャスト\t確定当選者 (@guaranteed / 第1希望), 抽選当選者 (@lottery / 第1希望)");
            } else {
                assert!(filename.ends_with(".png"));
                assert_eq!(&bytes[..8], b"\x89PNG\r\n\x1a\n");
                let width = u32::from_be_bytes(bytes[16..20].try_into()?);
                let height = u32::from_be_bytes(bytes[20..24].try_into()?);
                assert!(width >= 1000 && height >= 80, "実結果表を含める出力寸法ではありません: {width} x {height}");
                if let Some(folder) = std::env::var_os("STARGAZER_NATIVE_IPC_TEST_EVIDENCE_DIR") {
                    let folder = PathBuf::from(folder).canonicalize()?;
                    let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("検証rootがありません")?.join(".AgentWorkSpace/checks").canonicalize()?;
                    assert!(folder.starts_with(boundary));
                    let mut output = OpenOptions::new().write(true).create_new(true).open(folder.join(format!("saved-history-output-{index}.png")))?;
                    output.write_all(&bytes)?;
                }
                files.push(serde_json::json!({ "filename": filename, "width": width, "height": height, "bytes": bytes.len() }));
            }
        }
        let (_, conn) = open_event_shared_db(event)?;
        assert_eq!(conn.query_row("SELECT value FROM settings WHERE key='tweet_template'", [], |row| row.get::<_, String>(0))?, "再試行 {event_name} / {casts}");
        assert_eq!(get_event_saved_matching_result(event.to_string(), saved)?.snapshot, matching_result_snapshot(cast, "保存時のキャスト"));
        native_browser_archive("stargazer-hidden-template-and-export-evidence.json", &serde_json::json!({ "checks": report.checks, "png_files": files, "actual_html_to_image": true, "template_real_sql_failure_recovered": true, "template_reopen_verified": true, "clipboard_payload_verified": true, "native_clipboard_replaced": true, "os_download_intercepted": true, "actual_release_ui_verified": false }))?;
        Ok(())
    })
}

/// 実command完了後の専用fixtureだけを読み、Data・ZIP・準備済み一時Dataの全byteを記録する。
fn native_backup_cancel_snapshot(root: &Path) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    fn contents(root: &Path, path: &Path, files: &mut std::collections::BTreeMap<String, Vec<u8>>, directories: &mut Vec<String>) -> std::io::Result<()> {
        for entry in std::fs::read_dir(path)? {
            let entry = entry?; let path = entry.path(); let kind = entry.file_type()?; assert!(!kind.is_symlink());
            let name = path.strip_prefix(root).map_err(std::io::Error::other)?.to_string_lossy().replace('\\', "/");
            if kind.is_dir() { directories.push(name); contents(root, &path, files, directories)?; }
            else if !name.ends_with(".db-shm") { assert!(kind.is_file()); files.insert(name, std::fs::read(path)?); }
        }
        Ok(())
    }
    fn tree(root: &Path) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
        let mut files = std::collections::BTreeMap::new(); let mut directories = Vec::new(); contents(root, root, &mut files, &mut directories)?; directories.sort();
        Ok(serde_json::json!({ "files": files, "directories": directories, "excluded_transient_suffix": ".db-shm" }))
    }
    let boundary = root.canonicalize()?; assert_eq!(boundary, resolve_app_root().canonicalize()?);
    let data = boundary.join("Data").canonicalize()?; assert!(data.starts_with(&boundary));
    let mut staging = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(&boundary)? {
        let entry = entry?; let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".Data.restoring-") { assert!(entry.file_type()?.is_dir() && !entry.file_type()?.is_symlink()); staging.insert(name, tree(&entry.path())?); }
    }
    let token = lock_pending_data_restore()?.as_ref().map(|pending| pending.restore_token.clone());
    Ok(serde_json::json!({ "data": tree(&data)?, "zip_bytes": std::fs::read(boundary.join("cancel_日本語 ★.zip"))?, "pending_token": token, "staging": staging }))
}

fn native_browser_archive(name: &str, observation: &serde_json::Value) -> CommandTestResult {
    if let Some(folder) = std::env::var_os("STARGAZER_NATIVE_IPC_TEST_EVIDENCE_DIR") {
        assert_eq!(Path::new(name).file_name(), Some(std::ffi::OsStr::new(name)));
        let folder = PathBuf::from(folder).canonicalize()?;
        let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("software rootがありません")?.join(".AgentWorkSpace/checks").canonicalize()?;
        if !folder.starts_with(boundary) { return Err("Browser診断の保存先が検証領域外です".into()); }
        let mut file = OpenOptions::new().create_new(true).write(true).open(folder.join(name))?; file.write_all(&serde_json::to_vec_pretty(observation)?)?;
    }
    Ok(())
}

fn native_browser_registration_matches_production() -> CommandTestResult {
    fn handlers(source: &str) -> Result<Vec<&str>, Box<dyn std::error::Error>> {
        let (_, list) = source.rsplit_once(".invoke_handler(tauri::generate_handler![").ok_or("command登録がありません")?;
        let (list, _) = list.split_once("])").ok_or("command登録の終端がありません")?;
        Ok(list.split(',').map(str::trim).filter(|item| !item.is_empty()).collect())
    }
    let production = handlers(include_str!("../lib.rs"))?; let test = handlers(include_str!("lib_native_ipc_tests.rs"))?;
    assert_eq!(production.len(), 53); assert_eq!(production, test); Ok(())
}

/// test用probeからのSQLite検査・故障trigger注入だけを専用nonce endpoint経由で実行する。
fn native_sql_probe_execute(request: serde_json::Value) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let target = request["target"].as_str().ok_or("SQL probeの接続先種別がありません")?;
    let event_name = request["eventName"].as_str().ok_or("SQL probeのイベント名がありません")?;
    validate_event_name(event_name)?;
    let db_path = match target {
        "shared" => event_shared_db_path(event_name),
        "session" => {
            let timestamp = request["timestamp"].as_str().ok_or("SQL probeのtimestampがありません")?;
            validate_timestamp(timestamp)?;
            session_db_path(event_name, timestamp)
        }
        _ => return Err("未対応のSQL probe接続先です".into()),
    };
    let mode = request["mode"].as_str().ok_or("SQL probeの実行種別がありません")?;
    let sql = request["sql"].as_str().ok_or("SQL probeのSQLがありません")?;
    with_event_db_lock(event_name, || {
        let conn = open_connection(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        match mode {
            "execute" => {
                conn.execute_batch(sql)?;
                Ok(serde_json::json!({ "ok": true }))
            }
            "select" => {
                let mut stmt = conn.prepare(sql)?;
                let columns: Vec<String> = stmt.column_names().into_iter().map(str::to_owned).collect();
                let rows = stmt.query_map([], |row| {
                    let mut map = serde_json::Map::with_capacity(columns.len());
                    for (index, name) in columns.iter().enumerate() {
                        let value = match row.get::<_, rusqlite::types::Value>(index)? {
                            rusqlite::types::Value::Null => serde_json::Value::Null,
                            rusqlite::types::Value::Integer(number) => serde_json::json!(number),
                            rusqlite::types::Value::Real(number) => serde_json::json!(number),
                            rusqlite::types::Value::Text(text) => serde_json::json!(text),
                            rusqlite::types::Value::Blob(bytes) => serde_json::json!(bytes),
                        };
                        map.insert(name.clone(), value);
                    }
                    Ok(serde_json::Value::Object(map))
                })?;
                Ok(serde_json::Value::Array(rows.collect::<rusqlite::Result<Vec<_>>>()?))
            }
            _ => Err("未対応のSQL probe実行種別です".into()),
        }
    })
}

/// 実rename故障の各段階でDB・WALと全directoryを保存する。SHMだけは接続中の一時lockとして区別する。
fn native_data_rename_tree(root: &Path) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    fn visit(root: &Path, path: &Path, files: &mut std::collections::BTreeMap<String, Vec<u8>>, directories: &mut Vec<String>) -> std::io::Result<()> {
        for entry in std::fs::read_dir(path)? {
            let entry = entry?; let path = entry.path(); let kind = entry.file_type()?; assert!(!kind.is_symlink());
            let name = path.strip_prefix(root).expect("所有Dataの外へ出ています").to_string_lossy().replace('\\', "/");
            if kind.is_dir() { directories.push(name); visit(root, &path, files, directories)?; }
            else if !name.ends_with(".db-shm") { assert!(kind.is_file()); files.insert(name, std::fs::read(path)?); }
        }
        Ok(())
    }
    let mut files = std::collections::BTreeMap::new(); let mut directories = Vec::new(); visit(root, root, &mut files, &mut directories)?; directories.sort();
    Ok(serde_json::json!({ "files": files, "directories": directories, "excluded_transient_suffix": ".db-shm" }))
}

fn native_data_rename_snapshot(root: &Path) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let boundary = root.canonicalize()?; assert_eq!(boundary, resolve_app_root().canonicalize()?);
    let data = boundary.join("Data"); let mut staging = std::collections::BTreeMap::new(); let mut previous = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(&boundary)? {
        let entry = entry?; let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".Data.restoring-") || name.starts_with(".Data.before-restore-") {
            assert!(entry.file_type()?.is_dir() && !entry.file_type()?.is_symlink());
            if name.starts_with(".Data.restoring-") { staging.insert(name, native_data_rename_tree(&entry.path())?); }
            else { previous.insert(name, native_data_rename_tree(&entry.path())?); }
        }
    }
    let pending = lock_pending_data_restore()?.as_ref().map(|pending| serde_json::json!({ "token": pending.restore_token, "staging_path": pending.staging_data_root, "events": pending.events, "settings": pending.settings }));
    Ok(serde_json::json!({ "data": if data.exists() { Some(native_data_rename_tree(&data)?) } else { None }, "staging": staging, "previous": previous, "pending": pending,
        "backup_zip_bytes": std::fs::read(boundary.join("選択★ 保存先.zip"))?, "restore_zip_bytes": std::fs::read(boundary.join("選択★ 復元元.zip"))? }))
}

#[derive(Default)]
struct NativeDataRenameProbe { handle: Option<File>, snapshots: std::collections::BTreeMap<String, serde_json::Value> }

#[derive(Default)]
struct NativeDeviceSettingsProbe { handle: Option<File>, locked_path: Option<PathBuf>, before: Option<serde_json::Value>, observations: Vec<serde_json::Value> }

fn native_device_settings_snapshot(root: &Path) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let boundary = root.canonicalize()?; assert_eq!(boundary, resolve_app_root().canonicalize()?);
    let mut archives = std::collections::BTreeMap::new();
    for name in ["選択★ 保存先.zip", "選択★ 復元元.zip"] { let path = boundary.join(name); archives.insert(name, if path.try_exists()? { Some(std::fs::read(path)?) } else { None }); }
    Ok(serde_json::json!({ "data": native_data_rename_tree(&boundary.join("Data"))?, "archives": archives }))
}

/// 所有する実SQLiteファイルのREAD／WRITE共有を拒否する。実commandの結果は変更しない。
fn native_device_settings_observe(root: &Path, probe: &mut NativeDeviceSettingsProbe, request: serde_json::Value) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    use std::os::windows::fs::OpenOptionsExt;
    let stage = request["stage"].as_str().ok_or("端末設定の観測段階がありません")?;
    let boundary = root.canonicalize()?; assert_eq!(boundary, resolve_app_root().canonicalize()?);
    let mut sharing_error = None;
    if stage == "backup-lock" || stage == "restore-lock" {
        assert!(probe.handle.is_none());
        let path = if stage == "backup-lock" { boundary.join("Data").join(DEVICE_SETTINGS_DB_FILE) } else {
            let pending = lock_pending_data_restore()?;
            let pending = pending.as_ref().ok_or("復元準備中のDataがありません")?;
            assert_eq!(request["restore_token"], pending.restore_token);
            assert_eq!(pending.staging_data_root.canonicalize()?.parent(), Some(boundary.as_path()));
            // 現行の空設定DBを用意し、その更新をOSで拒否する。通常Dataには触れない。
            persist_device_settings_at(&pending.staging_data_root, &DataBackupDeviceSettings::default())?;
            pending.staging_data_root.join(DEVICE_SETTINGS_DB_FILE)
        };
        let canonical = path.canonicalize()?; assert!(canonical.starts_with(&boundary));
        probe.before = Some(native_device_settings_snapshot(root)?);
        // DELETE共有を許可し、本体の失敗後の一時Data取消しを妨げない。
        probe.handle = Some(OpenOptions::new().read(true).share_mode(4).open(&canonical)?);
        sharing_error = OpenOptions::new().read(true).share_mode(7).open(&canonical).err().and_then(|error| error.raw_os_error());
        assert_eq!(sharing_error, Some(32)); probe.locked_path = Some(canonical);
    } else if stage == "restore-rejected" {
        assert!(probe.handle.is_some());
        assert_eq!(native_device_settings_snapshot(root)?, *probe.before.as_ref().ok_or("故障前の記録がありません")?);
        assert!(lock_pending_data_restore()?.is_none());
    } else if stage == "backup-release" || stage == "restore-release" {
        assert!(probe.handle.take().is_some());
        if stage == "backup-release" { assert_eq!(native_device_settings_snapshot(root)?, *probe.before.as_ref().ok_or("故障前の記録がありません")?); }
    } else { return Err("未登録の端末設定観測です".into()); }
    let summary = serde_json::json!({ "stage": stage, "windows_sharing_error": sharing_error, "handle_active": probe.handle.is_some(), "locked_path": probe.locked_path,
        "actual_filesystem_fault": true, "production_result_replaced": false, "data_and_archives_preserved_before_reopen": stage == "restore-rejected" || stage == "backup-release" });
    probe.observations.push(summary.clone());
    native_browser_archive(&format!("stargazer-native-device-settings-{}-{stage}.json", std::process::id()), &serde_json::json!({ "request": request, "observation": summary, "before": probe.before, "owned_root": boundary, "verification_complete": false }))?;
    Ok(summary)
}

/// Data directoryだけのDELETE共有を拒否し、実commitの前後を観測する。backend条件や返却値は補正しない。
fn native_data_rename_observe(root: &Path, probe: &mut NativeDataRenameProbe, request: serde_json::Value) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    use std::os::windows::fs::OpenOptionsExt;
    let stage = request["stage"].as_str().ok_or("Data観測の段階がありません")?;
    if !["prepared", "before-commit", "after-commit", "cancel-after-failure", "ui-recovered", "release", "retry-prepared", "retry-before-commit", "retry-after-commit"].contains(&stage) { return Err("未登録のData観測段階です".into()); }
    assert!(!probe.snapshots.contains_key(stage), "同じData観測が重複しています");
    let boundary = root.canonicalize()?; assert_eq!(boundary, resolve_app_root().canonicalize()?); let data = boundary.join("Data");
    let mut sharing_error = None;
    if stage == "before-commit" {
        assert!(probe.handle.is_none()); assert_eq!(data.canonicalize()?.parent(), Some(boundary.as_path()));
        // FILE_FLAG_BACKUP_SEMANTICSでdirectoryを開く。READ／WRITE共有は許し、対象directoryのrenameだけを拒否する。
        probe.handle = Some(OpenOptions::new().read(true).share_mode(3).custom_flags(0x0200_0000).open(&data)?);
        let conflict = OpenOptions::new().access_mode(0x0001_0000).share_mode(7).custom_flags(0x0200_0000).open(&data).err();
        sharing_error = conflict.as_ref().and_then(std::io::Error::raw_os_error);
    }
    if stage == "release" {
        assert!(probe.handle.take().is_some());
        // DELETEアクセスの再取得だけでhandleの解除を証明し、Data自体のrename・削除は実行しない。
        drop(OpenOptions::new().access_mode(0x0001_0000).share_mode(7).custom_flags(0x0200_0000).open(&data)?);
    }
    let snapshot = native_data_rename_snapshot(root)?;
    let summary = serde_json::json!({ "stage": stage, "pending_token": snapshot["pending"]["token"], "pending_events": snapshot["pending"]["events"],
        "staging_names": snapshot["staging"].as_object().ok_or("stage記録が不正です")?.keys().collect::<Vec<_>>(),
        "previous_names": snapshot["previous"].as_object().ok_or("旧Data退避記録が不正です")?.keys().collect::<Vec<_>>(),
        "data_files": snapshot["data"]["files"].as_object().map(|files| files.iter().map(|(name, bytes)| (name, bytes.as_array().map(Vec::len))).collect::<std::collections::BTreeMap<_, _>>()),
        "handle_active": probe.handle.is_some(), "windows_sharing_error": sharing_error,
        "expected_error": format!("現在のDataを安全な位置へ退避できませんでした: {}", std::io::Error::from_raw_os_error(32)) });
    // 期待違反でも実状態を先に保存する。発火しないfaultを成功したbackend条件へ置き換えない。
    native_browser_archive(&format!("stargazer-native-picker-data-rename-{stage}.json"), &serde_json::json!({ "request": request, "snapshot": snapshot, "observation": summary,
        "owned_root": boundary, "locked_path": data, "actual_filesystem_handle": true, "production_result_replaced": false, "verification_complete": false }))?;
    probe.snapshots.insert(stage.to_string(), snapshot.clone());
    assert_eq!(snapshot["backup_zip_bytes"], probe.snapshots["prepared"]["backup_zip_bytes"]); assert_eq!(snapshot["restore_zip_bytes"], probe.snapshots["prepared"]["restore_zip_bytes"]);
    let backup_settings = serde_json::to_value(native_ui_device_settings()?.restore)?;
    if ["prepared", "before-commit", "retry-prepared", "retry-before-commit"].contains(&stage) {
        assert_eq!(snapshot["pending"]["token"], request["restore_token"]); assert_eq!(snapshot["pending"]["events"], serde_json::json!(["UiRestored"])); assert_eq!(snapshot["pending"]["settings"], backup_settings);
        assert_eq!(snapshot["staging"].as_object().unwrap().len(), 1); assert_eq!(snapshot["previous"], serde_json::json!({}));
        let staging_name = format!(".Data.restoring-{}", request["restore_token"].as_str().ok_or("準備済みtokenがありません")?);
        assert!(snapshot["staging"][&staging_name]["files"]["UiRestored/shared/db/stargazer.db"].is_array());
        if stage.starts_with("retry-") { assert_ne!(request["restore_token"], probe.snapshots["prepared"]["pending"]["token"]); }
    }
    if stage == "before-commit" { assert_eq!(sharing_error, Some(32), "実Data directoryの共有違反fixtureが成立しませんでした"); assert!(request["current_event"].is_null() && request["current_session"].is_null()); }
    if stage == "after-commit" {
        assert_eq!(request["outcome"], "rejected", "実rename経路で共有違反が発火しませんでした"); assert_eq!(request["error"], summary["expected_error"]);
        assert_eq!(snapshot["data"], probe.snapshots["before-commit"]["data"], "実rename失敗でDB／WAL byteが変化しています");
    }
    if ["after-commit", "cancel-after-failure", "ui-recovered", "release", "retry-after-commit"].contains(&stage) {
        assert!(snapshot["pending"].is_null()); assert_eq!(snapshot["staging"], serde_json::json!({})); assert_eq!(snapshot["previous"], serde_json::json!({}));
    }
    if stage == "cancel-after-failure" { assert_eq!(snapshot, probe.snapshots["after-commit"]); }
    if ["ui-recovered", "release", "retry-prepared", "retry-before-commit"].contains(&stage) {
        for name in ["UiOwned/shared/db/stargazer.db", "UiOther/shared/db/stargazer.db"] { assert_eq!(snapshot["data"]["files"][name], probe.snapshots["before-commit"]["data"]["files"][name]); }
    }
    if stage == "ui-recovered" { assert_eq!(request["current_event"], "UiOwned"); assert!(request["current_session"].is_null()); assert!(probe.handle.is_some()); }
    if stage == "retry-before-commit" { assert!(probe.handle.is_none()); assert!(request["current_event"].is_null() && request["current_session"].is_null()); }
    if stage == "retry-after-commit" {
        assert_eq!(request["outcome"], "fulfilled"); assert!(probe.handle.is_none());
        let token = request["restore_token"].as_str().ok_or("再試行tokenがありません")?;
        let mut committed_stage = probe.snapshots["retry-before-commit"]["staging"][format!(".Data.restoring-{token}")].clone();
        committed_stage["files"][DATA_RESTORE_TOKEN_FILE] = serde_json::json!(token.as_bytes());
        assert_eq!(get_device_settings()?, native_ui_device_settings()?.restore);
        committed_stage["files"][DEVICE_SETTINGS_DB_FILE] = serde_json::json!(std::fs::read(resolve_data_root().join(DEVICE_SETTINGS_DB_FILE))?);
        assert_eq!(snapshot["data"], committed_stage);
    }
    Ok(summary)
}

fn native_repository_browser<T: serde::Serialize>(directory: &TestDir, inputs: T, mode: &str) -> Result<NativeIpcReport, Box<dyn std::error::Error>> {
    native_browser_registration_matches_production()?;
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().ok_or("Frontend rootがありません")?;
    let output = directory.0.join("browser-probe.js");
    let compiled = Command::new("node").arg(root.join("src/testing/native-ipc/build-probe.cjs")).arg(&output).arg(mode).creation_flags(0x0800_0000).output()?;
    assert!(compiled.status.success(), "Frontend probeをbuildできません: {}", String::from_utf8_lossy(&compiled.stderr));
    let names: Vec<String> = serde_json::from_str(&std::fs::read_to_string(directory.0.join("browser-probe-assets.json"))?)?;
    let mut assets = std::collections::BTreeMap::new(); let boundary = directory.0.canonicalize()?; let mut styles = String::new();
    for name in names {
        assert!(name == "browser-probe.js" || name.starts_with("probe-assets/"));
        let path = directory.0.join(&name).canonicalize()?; assert!(path.starts_with(&boundary));
        if name.ends_with(".css") { styles.push_str(&format!("<link rel=\"stylesheet\" href=\"{name}\">")); }
        assets.insert(format!("/{name}"), std::fs::read(path)?);
    }
    let service_mode = matches!(mode, "service" | "registration");
    assert!(assets.contains_key("/browser-probe.js")); if !service_mode { assert!(!styles.is_empty()); }
    let script_type = if !service_mode { " type=\"module\"" } else { "" };
    let json = serde_json::to_string(&inputs)?.replace('<', "\\u003c");
    let values: serde_json::Value = serde_json::from_str(&json)?;
    if values["verify_consumers"] == true {
        for name in ["restored-exact.tsv", "restored-reordered.tsv"] {
            let path = directory.0.join(name);
            std::fs::copy(root.join("src/testing/native-ipc/fixtures").join(name), &path)?;
            assets.insert(format!("/owned-input/{name}"), std::fs::read(&path)?);
        }
    }
    let data_rename_enabled = values["verify_data_rename_failure"] == true;
    let settings_fault_enabled = values["verify_storage_failure"] == true;
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos(); let report_path = format!("/__native_probe_result_{}_{nonce}", std::process::id());
    assets.insert(report_path.clone(), Vec::new());
    let backup_observation_path = format!("/__native_backup_cancel_{}_{nonce}", std::process::id()); assets.insert(backup_observation_path.clone(), Vec::new());
    let data_rename_path = format!("/__native_data_rename_{}_{nonce}", std::process::id()); assets.insert(data_rename_path.clone(), Vec::new());
    let data_rename_probe = std::sync::Arc::new(Mutex::new(NativeDataRenameProbe::default())); let resource_data_rename_probe = data_rename_probe.clone();
    let settings_fault_path = format!("/__native_device_settings_{}_{nonce}", std::process::id()); assets.insert(settings_fault_path.clone(), Vec::new());
    let settings_fault_probe = std::sync::Arc::new(Mutex::new(NativeDeviceSettingsProbe::default())); let resource_settings_fault_probe = settings_fault_probe.clone();
    let sql_probe_path = format!("/__native_sql_probe_{}_{nonce}", std::process::id()); assets.insert(sql_probe_path.clone(), Vec::new());
    let html = format!("<!doctype html><html lang=\"ja\"><head><meta charset=\"UTF-8\"><meta name=\"stargazer-native-report\" content=\"{report_path}\"><meta name=\"stargazer-backup-observation\" content=\"{backup_observation_path}\"><meta name=\"stargazer-data-rename-observation\" content=\"{data_rename_path}\"><meta name=\"stargazer-device-settings-observation\" content=\"{settings_fault_path}\"><meta name=\"stargazer-native-sql-probe\" content=\"{sql_probe_path}\"><title>STARGAZER_NATIVE_IPC_BOOT</title>{styles}</head><body><div id=\"root\"></div><script id=\"probe-input\" type=\"application/json\">{json}</script><script{script_type} src=\"browser-probe.js\"></script></body></html>");
    assets.insert("/index.html".to_string(), html.into_bytes());
    let identifier = format!("com.cosmoartsstore.stargazer.tests-{}-{nonce}", std::process::id());
    let mut context = tauri::generate_context!(); context.config_mut().app.windows.clear(); context.config_mut().build.dev_url = None;
    context.config_mut().identifier.clone_from(&identifier);
    context.set_assets(Box::new(NativeIpcAssets { files: assets }));
    let (sender, receiver) = std::sync::mpsc::channel(); let profile = directory.0.join("Cache/EBWebView");
    let started = std::time::Instant::now(); let observations = std::sync::Arc::new(Mutex::new(Vec::<serde_json::Value>::new())); let observed = observations.clone();
    let hidden_window = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0)); let built_hidden_window = hidden_window.clone();
    let resource_sender = sender.clone(); let resource_observed = observations.clone(); let backup_root = directory.0.clone();
    observations.lock().unwrap().push(serde_json::json!({ "stage": "native-build-start", "elapsed_ms": 0 }));
    assert!(profile.starts_with(&directory.0));
    let app = tauri::Builder::default().any_thread().plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .invoke_handler(tauri::generate_handler![
            register_to_stellarecord,
            unregister_from_stellarecord,
            check_stellarecord_available,
            list_events,
            get_startup_session_cleanup_error,
            verify_event_shared_db,
            list_event_saved_lottery_results,
            list_event_saved_matching_results,
            get_event_saved_matching_result,
            create_import_session_atomic,
            create_session_from_saved_lottery_atomic,
            discard_session,
            verify_session_db,
            load_applicants,
            get_cast_attendance_history,
            get_cast_attendance_record_dates,
            has_cast_attendance_for_date,
            get_all_casts,
            get_all_caution_users,
            upsert_caution_user_atomic,
            delete_caution_user_atomic,
            get_lottery_results,
            get_session_workflow_row,
            get_event_setting,
            set_event_setting_atomic,
            persist_applicants_atomic,
            update_applicant_cast_preferences_atomic,
            delete_applicant_atomic,
            persist_session_workflow_state_atomic,
            replace_applicant_guarantees_atomic,
            insert_cast_atomic,
            update_cast_fields_atomic,
            set_all_cast_presence_atomic,
            rename_cast_atomic,
            delete_cast_atomic,
            record_cast_attendance_atomic,
            get_event_meta,
            get_event_meta_read_only,
            set_event_meta_atomic,
            replace_lottery_results_atomic,
            save_lottery_result_atomic,
            save_matching_result_atomic,
            create_data_backup_archive,
            get_device_settings,
            set_device_setting,
            get_data_restore_token,
            prepare_data_backup_restore,
            cancel_prepared_data_backup_restore,
            commit_prepared_data_backup_restore,
            create_event,
            delete_event,
            rename_event,
            open_external_url,
        ])
        .setup(move |app| {
            let window = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into())).visible(false).inner_size(1920.0, 1080.0).data_directory(profile.clone())
                .on_web_resource_request(move |request, response| {
                    // 通常のcommand登録を保ち、専用originの実行ごとの受信先だけで検証結果を受け取る。
                    if request.uri().scheme_str() != Some("tauri") || request.uri().authority().map(|value| value.as_str()) != Some("localhost") { return; }
                    if request.uri().path() == sql_probe_path {
                        if request.method() != tauri::http::Method::POST { *response.status_mut() = tauri::http::StatusCode::METHOD_NOT_ALLOWED; return; }
                        let result = serde_json::from_slice(request.body()).map_err(|error| Box::new(error) as Box<dyn std::error::Error>).and_then(native_sql_probe_execute);
                        match result {
                            Ok(value) => { response.headers_mut().insert(tauri::http::header::CONTENT_TYPE, tauri::http::HeaderValue::from_static("application/json")); *response.status_mut() = tauri::http::StatusCode::OK; *response.body_mut() = Cow::Owned(serde_json::to_vec(&value).expect("SQL probe結果をencodeできません")); }
                            Err(error) => { *response.status_mut() = tauri::http::StatusCode::INTERNAL_SERVER_ERROR; *response.body_mut() = Cow::Owned(error.to_string().into_bytes()); }
                        }
                        return;
                    }
                    if request.uri().path() == settings_fault_path {
                        if !settings_fault_enabled || request.method() != tauri::http::Method::POST { *response.status_mut() = tauri::http::StatusCode::METHOD_NOT_ALLOWED; return; }
                        let result = serde_json::from_slice(request.body()).map_err(|error| Box::new(error) as Box<dyn std::error::Error>)
                            .and_then(|request| native_device_settings_observe(&backup_root, &mut resource_settings_fault_probe.lock().unwrap_or_else(|error| error.into_inner()), request));
                        match result {
                            Ok(summary) => { response.headers_mut().insert(tauri::http::header::CONTENT_TYPE, tauri::http::HeaderValue::from_static("application/json")); *response.status_mut() = tauri::http::StatusCode::OK; *response.body_mut() = Cow::Owned(serde_json::to_vec(&summary).expect("端末設定観測をencodeできません")); }
                            Err(error) => { *response.status_mut() = tauri::http::StatusCode::INTERNAL_SERVER_ERROR; *response.body_mut() = Cow::Owned(error.to_string().into_bytes()); }
                        }
                        return;
                    }
                    if request.uri().path() == data_rename_path {
                        if !data_rename_enabled || request.method() != tauri::http::Method::POST { *response.status_mut() = tauri::http::StatusCode::METHOD_NOT_ALLOWED; return; }
                        let result = serde_json::from_slice(request.body()).map_err(|error| Box::new(error) as Box<dyn std::error::Error>)
                            .and_then(|request| native_data_rename_observe(&backup_root, &mut resource_data_rename_probe.lock().unwrap_or_else(|error| error.into_inner()), request));
                        match result {
                            Ok(summary) => {
                                resource_observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "data-rename-observation", "observation": summary }));
                                response.headers_mut().insert(tauri::http::header::CONTENT_TYPE, tauri::http::HeaderValue::from_static("application/json"));
                                *response.status_mut() = tauri::http::StatusCode::OK; *response.body_mut() = Cow::Owned(serde_json::to_vec(&summary).expect("Data観測を保存できません"));
                            }
                            Err(error) => { *response.status_mut() = tauri::http::StatusCode::INTERNAL_SERVER_ERROR; *response.body_mut() = Cow::Owned(error.to_string().into_bytes()); }
                        }
                        return;
                    }
                    if request.uri().path() == backup_observation_path {
                        if request.method() != tauri::http::Method::POST { *response.status_mut() = tauri::http::StatusCode::METHOD_NOT_ALLOWED; return; }
                        let stage = std::str::from_utf8(request.body()).unwrap_or("");
                        if !["before-prepare", "prepared", "wrong-cancel", "second-prepare", "wrong-commit", "cancelled", "cancelled-commit", "empty-cancel", "reprepared", "stale-cancel", "committed"].contains(&stage) { *response.status_mut() = tauri::http::StatusCode::BAD_REQUEST; return; }
                        match native_backup_cancel_snapshot(&backup_root).and_then(|snapshot| Ok((serde_json::to_vec(&snapshot)?, snapshot))) {
                            Ok((bytes, snapshot)) => {
                                resource_observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "backup-cancel-data", "label": stage, "snapshot": snapshot }));
                                response.headers_mut().insert(tauri::http::header::CONTENT_TYPE, tauri::http::HeaderValue::from_static("application/json"));
                                *response.status_mut() = tauri::http::StatusCode::OK; *response.body_mut() = Cow::Owned(bytes);
                            }
                            Err(error) => { *response.status_mut() = tauri::http::StatusCode::INTERNAL_SERVER_ERROR; *response.body_mut() = Cow::Owned(error.to_string().into_bytes()); }
                        }
                        return;
                    }
                    if request.uri().path() != report_path { return; }
                    if request.method() != tauri::http::Method::POST { *response.status_mut() = tauri::http::StatusCode::METHOD_NOT_ALLOWED; return; }
                    match std::str::from_utf8(request.body()) {
                        Ok(result) => {
                            resource_observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "browser-result", "transport": "asset-post", "elapsed_ms": started.elapsed().as_millis(),
                                "payload_bytes": result.len(), "payload_utf16_units": result.encode_utf16().count() }));
                            *response.status_mut() = tauri::http::StatusCode::OK; *response.body_mut() = Cow::Borrowed(b"received");
                            let _ = resource_sender.send(result.to_string());
                        }
                        Err(error) => {
                            resource_observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "browser-result-invalid-utf8", "error": error.to_string(), "payload_bytes": request.body().len() }));
                            *response.status_mut() = tauri::http::StatusCode::BAD_REQUEST;
                        }
                    }
                })
                .on_document_title_changed(move |_, title| {
                    if let Some(progress) = title.strip_prefix("STARGAZER_NATIVE_IPC_PROGRESS:") {
                        let progress = serde_json::from_str::<serde_json::Value>(progress).unwrap_or_else(|error| serde_json::json!({ "parse_error": error.to_string(), "raw": progress }));
                        let record = serde_json::json!({ "stage": "browser-progress", "elapsed_ms": started.elapsed().as_millis(), "progress": progress });
                        eprintln!("専用Browser進捗: {record}"); observed.lock().unwrap_or_else(|error| error.into_inner()).push(record);
                    }
                    if let Some(result) = title.strip_prefix("STARGAZER_NATIVE_IPC_RESULT:") {
                        observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "browser-result", "transport": "document-title", "elapsed_ms": started.elapsed().as_millis(), "payload_bytes": result.len(), "payload_utf16_units": result.encode_utf16().count() }));
                        let _ = sender.send(result.to_string());
                    }
                }).build()?;
            assert!(!window.is_visible()?, "専用IPC検証のwindowを表示してはいけません");
            built_hidden_window.store(window.hwnd()?.0 as usize, Ordering::SeqCst);
            Ok(())
        }).build(context)?;
    let config_directory = NativeIpcConfigDirectory::create(app.path().app_config_dir()?, identifier)?;
    observations.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "native-build-complete", "elapsed_ms": started.elapsed().as_millis() }));
    let handle = app.handle().clone();
    let shutdown_observed = observations.clone();
    let supervisor = std::thread::spawn(move || {
        let result = receiver.recv_timeout(std::time::Duration::from_secs(60));
        let exit_code = i32::from(result.is_err());
        let close_handle = handle.clone();
        // 専用WebViewのcontrollerをevent loop上で閉じてから終了する。
        // child終了後のjob一括終了だけに依存すると、Chromiumの終了処理と競合する。
        handle.run_on_main_thread(move || {
            shutdown_observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "native-window-close-request", "elapsed_ms": started.elapsed().as_millis(), "observed_utc_unix_ns": SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()) }));
            for window in close_handle.webview_windows().values() { window.destroy().expect("専用WebViewを閉じられません"); }
            close_handle.exit(exit_code);
        }).expect("専用WebViewの終了をevent loopへ渡せません");
        result
    });
    let observed_hidden_window = hidden_window.clone();
    let lifecycle_observed = observations.clone();
    let exit_code = app.run_return(move |_, event| {
        if matches!(event, tauri::RunEvent::WindowEvent { event: tauri::WindowEvent::Destroyed, .. }) {
            lifecycle_observed.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "native-window-destroyed-event", "elapsed_ms": started.elapsed().as_millis(), "observed_utc_unix_ns": SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()) }));
        }
        // destroy後のTauri channelへ問合せず、同じ所有HWNDの実表示状態をOSへ直接確認する。
        let window = observed_hidden_window.load(Ordering::SeqCst) as StartupHandle;
        if !window.is_null() { assert_eq!(unsafe { IsWindowVisible(window) }, 0, "専用IPC検証中にwindowが表示されました"); }
    });
    let saved_window = hidden_window.load(Ordering::SeqCst) as StartupHandle;
    assert!(!saved_window.is_null()); assert_eq!(unsafe { IsWindow(saved_window) }, 0, "専用IPCの所有windowが終了後も残っています");
    observations.lock().unwrap_or_else(|error| error.into_inner()).push(serde_json::json!({ "stage": "native-window-destruction-confirmed", "elapsed_ms": started.elapsed().as_millis(), "is_window": false, "observed_utc_unix_ns": SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos()) }));
    let outcome = supervisor.join();
    let status = match &outcome { Ok(Ok(_)) => "received", Ok(Err(std::sync::mpsc::RecvTimeoutError::Timeout)) => "timeout", Ok(Err(_)) => "disconnected", Err(_) => "supervisor-panic" };
    // 期限超過でも途中の到達段階を保存する。最終結果や既存の待機条件を変更しない。
    let parsed = match &outcome { Ok(Ok(result)) => Some(serde_json::from_str::<serde_json::Value>(result)), _ => None };
    let browser_result = parsed.as_ref().and_then(|result| result.as_ref().ok());
    let parse_error = parsed.as_ref().and_then(|result| result.as_ref().err()).map(ToString::to_string);
    let result_raw = match &outcome { Ok(Ok(result)) => Some(result), _ => None };
    let observation = serde_json::json!({ "pid": std::process::id(), "root": directory.0, "mode": mode, "case": std::env::var("STARGAZER_COMMAND_TEST_CHILD").ok(),
        "exit_code": exit_code, "report_status": status, "browser_result": browser_result, "result_raw": result_raw, "parse_error": parse_error, "elapsed_ms": started.elapsed().as_millis(),
        "stages": &*observations.lock().unwrap_or_else(|error| error.into_inner()), "saved_hwnd": format!("{:#x}", saved_window as usize), "hidden_window_destroyed": true, "hidden_window_visible_observed": false, "root_cause_resolved": false });
    if let Err(error) = native_browser_archive(&format!("stargazer-native-browser-{}-{nonce}-progress.json", std::process::id()), &observation) { eprintln!("専用Browserの診断を保存できません: {error}"); }
    let result = outcome.map_err(|_| "専用IPC監視threadが異常終了しました")??;
    assert_eq!(exit_code, 0); let report: NativeIpcReport = serde_json::from_str(&result)?;
    assert!(report.ok, "Browserの確認が失敗しました。完了={:?}: {}", report.checks, report.error);
    assert!(std::fs::read_dir(&config_directory.path)?.next().is_none(), "DBが専用Dataの外へ作られています"); Ok(report)
}

fn native_owned_child_root() -> StartupTestResult<PathBuf> {
    let root = PathBuf::from(std::env::var_os("STARGAZER_STARTUP_TEST_ROOT").ok_or("childの親所有rootがありません")?);
    let resolved = root.canonicalize()?;
    if resolved.parent() != Some(std::env::temp_dir().canonicalize()?.as_path()) || std::fs::symlink_metadata(&root)?.file_attributes() & 0x400 != 0
        || !resolved.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("stargazer-native-startup-")) { return Err("childの所有rootが専用Tempではありません".into()); }
    if native_startup_desktop_name(unsafe { GetThreadDesktop(GetCurrentThreadId()) }) != std::env::var("STARGAZER_STARTUP_TEST_DESKTOP")? { return Err("childの専用desktopが一致しません".into()); }
    Ok(root)
}

fn native_owned_child_body(name: &str, verify: impl FnOnce(&TestDir, &CommandTestRegistry) -> CommandTestResult) -> CommandTestResult {
    let root = native_owned_child_root()?;
    let directory = std::mem::ManuallyDrop::new(TestDir(root)); let mut registry = CommandTestRegistry::borrow_owned(&directory.0)?;
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        assert_eq!(resolve_app_root(), directory.0); assert_eq!(resolve_data_root(), directory.0.join("Data")); verify(&directory, &registry)
    }));
    let release = registry.release_override();
    let panic_text = |payload: &Box<dyn std::any::Any + Send>| payload.downcast_ref::<String>().cloned().or_else(|| payload.downcast_ref::<&str>().map(|text| (*text).to_owned())).unwrap_or_else(|| "文字列以外のpanic payload".to_string());
    let body = match &outcome { Ok(Ok(())) => serde_json::json!({ "ok": true }), Ok(Err(error)) => serde_json::json!({ "ok": false, "error": error.to_string() }), Err(payload) => serde_json::json!({ "ok": false, "panic": panic_text(payload) }) };
    let evidence = serde_json::json!({ "case": name, "child_pid": std::process::id(), "root": directory.0, "borrowed_parent_registry": registry.path, "extra_child_registry_created": false,
        "body": body, "override_released": release.is_ok(), "override_release_error": release.as_ref().err().map(ToString::to_string), "override_release_os_error": release.as_ref().err().and_then(std::io::Error::raw_os_error), "verification_complete": false });
    let save = (|| -> CommandTestResult {
        let mut file = OpenOptions::new().write(true).create_new(true).open(directory.0.join("owned-child-body.json"))?;
        file.write_all(&serde_json::to_vec_pretty(&evidence)?)?;
        // PIDは同じ測定内でも再利用されるため、親所有rootの識別情報を保存名へ含める。
        let owner = directory.0.file_name().ok_or("child bodyの所有領域名がありません")?.to_string_lossy();
        native_startup_archive(&format!("stargazer-owned-child-{}-{owner}-body.json", std::process::id()), &evidence)
    })();
    match outcome {
        Ok(Ok(())) => { save?; release?; Ok(()) },
        Ok(Err(error)) => { if let Err(save_error) = save { eprintln!("child body失敗の保存に失敗しました: {save_error}"); } Err(error) },
        Err(payload) => { if let Err(error) = save { eprintln!("child body panicの保存に失敗しました: {error}"); } std::panic::resume_unwind(payload) },
    }
}

/// SDK・実UIの本文を変更せず、親所有のfixture・HKCU・再開前job割当てへ接続する。
fn native_owned_ipc_command_test(name: &str, verify: impl FnOnce(&TestDir, &CommandTestRegistry) -> CommandTestResult) -> CommandTestResult {
    if std::env::var("STARGAZER_COMMAND_TEST_CHILD").ok().as_deref() == Some(name) { return native_owned_child_body(name, verify); }
    let _lock = NATIVE_STARTUP_TEST_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let gui_lock_acquired = SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos());
    let input = native_startup_input_desktop();
    let mut directory = NativeStartupOwnedFixture::new(TestDir::new(&format!("native-startup-sdk-{name}")), false, gui_lock_acquired);
    let desktop = NativeStartupDesktop::borrow_for_hidden_window(); let registry = NativeStartupRegistry::new(&directory.0)?; directory.record_registry(&registry);
    let child = NativeStartupProcess::start_with_args(&std::env::current_exe()?, &directory.0, &desktop, &registry, &format!("--exact tests::{name} --nocapture"), Some(name)); directory.record_child(&child)?;
    let deadline = std::time::Instant::now() + Duration::from_secs(120);
    while child.running() { assert!(std::time::Instant::now() < deadline, "{name}: 専用子processが120秒以内に終了しません: {}", child.diagnostic()); std::thread::sleep(Duration::from_millis(10)); }
    let code = child.finish();
    let log = std::fs::read_to_string(&child.log)?;
    let body_record = std::fs::read(directory.0.join("owned-child-body.json")).ok().and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    // 終了済みPIDの再利用で、別childの診断記録と名前が衝突しないようにする。
    let archive_nonce = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    native_startup_archive(&format!("stargazer-owned-sdk-{}-{archive_nonce}-body.json", child.pid), &serde_json::json!({ "case": name, "child_pid": child.pid, "exit_code": code, "child_log": log,
        "body": body_record, "owned_root": directory.0, "owned_registry": registry.path, "owned_job": directory.jobs[0].observation(), "timeout_seconds": 120,
        "libtest_parallelism_changed": false, "native_gui_serialized": true, "gui_lock_acquired_utc_unix_ns": gui_lock_acquired, "verification_complete": false }))?;
    assert_eq!(code, 0, "{name}: {log}"); assert!(log.contains("test result: ok. 1 passed; 0 failed;"), "{name}: 対象child testの完了を確認できません: {log}");
    let body_record = body_record.ok_or("対象childのbody/override解除記録がありません")?;
    assert_eq!(body_record["body"]["ok"], true); assert_eq!(body_record["override_released"], true); assert_eq!(body_record["borrowed_parent_registry"], registry.path);
    drop(child); registry.cleanup()?; drop(desktop); assert_eq!(native_startup_input_desktop(), input);
    let cleanup = native_startup_remove_fixture(directory)?; assert_eq!(cleanup["removed"], true); assert_eq!(cleanup["owned_registry_absent"], true); assert_eq!(cleanup["config"]["removed"], true); Ok(())
}

#[test]
fn command_browser_ipc_connects_actual_repositories() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ipc_connects_actual_repositories", |directory, _| {
        let event = "BrowserOwned";
        let report = native_repository_browser(directory, NativeIpcInputs { event_name: event.to_string(), other_event_name: "BrowserOther".to_string(), data_root: directory.0.join("Data").display().to_string(), backup_cancel_path: None }, "service")?;
        assert_eq!(report.checks, ["events-and-sql", "cast-repository", "session-repository", "workflow-and-lottery", "saved-snapshot-and-close", "event-lifecycle-and-invalid-ipc"]);
        assert_eq!(list_events()?, [event]); assert!(list_session_names_at(&event_dir(event))?.is_empty());
        let (_, conn) = open_event_shared_db(event)?;
        assert_eq!(conn.query_row("SELECT value FROM meta WHERE key = 'notes'", [], |row| row.get::<_, String>(0))?, "日本語のメモ\n\"保持\"");
        assert_eq!(conn.query_row("SELECT name FROM casts ORDER BY id LIMIT 1", [], |row| row.get::<_, String>(0))?, "改名済みキャスト");
        assert_eq!(conn.query_row("SELECT count(*) FROM saved_results", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(conn.query_row("SELECT count(*) FROM cast_ng_entries", [], |row| row.get::<_, i64>(0))?, 1);
        assert!(!event_dir("BrowserOther").exists()); assert!(!event_dir("BrowserRenamed").exists()); Ok(())
    })
}

#[test]
fn command_browser_ipc_backup_cancel_preserves_data_and_retries() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ipc_backup_cancel_preserves_data_and_retries", |directory, registry| {
        for event in ["CancelOwned", "CancelOther"] { create_event(event.to_string())?; }
        set_event_meta_atomic("CancelOwned".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("取消し前の日本語メモ\n引用符\"保持\"".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        set_event_meta_atomic("CancelOther".to_string(), EventMetaPatchInput { update_notes: true, notes: Some("別イベントの保持".to_string()), update_photo_data_url: false, photo_data_url: None })?;
        let cast_id = insert_cast_atomic("CancelOwned".to_string(), cast_input("保持するキャスト"))?;
        let path = directory.0.join("cancel_日本語 ★.zip");
        let report = native_repository_browser(directory, NativeIpcInputs { event_name: "CancelOwned".to_string(), other_event_name: "CancelOther".to_string(), data_root: directory.0.join("Data").display().to_string(), backup_cancel_path: Some(path.display().to_string()) }, "service")?;
        assert_eq!(report.checks, ["backup-through-real-sdk", "prepared-restore-keeps-current-data", "wrong-cancel-token-keeps-prepared-data", "second-prepare-keeps-original-token", "wrong-commit-token-keeps-prepared-data", "cancel-restores-empty-pending-state", "cancelled-token-commit-rejected", "empty-pending-cancel-is-idempotent", "reprepare-after-cancel", "stale-token-keeps-new-prepared-data", "commit-after-cancel-and-reprepare"]);
        assert_eq!(report.backup_cancel, Some(serde_json::json!({ "actual_sdk": true, "original_data_preserved": true, "wrong_token_preserved": true, "reprepare_and_commit_verified": true, "all_storage_preserved": true, "os_picker_verified": false, "actual_frontend_main": false })));
        assert!(lock_pending_data_restore()?.is_none()); assert_eq!(list_events()?, ["CancelOther", "CancelOwned"]);
        let zip_bytes = std::fs::read(&path)?; let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&zip_bytes))?; assert_eq!(zip.len(), 3);
        let mut manifest_bytes = Vec::new(); zip.by_name("stargazer-backup.json")?.read_to_end(&mut manifest_bytes)?;
        let manifest: serde_json::Value = serde_json::from_slice(&manifest_bytes)?;
        assert_eq!(manifest["format"], "com.cosmoartsstore.stargazer-data-backup"); assert_eq!(manifest["format_version"], 2); assert_eq!(manifest["events"], serde_json::json!(["CancelOther", "CancelOwned"]));
        assert_eq!(manifest["settings"], serde_json::json!({ "stargazer_theme_id": "dark", "stargazer_theme_customization": null, "stargazer_import_column_mappings": null, "stargazer_applicant_display_columns": null, "stargazer:lastLocation": "{\"eventName\":\"CancelOwned\"}" }));
        for event in ["CancelOther", "CancelOwned"] {
            let entry = format!("Data/{event}/shared/db/stargazer.db"); let mut bytes = Vec::new(); zip.by_name(&entry)?.read_to_end(&mut bytes)?;
            assert_eq!(bytes, std::fs::read(directory.0.join(&entry))?);
            let conn = Connection::open_with_flags(directory.0.join(&entry), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            assert_eq!(conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
            let notes = conn.query_row("SELECT value FROM meta WHERE key='notes'", [], |row| row.get::<_, String>(0))?;
            assert_eq!(notes, if event == "CancelOwned" { "取消し前の日本語メモ\n引用符\"保持\"" } else { "別イベントの保持" });
            if event == "CancelOwned" { assert_eq!(conn.query_row("SELECT name FROM casts WHERE id=?1", [cast_id], |row| row.get::<_, String>(0))?, "保持するキャスト"); }
        }
        let snapshot = native_backup_cancel_snapshot(&directory.0)?; assert_eq!(snapshot["staging"], serde_json::json!({}));
        native_browser_archive("stargazer-native-backup-cancel-evidence.json", &serde_json::json!({ "checks": report.checks, "owned_root": directory.0, "owned_registry": registry.path, "manifest": manifest, "zip_bytes": zip_bytes, "final_snapshot": snapshot, "native_sql_verified": true, "actual_sdk": true, "os_picker_verified": false, "actual_backend_run": false, "physical_input_verified": false, "verification_complete": false }))?;
        Ok(())
    })
}

#[derive(serde::Serialize)]
struct NativeUiInputs { event_name: String, other_event_name: String, restored_event_name: String, backup_path: String, restore_path: String, invalid_restore_paths: Vec<String>, native_picker: bool, headless_picker: bool, verify_consumers: bool, verify_storage_failure: bool, verify_storage_read_failure: bool, verify_storage_rollback_failure: bool, verify_storage_record_quota_failure: bool, verify_data_rename_failure: bool, device_settings: Option<NativeUiDeviceSettingsInputs> }

#[derive(serde::Serialize)]
struct NativeUiDeviceSettingsInputs { backup: DataBackupDeviceSettings, restore: DataBackupDeviceSettings }

#[derive(Clone, Copy, PartialEq, Eq)]
enum NativeUiSettingsCase { Unset, Restored, Consumers, StorageWriteFailure, StorageReadFailure, StorageRollbackFailure, StorageRecordQuotaFailure, InvalidBackups, DataRenameFailure }

impl NativeUiSettingsCase {
    fn evidence_prefix(self) -> &'static str {
        match self { Self::Unset => "stargazer-native-picker", Self::Restored => "stargazer-native-picker-settings", Self::Consumers => "stargazer-native-picker-consumers", Self::StorageWriteFailure => "stargazer-native-picker-storage-failure", Self::StorageReadFailure => "stargazer-native-picker-storage-read-failure", Self::StorageRollbackFailure => "stargazer-native-picker-storage-rollback-failure", Self::StorageRecordQuotaFailure => "stargazer-native-picker-storage-record-quota-failure", Self::InvalidBackups => "stargazer-native-picker-invalid-backups", Self::DataRenameFailure => "stargazer-native-picker-data-rename-failure" }
    }
}

/// 保存前と復元元を異なる現行設定にし、5keyの転送・置換を独立literalで照合する。
fn native_ui_device_settings() -> Result<NativeUiDeviceSettingsInputs, serde_json::Error> {
    let backup = serde_json::from_value(serde_json::json!({ "stargazer_theme_id": "dark",
        "stargazer_theme_customization": "{ \"dark\":{\"accent\":\"#123456\",\"colors\":[\"#121212\",\"#343434\"],\"direction\":45,\"intensity\":75},\"skyblue\":{\"hue\":250} }",
        "stargazer_import_column_mappings": "{\"version\":1,\"entries\":[{\"headers\":[\"名前\",\"x_id\",\"希望1\",\"追加情報\"],\"mapping\":{\"name\":0,\"x_id\":1,\"vrc_url\":-1,\"cast1\":2,\"cast2\":-1,\"cast3\":-1,\"castInputType\":\"single\"}}]}",
        "stargazer_applicant_display_columns": "{\"version\":1,\"entries\":[{\"schema\":[\"変更前 日本語\"],\"selectedColumnIds\":[\"raw_extra:0\"]}]}", "stargazer:lastLocation": "{\"eventName\":\"UiOwned\"}" }))?;
    let restore = serde_json::from_value(serde_json::json!({ "stargazer_theme_id": "skyblue",
        "stargazer_theme_customization": "{ \"dark\":{\"accent\":\"#AABBCC\",\"colors\":[\"#112233\",\"#445566\",\"#778899\"],\"direction\":210,\"intensity\":35},\"skyblue\":{\"hue\":123} }",
        "stargazer_import_column_mappings": "{\"version\":1,\"entries\":[{\"headers\":[\"氏名\",\"x_id\",\"希望A\",\"希望B\",\"追加情報\",\"URL\"],\"mapping\":{\"name\":0,\"x_id\":1,\"vrc_url\":5,\"cast1\":2,\"cast2\":3,\"cast3\":-1,\"castInputType\":\"multiple\"}}]}",
        "stargazer_applicant_display_columns": "{\"version\":1,\"entries\":[{\"schema\":[\"追加情報 日本語\",\"引用\\\"符\\n次行\"],\"selectedColumnIds\":[\"raw_extra:1\",\"vrc_url\",\"raw_extra:0\"]}]}", "stargazer:lastLocation": "{\"eventName\":\"UiRestored\"}" }))?;
    Ok(NativeUiDeviceSettingsInputs { backup, restore })
}

/// 実TSVで引用符・改行を含む追加列schemaを生成し、ヘッダー完全一致の設定を利用するfixture。
fn native_ui_consumer_settings() -> Result<NativeUiDeviceSettingsInputs, serde_json::Error> {
    let mut value = native_ui_device_settings()?;
    value.restore.stargazer_import_column_mappings = Some(r#"{"version":1,"entries":[{"headers":["氏名","x_id","希望A","追加情報 日本語","引用\"符\n次行","URL"],"mapping":{"name":0,"x_id":1,"vrc_url":5,"cast1":2,"cast2":-1,"cast3":-1,"castInputType":"multiple"}}]}"#.to_string());
    value.restore.stargazer_applicant_display_columns = Some(r#"{"version":1,"entries":[{"schema":["追加情報 日本語","引用\"符\n次行"],"selectedColumnIds":["raw_extra:1","vrc_url","raw_extra:0"]}]}"#.to_string());
    Ok(value)
}

/// OS pickerの選択方法と復元値の利用範囲を指定し、本体画面・保存・復元・実reloadを照合する。
fn verify_native_ui_backup_restore(directory: &TestDir, native_picker: bool, settings_case: NativeUiSettingsCase, headless_picker: bool) -> CommandTestResult {
    let full_settings = settings_case != NativeUiSettingsCase::Unset; let verify_consumers = settings_case == NativeUiSettingsCase::Consumers;
    let verify_storage_read_failure = settings_case == NativeUiSettingsCase::StorageReadFailure; let verify_storage_rollback_failure = settings_case == NativeUiSettingsCase::StorageRollbackFailure;
    let verify_storage_record_quota_failure = settings_case == NativeUiSettingsCase::StorageRecordQuotaFailure;
    let verify_storage_failure = matches!(settings_case, NativeUiSettingsCase::StorageWriteFailure | NativeUiSettingsCase::StorageReadFailure | NativeUiSettingsCase::StorageRollbackFailure); let verify_invalid_backups = settings_case == NativeUiSettingsCase::InvalidBackups;
    let verify_data_rename_failure = settings_case == NativeUiSettingsCase::DataRenameFailure;
    assert!((!verify_consumers && !verify_storage_failure && !verify_invalid_backups && !verify_data_rename_failure) || native_picker);
    let restored = "UiRestored"; create_event(restored.to_string())?;
    set_event_meta_atomic(restored.to_string(), EventMetaPatchInput { update_notes: true, notes: Some("復元用のメモ".to_string()), update_photo_data_url: false, photo_data_url: None })?;
    let restore_path = directory.0.join(if native_picker { "選択★ 復元元.zip" } else { "restore.zip" });
    let backup_path = directory.0.join(if native_picker { "選択★ 保存先.zip" } else { "from-ui.zip" });
    if verify_consumers { assert_eq!(insert_cast_atomic(restored.to_string(), cast_input("Alpha"))?, 1); assert_eq!(insert_cast_atomic(restored.to_string(), cast_input("Beta"))?, 2); }
    let device_settings = if verify_consumers { Some(native_ui_consumer_settings()?) } else if full_settings { Some(native_ui_device_settings()?) } else { None };
    let settings = device_settings.as_ref().map(|value| value.restore.clone()).unwrap_or_else(|| DataBackupDeviceSettings { stargazer_theme_id: Some("dark".to_string()), stargazer_theme_customization: None,
        stargazer_import_column_mappings: None, stargazer_applicant_display_columns: None, stargazer_last_location: Some(format!("{{\"eventName\":\"{restored}\"}}")) });
    create_data_backup_archive(restore_path.display().to_string(), settings)?; let original_zip = std::fs::read(&restore_path)?; delete_event(restored.to_string())?;
    let mut invalid_inputs = Vec::new();
    if verify_invalid_backups {
        let invalid_zip = directory.0.join("選択★ 不正ZIP.zip"); std::fs::write(&invalid_zip, "ZIPではない復元入力".as_bytes())?;
        let invalid_manifest = directory.0.join("選択★ 不正manifest.zip"); let mut archive = zip::ZipWriter::new(File::create(&invalid_manifest)?);
        archive.start_file("stargazer-backup.json", zip::write::SimpleFileOptions::default())?; archive.write_all(b"{")?; archive.finish()?;
        for path in [invalid_zip, invalid_manifest] { invalid_inputs.push((path, Vec::new())); }
        for (path, bytes) in &mut invalid_inputs { *bytes = std::fs::read(path)?; }
    }
    let report = native_repository_browser(directory, NativeUiInputs { event_name: "UiOwned".to_string(), other_event_name: "UiOther".to_string(),
        restored_event_name: restored.to_string(), backup_path: backup_path.display().to_string(), restore_path: restore_path.display().to_string(), invalid_restore_paths: invalid_inputs.iter().map(|(path, _)| path.display().to_string()).collect(), native_picker, headless_picker, verify_consumers, verify_storage_failure, verify_storage_read_failure, verify_storage_rollback_failure, verify_storage_record_quota_failure, verify_data_rename_failure, device_settings }, if headless_picker { "ui-picker-hidden" } else if native_picker { "ui-picker" } else { "ui" })?;
    let mut expected = if full_settings { vec!["main-and-initial-render", "event-create-and-switch", "notes-save-and-reopen", "settings-storage-before-backup", "native-backup-picker-cancel", "backup-through-ui",
        "native-restore-picker-cancel", "restore-through-ui", "actual-document-reload", "restored-theme-controls-after-reload"] }
        else if native_picker { vec!["main-and-initial-render", "event-create-and-switch", "notes-save-and-reopen", "native-backup-picker-cancel", "backup-through-ui",
        "native-restore-picker-cancel", "restore-through-ui", "actual-document-reload"] }
        else { vec!["main-and-initial-render", "event-create-and-switch", "notes-save-and-reopen", "backup-through-ui", "restore-through-ui", "actual-document-reload"] };
    if verify_consumers { expected.extend(["restored-import-mapping-preview", "restored-import-commit-and-display-columns"]); }
    if verify_storage_read_failure {
        let index = expected.iter().position(|name| *name == "backup-through-ui").ok_or("既存のbackup確認がありません")?;
        expected.insert(index, "backup-settings-read-failure");
    }
    if verify_storage_failure {
        let index = expected.iter().position(|name| *name == "restore-through-ui").ok_or("既存の復元確認がありません")?;
        expected.splice(index..=index, ["restore-settings-storage-failure", "storage-failure-document-reload", "restore-retry-through-ui"]);
    }
    if verify_invalid_backups {
        let index = expected.iter().position(|name| *name == "restore-through-ui").ok_or("既存の復元確認がありません")?;
        expected.splice(index..index, ["restore-invalid-zip-rejected", "restore-invalid-manifest-rejected"]);
        for (path, bytes) in &invalid_inputs { assert_eq!(std::fs::read(path)?, *bytes); }
    }
    if verify_data_rename_failure {
        let index = expected.iter().position(|name| *name == "restore-through-ui").ok_or("既存の復元確認がありません")?;
        expected.splice(index..=index, ["restore-data-rename-failure", "data-rename-fault-release", "restore-data-rename-retry-through-ui"]);
    }
    assert_eq!(report.checks, expected);
    assert_eq!(list_events()?, [restored]); assert_eq!(get_event_meta_read_only(restored.to_string())?.notes.as_deref(), Some("復元用のメモ"));
    assert_eq!(std::fs::read(restore_path)?, original_zip); assert!(backup_path.is_file());
    assert!(!event_dir("UiOwned").exists()); assert!(!event_dir("UiOther").exists()); assert!(lock_pending_data_restore()?.is_none());
    let mut settings_zip = None;
    if full_settings {
        let value = if verify_consumers { native_ui_consumer_settings()? } else { native_ui_device_settings()? }; let observed = report.device_settings.as_ref().ok_or("端末設定のBrowser報告がありません")?;
        assert_eq!(observed["backup"], serde_json::to_value(&value.backup)?); assert_eq!(observed["restored"], serde_json::to_value(&value.restore)?); assert_eq!(observed["reloaded"], serde_json::to_value(&value.restore)?);
        assert_eq!(observed["unrelated_storage"], "復元対象外の日本語と\"引用符\"");
        if verify_data_rename_failure {
            let failure = &observed["data_rename_failure"]; let error = format!("現在のDataを安全な位置へ退避できませんでした: {}", std::io::Error::from_raw_os_error(32));
            assert_eq!(failure["message"], format!("バックアップを復元できませんでした。{error}")); assert_eq!(failure["sdk_failure"]["error"], error);
            assert_eq!(failure["sdk_failure"]["command"], "commit_prepared_data_backup_restore"); assert_eq!(failure["events"], serde_json::json!(["UiOther", "UiOwned"]));
            assert_eq!(failure["meta"]["notes"], "画面から保存したメモ\n引用符\"保持\""); assert_eq!(failure["current_event"], "UiOwned"); assert!(failure["current_session"].is_null());
            assert_eq!(failure["settings"], serde_json::to_value(&value.backup)?); assert_eq!(failure["sql_rows"], serde_json::json!([{ "value": "画面から保存したメモ\n引用符\"保持\"" }]));
            for key in ["old_db_reopened", "notice_closed", "actual_filesystem_fault"] { assert_eq!(failure[key], true); } assert_eq!(failure["synthetic_storage_fault"], false); assert_eq!(observed["data_rename_retry_same_zip"], true);
            let observations = observed["data_rename_observations"].as_array().ok_or("Data共有違反の観測がありません")?;
            assert_eq!(observations.iter().map(|item| item["stage"].as_str().unwrap()).collect::<Vec<_>>(), ["prepared", "before-commit", "after-commit", "cancel-after-failure", "ui-recovered", "release", "retry-prepared", "retry-before-commit", "retry-after-commit"]);
            assert_eq!(observations[1]["windows_sharing_error"], 32); assert_eq!(failure["sdk_failure"]["restore_token"], observations[0]["pending_token"]);
            assert_ne!(observations[0]["pending_token"], observations[6]["pending_token"]); assert!(observations[2]["pending_token"].is_null() && observations[8]["pending_token"].is_null());
            assert_eq!(observations[4]["handle_active"], true); assert_eq!(observations[5]["handle_active"], false);
        }
        if verify_invalid_backups {
            let rejections = observed["invalid_backups"].as_array().ok_or("不正な復元入力の報告がありません")?; assert_eq!(rejections.len(), 2);
            for (index, error) in ["指定したファイルは有効なStargazerバックアップZIPではありません", "バックアップのmanifestを読み取れませんでした"].iter().enumerate() {
                let rejection = &rejections[index]; assert_eq!(rejection["message"], format!("バックアップを復元できませんでした。{error}"));
                assert_eq!(rejection["sdk_failure"], serde_json::json!({ "command": "prepare_data_backup_restore", "source_path": invalid_inputs[index].0.display().to_string(), "error": error }));
                assert_eq!(rejection["events"], serde_json::json!(["UiOther", "UiOwned"])); assert_eq!(rejection["current_event"], "UiOwned"); assert!(rejection["current_session"].is_null());
                assert_eq!(rejection["settings"], serde_json::to_value(&value.backup)?); assert_eq!(rejection["theme"], "dark"); assert_eq!(rejection["notice_closed"], true);
            }
            assert_eq!(rejections[0]["all_storage"], rejections[1]["all_storage"]); assert_eq!(rejections[0]["meta"], rejections[1]["meta"]);
        }
        if verify_storage_failure {
            let failure = &observed["storage_failure"]; let backup = serde_json::to_value(&value.backup)?;
            assert!(failure["message"].as_str().is_some_and(|message| message.starts_with("バックアップを復元できませんでした。端末設定を保存用に開けませんでした:")));
            assert_eq!(failure["settings"], backup);
            assert_eq!(failure["events"], serde_json::json!(["UiOther", "UiOwned"])); assert_eq!(failure["data_notes"], "画面から保存したメモ\n引用符\"保持\""); assert_eq!(failure["current_event"], "UiOwned");
            let rows = serde_json::json!([{ "value": "画面から保存したメモ\n引用符\"保持\"" }]); assert_eq!(failure["sql_rows"], rows); assert_eq!(observed["failure_reloaded_sql_rows"], rows);
            assert!(failure["current_session"].is_null()); assert_eq!(failure["actual_filesystem_fault"], true); assert_eq!(failure["production_result_replaced"], false);
            assert_eq!(failure["browser_write_attempts"], 0); assert_eq!(failure["all_storage"], failure["all_storage_before"]);
            let observations = observed["settings_fault_observations"].as_array().ok_or("実設定DB故障の観測がありません")?;
            let restore_lock = observations.iter().find(|item| item["stage"] == "restore-lock").ok_or("実設定DBをlockしていません")?;
            assert_eq!(restore_lock["windows_sharing_error"], 32);
            assert!(observations.iter().any(|item| item["stage"] == "restore-rejected" && item["data_and_archives_preserved_before_reopen"] == true));
            assert!(observations.iter().any(|item| item["stage"] == "restore-release" && item["handle_active"] == false));
            if verify_storage_read_failure {
                let acquisition = &observed["backup_read_failure"];
                assert!(acquisition["message"].as_str().is_some_and(|message| message.starts_with("バックアップを作成できませんでした。保存済み端末設定を開けませんでした:")));
                assert_eq!(acquisition["events"], serde_json::json!(["UiOther", "UiOwned"])); assert_eq!(acquisition["settings"], backup); assert_eq!(acquisition["current_event"], "UiOwned"); assert!(acquisition["current_session"].is_null());
                assert_eq!(acquisition["actual_filesystem_fault"], true); assert_eq!(acquisition["notice_closed"], true);
                assert!(observations.iter().any(|item| item["stage"] == "backup-lock" && item["windows_sharing_error"] == 32));
                assert!(observations.iter().any(|item| item["stage"] == "backup-release" && item["data_and_archives_preserved_before_reopen"] == true));
            }
            assert_eq!(observed["failure_reloaded"], backup); assert_eq!(observed["before_retry"], backup);
        }
        assert_eq!(get_device_settings()?, value.restore);
        if verify_storage_record_quota_failure {
            let quota = &observed["browser_quota"]; assert_eq!(quota["actual_quota_exhausted"], true); assert_eq!(quota["native_restore_completed"], true);
            assert!(quota["quota_fill_characters"].as_u64().is_some_and(|value| value > 0));
        }
        let bytes = std::fs::read(&backup_path)?; let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes))?; let mut manifest_bytes = Vec::new();
        archive.by_name("stargazer-backup.json")?.read_to_end(&mut manifest_bytes)?; let manifest: serde_json::Value = serde_json::from_slice(&manifest_bytes)?;
        assert_eq!(manifest["settings"], observed["backup"]); assert_eq!(manifest["events"], serde_json::json!(["UiOther", "UiOwned"]));
        drop(archive); settings_zip = Some(bytes);
    }
    if verify_consumers {
        let observed = report.device_settings.as_ref().ok_or("復元設定の利用報告がありません")?; let timestamp = observed["consumer_session"].as_str().ok_or("取込sessionの報告がありません")?;
        assert_eq!(list_session_names_at(&event_dir(restored))?, [timestamp]); assert_eq!(observed["consumer_storage"], observed["restored"]);
        let restore_error = prepare_data_backup_restore(backup_path.display().to_string()).err().ok_or("作業session中の復元が拒否されません")?;
        assert_eq!(restore_error, "作業中の応募データがあります。応募管理の開始画面へ戻って現在の作業を終了してから、バックアップまたは復元を実行してください"); assert!(lock_pending_data_restore()?.is_none());
        {
            let database = event_dir(restored).join(timestamp).join("db/stargazer.db");
            let conn = Connection::open_with_flags(&database, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            assert_eq!(conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
            let mut rows = conn.prepare("SELECT name,x_id,vrc_url,preference_mode,is_guaranteed FROM applicants ORDER BY id")?;
            let applicants: Vec<_> = rows.query_map([], |row| Ok(serde_json::json!([row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?, row.get::<_, i64>(4)?])))?.collect::<Result<_, _>>()?;
            assert_eq!(applicants, [serde_json::json!(["復元後アリス", "restored_alice", "https://vrchat.com/home/user/usr_restored_a", "flat", 0]), serde_json::json!(["復元後ボブ", "restored_bob", "https://vrchat.com/home/user/usr_restored_b", "flat", 0])]);
            let mut rows = conn.prepare("SELECT applicant_id,preference_order,cast_name,cast_id FROM applicant_casts ORDER BY id")?;
            let preferences: Vec<_> = rows.query_map([], |row| Ok(serde_json::json!([row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?, row.get::<_, i64>(3)?])))?.collect::<Result<_, _>>()?;
            assert_eq!(preferences, [serde_json::json!([1, 0, "Alpha", 1]), serde_json::json!([1, 1, "Beta", 2]), serde_json::json!([2, 0, "Beta", 2])]);
            let mut rows = conn.prepare("SELECT applicant_id,field_key,field_value FROM applicant_extra ORDER BY id")?;
            let extra: Vec<_> = rows.query_map([], |row| Ok(serde_json::json!([row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?])))?.collect::<Result<_, _>>()?;
            assert_eq!(extra, [serde_json::json!([1, "追加情報 日本語", "日本語\n一行目"]), serde_json::json!([1, "引用\"符\n次行", "引用\"保持\""]), serde_json::json!([2, "追加情報 日本語", "補足"]), serde_json::json!([2, "引用\"符\n次行", "二行目"])]);
            assert_eq!(conn.query_row("SELECT count(*) FROM lottery_results", [], |row| row.get::<_, i64>(0))?, 0);
            let wal = database.with_extension("db-wal"); let wal_bytes = if wal.is_file() { Some(std::fs::read(wal)?) } else { None };
            native_browser_archive("stargazer-native-picker-consumers-sql-evidence.json", &serde_json::json!({ "timestamp": timestamp, "applicants": applicants, "preferences": preferences, "extra": extra, "integrity": "ok",
                "database_bytes": std::fs::read(database)?, "wal_bytes": wal_bytes, "active_session_restore_error": restore_error, "verification_complete": false }))?;
        }
        // 実取込の保存証拠を残してから専用sessionを終了し、既存のbackup再検証へ進む。
        discard_session(restored.to_string(), timestamp.to_string())?; assert!(list_session_names_at(&event_dir(restored))?.is_empty());
    } else { assert!(list_session_names_at(&event_dir(restored))?.is_empty()); }
    let prepared = prepare_data_backup_restore(backup_path.display().to_string())?;
    let staging = lock_pending_data_restore()?.as_ref().ok_or("画面backupの検証用Dataがありません")?.staging_data_root.clone();
    let conn = Connection::open(staging.join("UiOwned/shared/db/stargazer.db"))?;
    assert_eq!(conn.query_row("SELECT value FROM meta WHERE key = 'notes'", [], |row| row.get::<_, String>(0))?, "画面から保存したメモ\n引用符\"保持\""); drop(conn);
    cancel_prepared_data_backup_restore(prepared.restore_token)?; assert!(!staging.exists());
    if full_settings { native_browser_archive(&format!("{}-ui-evidence.json", settings_case.evidence_prefix()), &serde_json::json!({ "checks": report.checks, "device_settings": report.device_settings,
        "backup_zip_bytes": settings_zip, "restore_zip_bytes": original_zip, "invalid_restore_inputs": invalid_inputs.iter().map(|(path, bytes)| serde_json::json!({ "path": path, "bytes": bytes })).collect::<Vec<_>>(), "original_zip_preserved": true, "backup_saved_notes_verified": true,
        "restored_data_verified": true, "actual_document_reload_verified": true, "dialog_result_replaced": headless_picker, "os_picker_verified": !headless_picker, "actual_frontend_main": true,
        "actual_backend_run": false, "physical_input_verified": false, "verification_complete": false }))?; }
    else if native_picker { native_browser_archive("stargazer-native-picker-ui-evidence.json", &serde_json::json!({ "checks": report.checks, "original_zip_preserved": true,
        "backup_saved_notes_verified": true, "restored_data_verified": true, "actual_document_reload_verified": true, "dialog_module_replaced": false,
        "actual_frontend_main": true, "actual_backend_run": false, "physical_input_verified": false, "verification_complete": false }))?; }
    Ok(())
}

#[test]
fn command_browser_ui_connects_actual_main_and_reloads_after_restore() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_connects_actual_main_and_reloads_after_restore", |directory, _| verify_native_ui_backup_restore(directory, false, NativeUiSettingsCase::Unset, false))
}

#[test]
fn command_browser_ui_native_picker_cancels_selects_and_reloads() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_cancels_selects_and_reloads", NativeUiSettingsCase::Unset)
}

#[test]
fn command_browser_ui_native_picker_all_settings_restore_and_reload() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_all_settings_restore_and_reload", NativeUiSettingsCase::Restored)
}

#[test]
fn command_browser_ui_native_picker_restored_mapping_import_and_display_columns() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_restored_mapping_import_and_display_columns", NativeUiSettingsCase::Consumers)
}

#[test]
fn command_browser_ui_native_picker_storage_failure_reloads_and_retries() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_storage_failure_reloads_and_retries", NativeUiSettingsCase::StorageWriteFailure)
}

#[test]
fn command_browser_ui_native_picker_storage_read_failure_preserves_and_retries() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_storage_read_failure_preserves_and_retries", NativeUiSettingsCase::StorageReadFailure)
}

#[test]
fn command_browser_ui_native_picker_storage_rollback_failure_reloads_and_retries() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_storage_rollback_failure_reloads_and_retries", NativeUiSettingsCase::StorageRollbackFailure)
}

#[test]
fn command_browser_ui_native_picker_browser_quota_does_not_block_native_settings_restore() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_browser_quota_does_not_block_native_settings_restore", NativeUiSettingsCase::StorageRecordQuotaFailure)
}

#[test]
fn command_browser_ui_native_picker_invalid_backups_preserve_data_and_retry() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_invalid_backups_preserve_data_and_retry", NativeUiSettingsCase::InvalidBackups)
}

#[test]
fn command_browser_ui_native_picker_data_rename_failure_preserves_and_retries() -> CommandTestResult {
    native_ui_picker_case("command_browser_ui_native_picker_data_rename_failure_preserves_and_retries", NativeUiSettingsCase::DataRenameFailure)
}

/// 停止中の実pickerを境界に、全Dataのdirectory・DB・WALと独立SQLの保存値を読む。SHMは一時的なロック状態のため除く。
fn native_ui_data_snapshot(directory: &TestDir, device_store_locked: bool) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    fn visit(root: &Path, path: &Path, files: &mut std::collections::BTreeMap<String, Vec<u8>>, directories: &mut Vec<String>, device_store_locked: bool) -> std::io::Result<()> {
        for entry in std::fs::read_dir(path)? {
            let entry = entry?; let path = entry.path(); let kind = entry.file_type()?; assert!(!kind.is_symlink());
            let name = path.strip_prefix(root).expect("Dataの外へ出ています").to_string_lossy().replace('\\', "/");
            if kind.is_dir() { directories.push(name); visit(root, &path, files, directories, device_store_locked)?; }
            else if !(name.ends_with(".db-shm") || device_store_locked && name == DEVICE_SETTINGS_DB_FILE) { assert!(kind.is_file()); files.insert(name, std::fs::read(path)?); }
        }
        Ok(())
    }
    let data = directory.0.join("Data"); let mut files = std::collections::BTreeMap::new(); let mut directories = Vec::new();
    let mut events = Vec::new();
    // 設定取得故障の設定DBと全Dataの保持は、fault observerがlock前後の全byteで照合する。
    // 親側の追加SQL接続で空WALを作り、故障fixtureの観測値を変えない。
    for &event in if device_store_locked { &[][..] } else { &["UiOther", "UiOwned"][..] } {
        let name = format!("{event}/shared/db/stargazer.db"); assert!(data.join(&name).is_file());
        let conn = Connection::open_with_flags(data.join(&name), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        assert_eq!(conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))?, "ok");
        let notes = conn.query_row("SELECT value FROM meta WHERE key='notes'", [], |row| row.get::<_, Option<String>>(0)).optional()?.flatten();
        if event == "UiOwned" { assert_eq!(notes.as_deref(), Some("画面から保存したメモ\n引用符\"保持\"")); }
        events.push(serde_json::json!({ "event": event, "notes": notes, "integrity": "ok" }));
    }
    // 読取接続も空のWALを作る場合があるため、SQL観測後の同じ時点でbyte列を収集する。
    visit(&data, &data, &mut files, &mut directories, device_store_locked)?; directories.sort();
    assert!(std::fs::read_dir(&directory.0)?.all(|entry| !entry.expect("所有rootを読めません").file_name().to_string_lossy().starts_with(".Data.restoring-")));
    Ok(serde_json::json!({ "directories": directories, "files": files, "events": events, "staging_absent": true, "excluded_transient_suffix": ".db-shm", "locked_device_store_verified_by_native_fault_observer": device_store_locked }))
}

/// 設定の転送・利用・保存故障を、同じ専用desktop・child・実dialogの手順へ接続する。
fn native_ui_picker_case(name: &str, settings_case: NativeUiSettingsCase) -> CommandTestResult {
    if std::env::var("STARGAZER_COMMAND_TEST_CHILD").ok().as_deref() == Some(name) {
        let root = PathBuf::from(std::env::var_os("STARGAZER_STARTUP_TEST_ROOT").ok_or("picker childの所有rootがありません")?); let resolved = root.canonicalize()?;
        assert_eq!(resolved.parent(), Some(std::env::temp_dir().canonicalize()?.as_path()));
        assert!(resolved.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with("stargazer-native-startup-picker-ui-")));
        assert_eq!(native_startup_desktop_name(unsafe { GetThreadDesktop(GetCurrentThreadId()) }), std::env::var("STARGAZER_STARTUP_TEST_DESKTOP")?);
        // このrootと最終削除は親が所有する。childは終了後の保存内容照合より先に削除しない。
        return native_owned_child_body(name, |directory, _| verify_native_ui_backup_restore(directory, true, settings_case, false));
    }
    let _lock = NATIVE_STARTUP_TEST_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let gui_lock_acquired = SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|time| time.as_nanos());
    let input = native_startup_input_desktop(); let mut directory = NativeStartupOwnedFixture::new(TestDir::new("native-startup-picker-ui"), true, gui_lock_acquired);
    let desktop = NativeStartupDesktop::new(&directory.0); let registry = NativeStartupRegistry::new(&directory.0)?; directory.record_registry(&registry);
    let child = NativeStartupProcess::start_with_args(&std::env::current_exe()?, &directory.0, &desktop, &registry, &format!("--exact tests::{name} --nocapture"), Some(name));
    directory.record_child(&child)?;
    let deadline = std::time::Instant::now() + Duration::from_secs(120); let mut operations = Vec::new(); let mut data_observations = Vec::new(); let mut restore_read_data_observations = Vec::new();
    let mut selections = vec![("backup-cancel", None), ("backup-select", Some("選択★ 保存先.zip")), ("restore-cancel", None), ("restore-select", Some("選択★ 復元元.zip"))];
    if matches!(settings_case, NativeUiSettingsCase::StorageWriteFailure | NativeUiSettingsCase::StorageReadFailure | NativeUiSettingsCase::StorageRollbackFailure | NativeUiSettingsCase::DataRenameFailure) { selections.push(("restore-retry-select", Some("選択★ 復元元.zip"))); }
    if settings_case == NativeUiSettingsCase::StorageReadFailure { selections.insert(1, ("backup-read-failure-select", Some("選択★ 保存先.zip"))); }
    if settings_case == NativeUiSettingsCase::InvalidBackups { selections.splice(3..3, [("restore-invalid-zip-select", Some("選択★ 不正ZIP.zip")), ("restore-invalid-manifest-select", Some("選択★ 不正manifest.zip"))]); }
    for (label, file) in selections {
        let dialog = native_ui_picker_dialog(&desktop, &child, label, deadline);
        if settings_case == NativeUiSettingsCase::StorageReadFailure && ["backup-read-failure-select", "backup-select"].contains(&label) {
            assert!(!directory.0.join("選択★ 保存先.zip").exists(), "設定取得故障でbackupを確定しています");
            let snapshot = native_ui_data_snapshot(&directory, true)?;
            if let Some(previous) = data_observations.first() { assert_eq!(previous, &snapshot, "設定取得故障後にDataが変化しています"); }
            data_observations.push(snapshot);
        }
        if matches!(settings_case, NativeUiSettingsCase::StorageReadFailure | NativeUiSettingsCase::StorageWriteFailure | NativeUiSettingsCase::StorageRollbackFailure) && ["restore-select", "restore-retry-select"].contains(&label) {
            let snapshot = native_ui_data_snapshot(&directory, false)?;
            if let Some(previous) = restore_read_data_observations.first() { assert_eq!(previous, &snapshot, "復元設定の取得故障・再読込後に旧Dataが変化しています"); }
            restore_read_data_observations.push(snapshot);
        }
        if settings_case == NativeUiSettingsCase::InvalidBackups && ["restore-invalid-zip-select", "restore-invalid-manifest-select", "restore-select"].contains(&label) {
            let snapshot = native_ui_data_snapshot(&directory, false)?;
            if let Some(previous) = data_observations.first() {
                if previous != &snapshot { native_browser_archive("stargazer-native-picker-invalid-backups-data-mismatch.json", &serde_json::json!({ "stage": label, "before": previous, "after": snapshot, "verification_complete": false }))?; }
                assert!(previous == &snapshot, "不正な復元入力の拒否後に永続Dataが変化しています");
            }
            data_observations.push(snapshot);
        }
        if let Some(file) = file { native_ui_picker_select(dialog, &directory.0.join(file), child.pid, if label.starts_with("backup-") { 1001 } else { 0x047c })?; }
        else {
            if label == "backup-cancel" { assert!(!directory.0.join("選択★ 保存先.zip").exists()); }
            assert_ne!(unsafe { PostMessageW(dialog, 0x10, 0, 0) }, 0);
        }
        operations.push(serde_json::json!({ "stage": label, "class": "#32770", "pid": child.pid, "selected_name": file }));
    }
    while child.running() { assert!(std::time::Instant::now() < deadline, "picker childが120秒以内に終了しません: {}", child.diagnostic()); std::thread::sleep(Duration::from_millis(20)); }
    assert_eq!(child.finish(), 0, "picker childの確認が失敗しました: {}", child.diagnostic()); drop(child);
    assert!(std::fs::read_to_string(directory.0.join("startup.child.log"))?.contains("test result: ok. 1 passed; 0 failed;"));
    assert!(directory.0.join("選択★ 保存先.zip").is_file()); assert!(directory.0.join("選択★ 復元元.zip").is_file());
    if settings_case == NativeUiSettingsCase::InvalidBackups {
        assert_eq!(data_observations.len(), 3);
        native_browser_archive("stargazer-native-picker-invalid-backups-data-evidence.json", &serde_json::json!({ "stages": ["before-invalid-zip", "after-invalid-zip", "after-invalid-manifest"], "snapshots": data_observations, "physical_input_verified": false, "verification_complete": false }))?;
    }
    if settings_case == NativeUiSettingsCase::StorageReadFailure {
        assert_eq!(data_observations.len(), 2);
        assert_eq!(restore_read_data_observations.len(), 2);
        native_browser_archive("stargazer-native-picker-storage-read-failure-data-evidence.json", &serde_json::json!({ "stages": ["before-backup-read-failure", "after-backup-read-failure"], "snapshots": data_observations, "restore_stages": ["before-restore-read-failure", "after-restore-read-failure-and-document-reload"], "restore_snapshots": restore_read_data_observations, "old_data_unchanged_after_restore_read_failure_and_reload": true, "backup_absent_before_retry": true, "physical_input_verified": false, "verification_complete": false }))?;
    }
    if matches!(settings_case, NativeUiSettingsCase::StorageWriteFailure | NativeUiSettingsCase::StorageRollbackFailure) {
        assert_eq!(restore_read_data_observations.len(), 2);
        native_browser_archive(&format!("{}-data-evidence.json", settings_case.evidence_prefix()), &serde_json::json!({ "restore_stages": ["before-restore-storage-write-failure", "after-failure-and-document-reload"], "restore_snapshots": restore_read_data_observations, "old_data_unchanged_after_restore_storage_failure_and_reload": true, "physical_input_verified": false, "verification_complete": false }))?;
    }
    let window_deadline = std::time::Instant::now() + Duration::from_secs(5);
    while !desktop.windows().is_empty() { assert!(std::time::Instant::now() < window_deadline, "pickerの所有Windowが残っています"); std::thread::sleep(Duration::from_millis(20)); }
    let registry_path = registry.path.clone(); registry.cleanup()?; drop(desktop); assert_eq!(native_startup_input_desktop(), input);
    native_browser_archive(&format!("{}-ownership-evidence.json", settings_case.evidence_prefix()), &serde_json::json!({ "operations": operations,
        "owned_root": directory.0, "owned_registry": registry_path, "input_desktop_unchanged": true,
        "owned_windows_closed": true, "physical_input_verified": false, "actual_backend_run": false, "verification_complete": false }))?;
    let cleanup = native_startup_remove_fixture(directory)?; assert_eq!(cleanup["removed"], true); Ok(())
}

/// UIのbusy表示を確認したcheckpointと、同じ専用desktop・child PIDのdialogを両方必須にする。
fn native_ui_picker_dialog(desktop: &NativeStartupDesktop, child: &NativeStartupProcess, label: &str, deadline: std::time::Instant) -> StartupHandle {
    loop {
        let ready = std::fs::read_to_string(&child.log).unwrap_or_default().lines().any(|line| {
            line.strip_prefix("専用Browser進捗: ").and_then(|json| serde_json::from_str::<serde_json::Value>(json).ok())
                .is_some_and(|value| value["progress"]["stage"] == "native-picker-ready" && value["progress"]["label"] == label)
        });
        let dialogs: Vec<_> = desktop.windows().into_iter().filter(|window| {
            let mut pid = 0; unsafe { GetWindowThreadProcessId(*window, &mut pid) }; let mut class = [0_u16; 512];
            let length = unsafe { GetClassNameW(*window, class.as_mut_ptr(), class.len() as i32) };
            pid == child.pid && String::from_utf16(&class[..length as usize]).ok().as_deref() == Some("#32770")
                && unsafe { IsWindowVisible(*window) } != 0 && !unsafe { GetDlgItem(*window, 2) }.is_null()
        }).collect();
        assert!(dialogs.len() <= 1, "pickerの所有dialogが複数あります");
        if ready && dialogs.len() == 1 { return dialogs[0]; }
        assert!(child.running() && std::time::Instant::now() < deadline, "pickerの表示・checkpointを確認できません: {label} {}", child.diagnostic());
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn native_ui_picker_select(dialog: StartupHandle, path: &Path, pid: u32, identifier: i32) -> CommandTestResult {
    unsafe extern "system" fn collect(window: StartupHandle, parameter: isize) -> i32 { unsafe { &mut *(parameter as *mut Vec<StartupHandle>) }.push(window); 1 }
    let mut descendants = Vec::new(); unsafe { EnumChildWindows(dialog, Some(collect), std::ptr::from_mut(&mut descendants) as isize) };
    let records: Vec<_> = descendants.iter().map(|window| {
        let mut class = [0_u16; 128]; let length = unsafe { GetClassNameW(*window, class.as_mut_ptr(), class.len() as i32) }; let mut owner = 0;
        unsafe { GetWindowThreadProcessId(*window, &mut owner) };
        let mut parent_class = [0_u16; 128]; let parent_length = unsafe { GetClassNameW(GetParent(*window), parent_class.as_mut_ptr(), parent_class.len() as i32) };
        serde_json::json!({ "handle": format!("{:#x}", *window as usize), "identifier": unsafe { GetDlgCtrlID(*window) }, "class": String::from_utf16_lossy(&class[..length as usize]),
            "parent_class": String::from_utf16_lossy(&parent_class[..parent_length as usize]), "pid": owner })
    }).collect();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos();
    native_browser_archive(&format!("stargazer-native-picker-controls-{pid}-{nonce}.json"), &serde_json::json!({ "file_name": path.file_name().and_then(|name| name.to_str()), "controls": records }))?;
    // 実dialogの記録に従い、保存のID1001と読込のSDK cmb13をclass・親classでも一意に照合する。
    let edits: Vec<_> = descendants.into_iter().filter(|window| {
        let mut class = [0_u16; 64]; let length = unsafe { GetClassNameW(*window, class.as_mut_ptr(), class.len() as i32) };
        let mut parent_class = [0_u16; 64]; let parent_length = unsafe { GetClassNameW(GetParent(*window), parent_class.as_mut_ptr(), parent_class.len() as i32) };
        (unsafe { GetDlgCtrlID(*window) }) == identifier && String::from_utf16(&class[..length as usize]).ok().as_deref() == Some("Edit")
            && String::from_utf16(&parent_class[..parent_length as usize]).ok().as_deref() == Some("ComboBox")
    }).collect(); assert_eq!(edits.len(), 1);
    let mut owner = 0; unsafe { GetWindowThreadProcessId(edits[0], &mut owner) }; assert_eq!(owner, pid);
    let value = format!("\"{}\"", path.display()); let mut received = 0;
    // 表示値だけを変えるWM_SETTEXTでは保存dialogの選択値へ反映されないため、実Editへ文字入力を届ける。
    assert_ne!(unsafe { SendMessageTimeoutW(edits[0], 0x00b1, 0, -1, 2, 1000, &mut received) }, 0);
    for character in std::iter::once(8_u16).chain(value.encode_utf16()) {
        assert_ne!(unsafe { SendMessageTimeoutW(edits[0], 0x0102, usize::from(character), 1, 2, 1000, &mut received) }, 0);
    }
    let mut buffer = [0_u16; 512]; let mut length = 0;
    assert_ne!(unsafe { SendMessageTimeoutW(edits[0], 0x0d, buffer.len(), buffer.as_mut_ptr() as isize, 2, 1000, &mut length) }, 0);
    assert!(length < buffer.len()); assert_eq!(String::from_utf16(&buffer[..length])?, value);
    let button = unsafe { GetDlgItem(dialog, 1) }; assert!(!button.is_null()); unsafe { GetWindowThreadProcessId(button, &mut owner) }; assert_eq!(owner, pid);
    assert_ne!(unsafe { PostMessageW(button, 0x00f5, 0, 0) }, 0); Ok(())
}

#[derive(serde::Serialize)]
struct NativeWorkflowInputs { event_name: String, file_name: String, file_text: String, alpha_id: i64, beta_id: i64, inject_failures: bool, worker_lifecycle: bool, worker_deadline: bool, worker_context: bool, worker_unmount: bool }

#[derive(serde::Serialize)]
struct NativeManagementInputs { event_name: String, alpha_id: i64, beta_id: i64 }

#[test]
fn command_browser_ui_connects_actual_cast_ng_and_attendance() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_connects_actual_cast_ng_and_attendance", |directory, _| {
        let event = "UiManagement"; create_event(event.to_string())?;
        let alpha_id = insert_cast_atomic(event.to_string(), cast_input("Alpha"))?;
        let beta_id = insert_cast_atomic(event.to_string(), cast_input("Beta"))?;
        let report = native_repository_browser(directory, NativeManagementInputs { event_name: event.to_string(), alpha_id, beta_id }, "management")?;
        assert_eq!(report.checks, ["actual-cast-create-failure-and-retry", "actual-cast-details-and-reopen", "actual-ng-insert-failure-and-case-insensitive-duplicate",
            "actual-caution-candidate-failure-register-and-unregister", "actual-attendance-presence-failure-and-retry", "actual-attendance-record-rollback-and-overwrite", "actual-cast-delete-cascade-confirmation"]);
        let (_, conn) = open_event_shared_db(event)?;
        let mut statement = conn.prepare("SELECT id, name, is_attend FROM casts ORDER BY id")?;
        let casts = statement.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?)))?.collect::<Result<Vec<_>, _>>()?;
        assert_eq!(casts, [(alpha_id, "Alpha".to_string(), 0), (beta_id, "Beta".to_string(), 0)]);
        assert_eq!(conn.query_row("SELECT count(*) FROM cast_ng_entries WHERE cast_id = ?1 AND username = '日本語ユーザー' AND userid = 'shared_user'", [beta_id], |row| row.get::<_, i64>(0))?, 1);
        for table in ["cast_urls", "cast_aliases", "caution_users", "saved_results"] { assert_eq!(conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| row.get::<_, i64>(0))?, 0); }
        assert_eq!(conn.query_row("SELECT count(*) FROM cast_attendance WHERE cast_id = ?1 AND recorded_at = '2026-10-08'", [beta_id], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(conn.query_row("SELECT count(*) FROM cast_attendance", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(conn.query_row("SELECT count(*) FROM attendance_record_dates WHERE recorded_at IN ('2026-10-08', '2026-10-09')", [], |row| row.get::<_, i64>(0))?, 2);
        assert_eq!(conn.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'trigger' AND name LIKE 'probe_fail_%'", [], |row| row.get::<_, i64>(0))?, 0);
        assert!(list_session_names_at(&event_dir(event))?.is_empty()); assert_eq!(list_events()?, [event]);
        if let Some(path) = std::env::var_os("STARGAZER_MANAGEMENT_TEST_RECEIPT_PATH") {
            let path = PathBuf::from(path); let boundary = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().find(|dir| dir.join(".AgentWorkSpace/checks").is_dir()).ok_or("software rootがありません")?.join(".AgentWorkSpace/checks").canonicalize()?;
            assert_eq!(path.file_name().and_then(|name| name.to_str()), Some("stargazer-native-management-evidence.json")); assert!(path.parent().ok_or("成果物の親がありません")?.canonicalize()?.starts_with(boundary)); assert!(!path.exists());
            let evidence = serde_json::json!({ "checks": report.checks, "actual_main": true, "actual_ipc_and_sqlite": true, "cast_details_reopened": true,
                "failed_insert_preserved_all_business_rows_and_sequences": true, "ng_duplicate_rejected": true, "caution_unregister_kept_cast_ng": true,
                "presence_failure_restored_ui_and_database": true, "attendance_overwrite_failure_rolled_back": true, "zero_attendance_date_kept": true,
                "cast_delete_cascade_verified": true, "final_casts": casts, "final_attendance_cast_id": beta_id, "final_record_dates": ["2026-10-08", "2026-10-09"],
                "physical_input_verified": false, "os_picker_verified": false, "production_run_verified": false, "distribution_entry_verified": false });
            std::fs::write(path, serde_json::to_vec_pretty(&evidence)?)?;
        }
        Ok(())
    })
}

fn native_workflow_inputs(directory: &TestDir, event: &str, inject_failures: bool) -> Result<NativeWorkflowInputs, Box<dyn std::error::Error>> {
    create_event(event.to_string())?;
    let mut alpha = cast_input("Alpha"); alpha.ng_entries.push(NgUserInput { username: None, account_id: Some("ui_bob".to_string()), notes: None });
    let mut beta = cast_input("Beta"); beta.ng_entries.push(NgUserInput { username: None, account_id: Some("ui_alice".to_string()), notes: None });
    let alpha_id = insert_cast_atomic(event.to_string(), alpha)?; let beta_id = insert_cast_atomic(event.to_string(), beta)?;
    let file_name = "workflow.tsv"; let source = directory.0.join(file_name);
    let original = "名前\tX ID\t第1希望\t追加情報\n日本語アリス\tui_alice\tAlpha\t\"一行目\n引用符\"\"保持\"\"\"\n日本語ボブ\tui_bob\tBeta\t補足\n";
    std::fs::write(&source, original.as_bytes())?;
    if inject_failures {
        let (_, conn) = open_event_shared_db(event)?;
        conn.execute_batch("CREATE TRIGGER probe_fail_matching_save BEFORE INSERT ON saved_results WHEN NEW.result_type = 'matching' AND NEW.matching_type_code = 'M002' BEGIN SELECT RAISE(ABORT, 'probe_matching_save'); END;
            CREATE TRIGGER probe_fail_lottery_save BEFORE INSERT ON saved_results WHEN NEW.result_type = 'lottery' BEGIN SELECT RAISE(ABORT, 'probe_lottery_save'); END;")?;
    }
    Ok(NativeWorkflowInputs { event_name: event.to_string(), file_name: file_name.to_string(), file_text: std::fs::read_to_string(source)?, alpha_id, beta_id, inject_failures, worker_lifecycle: false, worker_deadline: false, worker_context: false, worker_unmount: false })
}

fn verify_native_workflow(directory: &TestDir, input: &NativeWorkflowInputs) -> CommandTestResult {
    let event = &input.event_name;
    assert_eq!(std::fs::read(directory.0.join(&input.file_name))?, input.file_text.as_bytes()); assert_eq!(list_events()?, [event.as_str()]);
    assert!(list_session_names_at(&event_dir(event))?.is_empty());
    let (_, conn) = open_event_shared_db(event)?;
    assert_eq!(conn.query_row("SELECT count(*) FROM saved_results", [], |row| row.get::<_, i64>(0))?, 4);
    assert_eq!(conn.query_row("SELECT count(DISTINCT source_session_token) FROM saved_results", [], |row| row.get::<_, i64>(0))?, 4);
    assert_eq!(conn.query_row("SELECT count(*) FROM saved_results WHERE result_type = 'lottery' AND matching_type_code = 'M000' AND lottery_count = 2 AND guaranteed_count = 0 AND winner_count = 2", [], |row| row.get::<_, i64>(0))?, 1);
    let matching = list_event_saved_matching_results(event.to_string())?;
    assert_eq!(matching.iter().map(|item| item.matching_type_code.as_str()).collect::<Vec<_>>(), ["M003", "M002", "M001"]);
    assert!(matching.iter().all(|item| item.winner_count == 2)); assert_eq!(list_event_saved_lottery_results(event.to_string())?.len(), 1);
    assert_eq!(conn.query_row("SELECT count(*) FROM casts", [], |row| row.get::<_, i64>(0))?, 2);
    assert_eq!(conn.query_row("SELECT count(*) FROM cast_ng_entries", [], |row| row.get::<_, i64>(0))?, 2);
    assert_eq!(conn.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'trigger' AND name LIKE 'probe_fail_%'", [], |row| row.get::<_, i64>(0))?, 0); Ok(())
}

#[test]
fn command_browser_ui_connects_actual_import_lottery_worker_and_history() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_connects_actual_import_lottery_worker_and_history", |directory, _| {
        let input = native_workflow_inputs(directory, "UiWorkflow", false)?;
        let report = native_repository_browser(directory, &input, "workflow")?;
        assert_eq!(report.checks, ["actual-import-and-lottery-M001", "actual-worker-save-and-history-M001", "actual-import-and-lottery-M002", "actual-worker-save-and-history-M002",
            "actual-import-and-lottery-M003", "actual-worker-save-and-history-M003", "actual-import-and-lottery-M000", "actual-lottery-save-and-restore"]);
        verify_native_workflow(directory, &input)
    })
}

#[test]
fn command_browser_ui_storage_failures_preserve_results_and_retry() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_storage_failures_preserve_results_and_retry", |directory, _| {
        let input = native_workflow_inputs(directory, "UiFailure", true)?;
        let report = native_repository_browser(directory, &input, "workflow")?;
        assert_eq!(report.checks, ["actual-import-and-lottery-M001", "actual-worker-save-and-history-M001", "actual-import-and-lottery-M002",
            "actual-lottery-replace-failure-preserves-and-retries", "actual-matching-save-failure-preserves-unsaved-result", "actual-worker-save-and-history-M002",
            "actual-import-and-lottery-M003", "actual-worker-save-and-history-M003", "actual-import-and-lottery-M000",
            "actual-lottery-save-failure-preserves-unsaved-result", "actual-lottery-save-and-restore"]);
        verify_native_workflow(directory, &input)
    })
}

/// 故障と実時間の期限を別Browserで検証し、独立した保存内容・再試行の期待条件を共有する。
fn verify_native_worker_recovery(directory: &TestDir, deadline: bool) -> CommandTestResult {
    let mut input = native_workflow_inputs(directory, if deadline { "UiWorkerDeadline" } else { "UiWorker" }, false)?;
    input.worker_lifecycle = !deadline; input.worker_deadline = deadline;
    let report = native_repository_browser(directory, &input, "workflow")?;
    let expected = if deadline { vec!["actual-import-and-lottery-M001", "actual-worker-30-second-deadline-and-retry", "actual-worker-deadline-recovered-save-and-history"] }
        else { vec!["actual-import-and-lottery-M001", "actual-worker-cancel-preserves-data", "controlled-old-worker-reply-does-not-replace-new-result",
        "actual-worker-worker-error-and-retry", "actual-worker-asset-error-and-retry", "actual-worker-clone-error-and-retry",
        "actual-worker-recovered-save-and-history"] };
    assert_eq!(report.checks, expected);
    let evidence = report.worker.ok_or("実Workerの観測記録がありません")?;
    for key in ["same_session_preserved", "shared_rows_preserved", "recovered_snapshot_verified", "response_delivery_controlled"] { assert_eq!(evidence[key], true); }
    for key in ["natural_post_termination_delivery_verified", "active_computation_abort_verified", "unmount_verified"] { assert_eq!(evidence[key], false); }
    let observations = evidence["observations"].as_array().ok_or("実Workerの観測一覧がありません")?;
    let modes = if deadline { vec!["hold", "normal"] } else { vec!["hold", "hold", "worker-error", "normal", "asset-error", "normal", "clone-error", "normal", "normal"] };
    assert_eq!(observations.len(), modes.len());
    let deadlines = evidence["deadlines"].as_array().ok_or("本体timerの生成・解除記録がありません")?; assert_eq!(deadlines.len(), modes.len());
    for row in deadlines { assert_eq!(row["milliseconds"], 30000); assert_eq!(row["clearCalls"], 1); assert!(row["id"].as_u64().is_some()); }
    for (row, mode) in observations.iter().zip(modes) {
        assert_eq!(row["mode"], mode); assert_eq!(row["post_calls"], 1); assert_eq!(row["terminate_calls"], 1);
        assert_eq!(row["actual_asset_same"], mode != "asset-error");
        if mode == "asset-error" { assert_eq!(row["asset"], "__probe_missing_matching_worker__.js"); }
    }
    assert_eq!(observations[0]["relayed_replies"], 1);
    if deadline {
        let elapsed = observations[0]["elapsed_ms"].as_f64().ok_or("本体30秒timerの実測値がありません")?; assert!((29900.0..35000.0).contains(&elapsed));
    } else {
        assert_eq!(observations[1]["relayed_replies"], 1); assert_eq!(observations[2]["message_type"], "error");
        assert_eq!(observations[4]["native_errors"], 1); assert_eq!(observations[6]["clone_error_name"], "DataCloneError");
    }
    assert_eq!(std::fs::read(directory.0.join(&input.file_name))?, input.file_text.as_bytes()); assert_eq!(list_events()?, [input.event_name.as_str()]);
    assert!(list_session_names_at(&event_dir(&input.event_name))?.is_empty());
    let (_, conn) = open_event_shared_db(&input.event_name)?;
    assert_eq!(conn.query_row("SELECT count(*) FROM saved_results", [], |row| row.get::<_, i64>(0))?, 1);
    let saved = list_event_saved_matching_results(input.event_name)?;
    assert_eq!(saved.len(), 1); assert_eq!(saved[0].matching_type_code, "M001"); assert_eq!(saved[0].winner_count, 2);
    assert_eq!(conn.query_row("SELECT count(*) FROM casts", [], |row| row.get::<_, i64>(0))?, 2);
    assert_eq!(conn.query_row("SELECT count(*) FROM cast_ng_entries", [], |row| row.get::<_, i64>(0))?, 2);
    let receipt = if deadline { "STARGAZER_WORKER_DEADLINE_TEST_RECEIPT_PATH" } else { "STARGAZER_WORKER_TEST_RECEIPT_PATH" };
    if let Some(path) = std::env::var_os(receipt) { std::fs::write(path, serde_json::to_vec_pretty(&evidence)?)?; }
    Ok(())
}

#[test]
fn command_browser_ui_worker_failures_preserve_session_and_retry() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_worker_failures_preserve_session_and_retry", |directory, _| verify_native_worker_recovery(directory, false))
}

#[test]
fn command_browser_ui_worker_deadline_preserves_session_and_retry() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_worker_deadline_preserves_session_and_retry", |directory, _| verify_native_worker_recovery(directory, true))
}

#[test]
fn command_browser_ui_worker_context_changes_reject_results_and_retry() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_worker_context_changes_reject_results_and_retry", |directory, _| {
        let mut input = native_workflow_inputs(directory, "UiWorkerContext", false)?; input.worker_context = true;
        let report = native_repository_browser(directory, &input, "workflow")?;
        assert_eq!(report.checks, ["actual-context-import-and-lottery-M001", "actual-preflight-sql-read-failure-and-retry",
            "actual-session-write-rejects-old-worker-result-and-retry", "actual-event-write-rejects-old-worker-result-and-retry",
            "actual-cancel-navigation-remount-rejects-old-reply", "actual-context-recovered-save-and-history"]);
        let evidence = report.worker_context.ok_or("実WorkerのDB競合記録がありません")?;
        for key in ["preflight_fault_recovered", "session_write_rejected", "event_write_rejected", "cancel_then_navigation_verified", "same_session_preserved", "shared_rows_restored", "recovered_snapshot_verified", "response_delivery_controlled"] { assert_eq!(evidence[key], true); }
        for key in ["natural_post_termination_delivery_verified", "active_computation_abort_verified", "unmount_during_active_request_verified"] { assert_eq!(evidence[key], false); }
        let rows = evidence["observations"].as_array().ok_or("実Workerの競合観測一覧がありません")?;
        let modes = ["normal", "hold", "normal", "hold", "normal", "hold", "normal"]; assert_eq!(rows.len(), modes.len());
        for (index, (row, mode)) in rows.iter().zip(modes).enumerate() {
            assert_eq!(row["mode"], mode); assert_eq!(row["post_calls"], 1); assert_eq!(row["terminate_calls"], 1); assert_eq!(row["actual_asset_same"], true);
            assert_eq!(row["message_type"], "complete"); assert_eq!(row["native_messages"], 1); assert_eq!(row["native_errors"], 0);
            assert_eq!(row["relayed_replies"], i64::from([1, 3, 5].contains(&index)));
        }
        assert_eq!(std::fs::read(directory.0.join(&input.file_name))?, input.file_text.as_bytes()); assert_eq!(list_events()?, [input.event_name.as_str()]);
        assert!(list_session_names_at(&event_dir(&input.event_name))?.is_empty());
        let (_, conn) = open_event_shared_db(&input.event_name)?;
        assert_eq!(conn.query_row("SELECT count(*) FROM saved_results", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(conn.query_row("SELECT count(*) FROM casts WHERE memo IS NOT NULL", [], |row| row.get::<_, i64>(0))?, 0);
        assert_eq!(conn.query_row("SELECT count(*) FROM casts", [], |row| row.get::<_, i64>(0))?, 2);
        assert_eq!(conn.query_row("SELECT count(*) FROM cast_ng_entries", [], |row| row.get::<_, i64>(0))?, 2);
        let saved = list_event_saved_matching_results(input.event_name)?; assert_eq!(saved.len(), 1); assert_eq!(saved[0].matching_type_code, "M001"); assert_eq!(saved[0].winner_count, 2);
        if let Some(path) = std::env::var_os("STARGAZER_WORKER_CONTEXT_TEST_RECEIPT_PATH") { std::fs::write(path, serde_json::to_vec_pretty(&evidence)?)?; }
        Ok(())
    })
}

#[test]
fn command_browser_ui_active_worker_unmount_preserves_session_and_retry() -> CommandTestResult {
    native_owned_ipc_command_test("command_browser_ui_active_worker_unmount_preserves_session_and_retry", |directory, _| {
        let mut input = native_workflow_inputs(directory, "UiWorkerUnmount", false)?; input.worker_unmount = true;
        let report = native_repository_browser(directory, &input, "worker-lifetime")?;
        assert_eq!(report.checks, ["actual-unmount-import-and-lottery-M001", "actual-active-request-unmount-stops-worker-and-deadline",
            "actual-active-unmount-remount-rejects-old-reply", "actual-unmount-normal-retry-save-and-history"]);
        let evidence = report.worker_unmount.ok_or("実Workerの画面解除記録がありません")?;
        for key in ["active_request_unmount_verified", "provider_preserved", "same_session_preserved", "session_rows_preserved", "shared_rows_preserved",
            "old_reply_rejected_during_new_request", "recovered_snapshot_verified", "parent_unmount_controlled", "response_delivery_controlled"] { assert_eq!(evidence[key], true); }
        for key in ["natural_post_termination_delivery_verified", "active_computation_abort_verified", "whole_app_root_unmount_verified"] { assert_eq!(evidence[key], false); }
        let rows = evidence["observations"].as_array().ok_or("解除検証の実Worker一覧がありません")?; assert_eq!(rows.len(), 3);
        for (index, (row, mode)) in rows.iter().zip(["hold", "hold", "normal"]).enumerate() {
            assert_eq!(row["mode"], mode); assert_eq!(row["post_calls"], 1); assert_eq!(row["terminate_calls"], 1); assert_eq!(row["actual_asset_same"], true);
            assert_eq!(row["native_messages"], 1); assert_eq!(row["native_errors"], 0); assert_eq!(row["message_type"], "complete"); assert_eq!(row["relayed_replies"], i64::from(index < 2));
        }
        let deadlines = evidence["deadlines"].as_array().ok_or("解除検証の本体timer一覧がありません")?; assert_eq!(deadlines.len(), 3);
        for deadline in deadlines { assert_eq!(deadline["milliseconds"], 30000); assert_eq!(deadline["clearCalls"], 1); assert!(deadline["id"].as_u64().is_some()); }
        assert_eq!(std::fs::read(directory.0.join(&input.file_name))?, input.file_text.as_bytes()); assert_eq!(list_events()?, [input.event_name.as_str()]);
        assert!(list_session_names_at(&event_dir(&input.event_name))?.is_empty());
        let (_, conn) = open_event_shared_db(&input.event_name)?;
        assert_eq!(conn.query_row("SELECT count(*) FROM saved_results", [], |row| row.get::<_, i64>(0))?, 1);
        assert_eq!(conn.query_row("SELECT count(*) FROM casts", [], |row| row.get::<_, i64>(0))?, 2);
        assert_eq!(conn.query_row("SELECT count(*) FROM cast_ng_entries", [], |row| row.get::<_, i64>(0))?, 2);
        let saved = list_event_saved_matching_results(input.event_name)?; assert_eq!(saved.len(), 1); assert_eq!(saved[0].matching_type_code, "M001"); assert_eq!(saved[0].winner_count, 2);
        if let Some(path) = std::env::var_os("STARGAZER_WORKER_UNMOUNT_TEST_RECEIPT_PATH") { std::fs::write(path, serde_json::to_vec_pretty(&evidence)?)?; }
        Ok(())
    })
}

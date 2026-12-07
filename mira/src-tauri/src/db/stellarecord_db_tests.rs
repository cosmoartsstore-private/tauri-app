use super::*;

struct TestRegGuard {
    subkey: String,
}

impl TestRegGuard {
    fn create(suffix: &str) -> (Self, RegKey) {
        let subkey = format!(r"Software\CosmoArtsStore\_Test_Mira_{}_{}", std::process::id(), suffix);
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu.create_subkey(&subkey).unwrap();
        (Self { subkey }, key)
    }
}

impl Drop for TestRegGuard {
    fn drop(&mut self) {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let _ = hkcu.delete_subkey_all(&self.subkey);
    }
}

#[test]
fn connect_readonly_allows_select_and_blocks_writes() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("does_not_exist.db");
    assert!(connect_readonly(&missing.to_string_lossy()).is_none());

    let db_path = dir.path().join("stellarecord.db");
    {
        let writer = Connection::open(&db_path).unwrap();
        writer.execute_batch("CREATE TABLE sample (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO sample VALUES (1, 'ok');").unwrap();
    }

    let ro = connect_readonly(&db_path.to_string_lossy()).unwrap();
    let label: String = ro.query_row("SELECT label FROM sample WHERE id = 1", [], |r| r.get(0)).unwrap();
    assert_eq!(label, "ok");

    let query_only: i64 = ro.query_row("PRAGMA query_only", [], |r| r.get(0)).unwrap();
    assert_eq!(query_only, 1);

    let read_uncommitted: i64 = ro.query_row("PRAGMA read_uncommitted", [], |r| r.get(0)).unwrap();
    assert_eq!(read_uncommitted, 0);

    // 読み取り専用 + query_only により物理書き込みは拒否される
    assert!(ro.execute("INSERT INTO sample VALUES (2, 'blocked')", []).is_err());
}

#[test]
fn find_stellarecord_db_path_from_prefers_explicit_db_path_then_falls_back_to_install_location() {
    let missing_subkey = format!(r"Software\CosmoArtsStore\_Test_Mira_Missing_{}", std::process::id());
    assert!(find_stellarecord_db_path_from(&missing_subkey).is_none());

    let dir = tempfile::tempdir().unwrap();
    let new_db_dir = dir.path().join("Data").join("db");
    std::fs::create_dir_all(&new_db_dir).unwrap();
    let install_db = new_db_dir.join("stellarecord.db");
    std::fs::write(&install_db, b"").unwrap();

    let (guard, key) = TestRegGuard::create("stella_lookup");
    key.set_value("InstallLocation", &dir.path().to_string_lossy().to_string()).unwrap();

    // DbPath 未設定時は InstallLocation\Data\db\stellarecord.db を返す
    assert_eq!(find_stellarecord_db_path_from(&guard.subkey), Some(install_db.to_string_lossy().to_string()));

    // 明示設定された DbPath が実在すれば InstallLocation より優先して返す
    let custom_db = dir.path().join("custom.db");
    std::fs::write(&custom_db, b"").unwrap();
    key.set_value("DbPath", &custom_db.to_string_lossy().to_string()).unwrap();

    assert_eq!(find_stellarecord_db_path_from(&guard.subkey), Some(custom_db.to_string_lossy().to_string()));

    // DbPath 先のファイルが不在なら実在する InstallLocation 側へフォールバックする
    std::fs::remove_file(&custom_db).unwrap();
    assert_eq!(find_stellarecord_db_path_from(&guard.subkey), Some(install_db.to_string_lossy().to_string()));
}

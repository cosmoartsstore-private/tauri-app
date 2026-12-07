use super::*;

#[test]
fn register_creates_apps_table_skips_unchanged_and_upserts_on_diff() {
    let conn = Connection::open_in_memory().unwrap();
    let exe = r"C:\Apps\Mira\mira.exe";
    let icon_v1 = Some(vec![0x89, 0x50, 0x4E, 0x47]);

    // 初回: apps テーブル作成 + INSERT
    let msg1 = register_to_stellarecord_conn(&conn, exe, icon_v1.clone()).unwrap();
    assert_eq!(msg1, "StellaRecord に登録しました");

    // 2回目 (同一内容): 差分なしでスキップ
    let msg2 = register_to_stellarecord_conn(&conn, exe, icon_v1).unwrap();
    assert_eq!(msg2, "StellaRecord に既に登録済みです (差分なし)");

    // アイコン変更時は ON CONFLICT(path) で上書きし行を増やさない
    let icon_v2 = Some(vec![1, 2, 3, 4, 5]);
    let msg3 = register_to_stellarecord_conn(&conn, exe, icon_v2.clone()).unwrap();
    assert_eq!(msg3, "StellaRecord に登録しました");

    let (count, stored_icon): (i64, Option<Vec<u8>>) = conn.query_row("SELECT (SELECT COUNT(*) FROM apps), icon FROM apps WHERE path = ?1", [exe], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!(count, 1);
    assert_eq!(stored_icon, icon_v2);

    // name / description が変わっていた場合も差分検出して戻す
    conn.execute("UPDATE apps SET description = 'old' WHERE path = ?1", [exe]).unwrap();
    let msg4 = register_to_stellarecord_conn(&conn, exe, icon_v2).unwrap();
    assert_eq!(msg4, "StellaRecord に登録しました");
    let desc: String = conn.query_row("SELECT description FROM apps WHERE path = ?1", [exe], |r| r.get(0)).unwrap();
    assert_eq!(desc, "VRChat活動ジャーナル");
}

#[test]
fn unregister_removes_only_matching_exe_path() {
    let conn = Connection::open_in_memory().unwrap();
    let mira_exe = r"C:\Apps\Mira\mira.exe";
    let other_exe = r"C:\Apps\Other\other.exe";

    register_to_stellarecord_conn(&conn, mira_exe, None).unwrap();
    conn.execute("INSERT INTO apps (name, description, path) VALUES ('Other', 'desc', ?1)", [other_exe]).unwrap();

    let msg = unregister_from_stellarecord_conn(&conn, mira_exe).unwrap();
    assert_eq!(msg, "StellaRecord から登録解除しました");

    let remaining: Vec<String> = conn.prepare("SELECT path FROM apps").unwrap().query_map([], |r| r.get(0)).unwrap().map(std::result::Result::unwrap).collect();
    assert_eq!(remaining, vec![other_exe.to_string()]);
}

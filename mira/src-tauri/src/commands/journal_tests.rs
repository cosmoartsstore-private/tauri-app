use super::*;
use crate::db::test_fixtures::{open_mira_mem, open_stella_mem, seed_session};

#[test]
fn week_lane_data_handles_stella_unavailable_invalid_date_and_view_hour_overrides() {
    let mira = open_mira_mem();
    let stella = open_stella_mem();

    // Stella 未接続
    assert_eq!(
        get_week_lane_data_inner(None, &mira, "2026-06-01".to_string())
            .err()
            .unwrap(),
        "STELLA_UNAVAILABLE"
    );

    // 不正日付
    assert_eq!(
        get_week_lane_data_inner(Some(&stella), &mira, "invalid".to_string())
            .err()
            .unwrap(),
        "週開始日の形式が不正です"
    );

    // 訪問データ投入 (2026-06-01 と 2026-06-03)
    let sid = seed_session(&stella, "week_log.txt");
    stella
        .execute_batch(&format!(
            "
            INSERT INTO visits (session_id, world_name, instance_id, join_time, leave_time) VALUES
                ({sid}, 'Starlight Lounge', 'i1', '2026-06-01 20:00:00', '2026-06-01 21:30:00'),
                ({sid}, 'Tea Room', 'i2', '2026-06-03 22:00:00', '2026-06-03 23:00:00');
            "
        ))
        .unwrap();

    // view_hour 設定上書き: start="0" は allow_zero=true で有効、end="28" も有効
    mira.execute(
        "UPDATE mira_settings SET value = '0' WHERE key = 'view_hour_start'",
        [],
    )
    .unwrap();
    mira.execute(
        "UPDATE mira_settings SET value = '28' WHERE key = 'view_hour_end'",
        [],
    )
    .unwrap();

    let week = get_week_lane_data_inner(Some(&stella), &mira, "2026-06-01".to_string()).unwrap();
    assert_eq!(week.lanes.len(), 7);
    assert_eq!(week.hour_start, 0);
    assert_eq!(week.hour_end, 28);
    assert_eq!(week.lanes[0].date, "2026-06-01");
    assert_eq!(week.lanes[0].weekday, "Mon");
    assert!(week.lanes[0].has_activity);
    assert_eq!(week.lanes[0].visits.len(), 1);
    assert_eq!(week.lanes[0].visits[0].duration_min, 90);
    assert!(!week.lanes[1].has_activity);
    assert!(week.lanes[2].has_activity);

    // world color が mira_world_colors に永続化されていること
    let cached_color: String = mira
        .query_row(
            "SELECT color_hex FROM mira_world_colors WHERE world_name = 'Starlight Lounge'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cached_color, week.lanes[0].visits[0].color_hex);
}

#[test]
fn day_focus_full_flow_integrates_visits_players_photos_memo_and_markers() {
    let mut mira = open_mira_mem();
    let stella = open_stella_mem();
    let sid = seed_session(&stella, "focus_log.txt");

    stella
        .execute_batch(&format!(
            "
            INSERT INTO visits (id, session_id, world_name, instance_id, join_time, leave_time) VALUES
                (1, {sid}, '星空カフェ', 'i1', '2026-06-03 20:00:00', '2026-06-03 21:00:00'),
                (2, {sid}, '月見丘',     'i2', '2026-06-03 21:30:00', '2026-06-03 22:00:00');

            INSERT INTO find_users (vrchat_id, account_name) VALUES
                ('usr_self', 'Self'),
                ('usr_1', 'Alice'),
                ('usr_2', 'Alice');

            INSERT INTO with_users (visit_id, vrchat_id, is_self, join_time) VALUES
                (1, 'usr_self', 1, '2026-06-03 20:00:00'),
                (1, 'usr_1',    0, '2026-06-03 20:10:00'),
                (1, 'usr_2',    0, '2026-06-03 20:15:00'),
                (2, 'usr_1',    0, '2026-06-03 21:35:00');

            INSERT INTO screenshots (visit_id, file_path, timestamp, session_id) VALUES
                (1, 'C:\\VRChat\\shot1.png', '2026-06-03 20:30:00', {sid});
            "
        ))
        .unwrap();

    // メモ保存 (絵文字 + 人名 + ワールド名)
    let memo = "🎉Aliceと星空カフェで会話";
    save_day_memo_inner(&mut mira, "2026-06-03".to_string(), memo.to_string()).unwrap();

    // Unicode scalar オフセットで手動マーカー追加 ("🎉Alice" = 0..6)
    let marker_id =
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 0, 6, "blue".to_string()).unwrap();

    let focus = get_day_focus_data_inner(Some(&stella), &mira, "2026-06-03".to_string()).unwrap();
    assert_eq!(focus.date, "2026-06-03");
    assert_eq!(focus.date_label, "2026年6月3日 水曜日");
    assert_eq!(focus.visits.len(), 2);
    assert_eq!(focus.total_duration_min, 90);
    // 同名別 vrchat_id の 2 名が区別して保持されること
    assert_eq!(focus.people_count, 2);
    let v0_players = focus.visits[0].players.as_ref().unwrap();
    assert_eq!(v0_players.len(), 2);
    assert_eq!(focus.photo_count, 1);
    assert!((focus.photos[0].hour - 20.5).abs() < 0.01);
    assert_eq!(focus.memo.as_deref(), Some(memo));

    // 自動検出マーカー (Alice: 1..6, 星空カフェ: 7..12)
    assert_eq!(focus.memo_markers.len(), 2);
    assert_eq!(focus.memo_markers[0].kind, "person");
    assert_eq!(
        (focus.memo_markers[0].start, focus.memo_markers[0].end),
        (1, 6)
    );
    assert_eq!(focus.memo_markers[1].kind, "world");
    assert_eq!(
        (focus.memo_markers[1].start, focus.memo_markers[1].end),
        (7, 12)
    );

    // 手動マーカー・めもきっと
    assert_eq!(focus.manual_markers.len(), 1);
    assert_eq!(focus.manual_markers[0].id, marker_id);
    assert_eq!(focus.manual_markers[0].color, "blue");
    assert!(!focus.memokitto.is_empty());

    // 手動マーカー削除
    remove_manual_marker_inner(&mira, marker_id).unwrap();
    assert!(load_manual_markers(&mira, "2026-06-03").is_empty());
}

#[test]
fn save_day_memo_truncates_on_utf8_char_boundary_and_clips_or_deletes_manual_markers() {
    let mut mira = open_mira_mem();

    // 他日のマーカーが影響を受けないことも確認する
    save_day_memo_inner(
        &mut mira,
        "2026-06-02".to_string(),
        "別日のメモ".to_string(),
    )
    .unwrap();
    add_manual_marker_inner(&mira, "2026-06-02".to_string(), 0, 3, "green".to_string()).unwrap();

    // 10 scalar 文字のメモに 3 つの手動マーカーを付与
    save_day_memo_inner(
        &mut mira,
        "2026-06-03".to_string(),
        "🎉あいうえおかきくけ".to_string(),
    )
    .unwrap();
    let m_keep =
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 0, 3, "red".to_string()).unwrap();
    let m_clip =
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 2, 8, "blue".to_string()).unwrap();
    let _m_drop =
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 6, 10, "orange".to_string())
            .unwrap();

    // memo_max_length=5 に変更して 7 文字保存 -> UTF-8 境界安全に 5 scalar 文字へ切り詰め
    mira.execute(
        "UPDATE mira_settings SET value = '5' WHERE key = 'memo_max_length'",
        [],
    )
    .unwrap();
    save_day_memo_inner(
        &mut mira,
        "2026-06-03".to_string(),
        "🎉あいうえおか".to_string(),
    )
    .unwrap();

    let saved: String = mira
        .query_row(
            "SELECT user_memo FROM mira_journal_entries WHERE date = '2026-06-03'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(saved, "🎉あいうえ");
    assert_eq!(saved.chars().count(), 5);

    // m_keep (0..3) は維持、m_clip (2..8 -> 2..5) はクリップ、m_drop (6..10) は削除
    let markers = load_manual_markers(&mira, "2026-06-03");
    assert_eq!(markers.len(), 2);
    assert_eq!(
        (markers[0].id, markers[0].start, markers[0].end),
        (m_keep, 0, 3)
    );
    assert_eq!(
        (markers[1].id, markers[1].start, markers[1].end),
        (m_clip, 2, 5)
    );

    // 空文字保存で当日の手動マーカーが全削除され、別日のマーカーは残る
    save_day_memo_inner(&mut mira, "2026-06-03".to_string(), String::new()).unwrap();
    assert!(load_manual_markers(&mira, "2026-06-03").is_empty());
    assert_eq!(load_manual_markers(&mira, "2026-06-02").len(), 1);
}

#[test]
fn add_manual_marker_validates_range_color_and_scalar_memo_length() {
    let mut mira = open_mira_mem();
    save_day_memo_inner(&mut mira, "2026-06-03".to_string(), "🎉あ".to_string()).unwrap();

    assert_eq!(
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 2, 2, "red".to_string())
            .unwrap_err(),
        "マーカー範囲が不正です"
    );
    assert_eq!(
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 0, 1, "pink".to_string())
            .unwrap_err(),
        "マーカー色が不正です"
    );
    // "🎉あ" は 2 scalar 文字なので end=3 は超過エラー (UTF-16 の 3 と混同しないこと)
    assert_eq!(
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 0, 3, "red".to_string())
            .unwrap_err(),
        "マーカー終端がメモ長を超えています"
    );
    // ちょうど 0..2 は許可
    assert!(
        add_manual_marker_inner(&mira, "2026-06-03".to_string(), 0, 2, "green".to_string()).is_ok()
    );
}

use super::*;
use crate::db::test_fixtures::{open_mira_mem, open_stella_mem, seed_session};

#[test]
fn normalize_scheduled_at_accepts_four_formats_and_rejects_invalid() {
    assert_eq!(
        normalize_scheduled_at("2026-06-03 21:00:30").unwrap(),
        "2026-06-03 21:00:30"
    );
    assert_eq!(
        normalize_scheduled_at("2026-06-03 21:00").unwrap(),
        "2026-06-03 21:00:00"
    );
    assert_eq!(
        normalize_scheduled_at("2026-06-03T21:00:30").unwrap(),
        "2026-06-03 21:00:30"
    );
    assert_eq!(
        normalize_scheduled_at("2026-06-03T21:00").unwrap(),
        "2026-06-03 21:00:00"
    );
    assert_eq!(
        normalize_scheduled_at("2026-06-03").unwrap_err(),
        "日時の形式が不正です"
    );
    assert_eq!(
        normalize_scheduled_at("not-a-date").unwrap_err(),
        "日時の形式が不正です"
    );
}

#[test]
fn add_event_validates_inputs_duplicates_and_recurrence() {
    let mira = open_mira_mem();

    assert_eq!(
        add_event_inner(
            &mira,
            "   ".to_string(),
            "2026-06-03 20:00".to_string(),
            10,
            None,
            None
        )
        .unwrap_err(),
        "タイトルは必須です"
    );
    assert_eq!(
        add_event_inner(&mira, "集会".to_string(), "bad".to_string(), 10, None, None).unwrap_err(),
        "日時の形式が不正です"
    );
    assert_eq!(
        add_event_inner(
            &mira,
            "集会".to_string(),
            "2026-06-03 20:00".to_string(),
            -1,
            None,
            None
        )
        .unwrap_err(),
        "通知時間の指定が不正です"
    );
    assert_eq!(
        add_event_inner(
            &mira,
            "集会".to_string(),
            "2026-06-03 20:00".to_string(),
            1441,
            None,
            None
        )
        .unwrap_err(),
        "通知時間の指定が不正です"
    );
    assert_eq!(
        add_event_inner(
            &mira,
            "集会".to_string(),
            "2026-06-03 20:00".to_string(),
            10,
            Some(true),
            Some("daily".to_string())
        )
        .unwrap_err(),
        "繰り返し種別が不正です"
    );

    // 正常登録 (前後の空白は trim され、秒は :00 に正規化される)
    let id = add_event_inner(
        &mira,
        "  週次集会  ".to_string(),
        "2026-06-03T20:00".to_string(),
        1440,
        Some(true),
        None,
    )
    .unwrap();
    assert!(id > 0);

    // 同一 (title, scheduled_at) は重複エラー
    assert_eq!(
        add_event_inner(
            &mira,
            "週次集会".to_string(),
            "2026-06-03 20:00:00".to_string(),
            0,
            None,
            None
        )
        .unwrap_err(),
        "同名同時刻の予定が既に登録されています"
    );
}

#[test]
fn get_month_data_aggregates_stella_active_days_and_mira_events() {
    let mira = open_mira_mem();
    let stella = open_stella_mem();
    let sid = seed_session(&stella, "cal.txt");

    stella
        .execute_batch(&format!(
            "
            INSERT INTO visits (session_id, world_name, instance_id, join_time) VALUES
                ({sid}, 'W1', 'i1', '2026-06-05 20:00:00'),
                ({sid}, 'W2', 'i2', '2026-06-05 22:00:00'),
                ({sid}, 'W3', 'i3', '2026-06-18 19:00:00'),
                ({sid}, 'W4', 'i4', '2026-07-01 19:00:00');
            "
        ))
        .unwrap();

    add_event_inner(
        &mira,
        "後半".to_string(),
        "2026-06-20 21:00".to_string(),
        15,
        None,
        None,
    )
    .unwrap();
    add_event_inner(
        &mira,
        "前半".to_string(),
        "2026-06-02 19:00".to_string(),
        10,
        Some(true),
        None,
    )
    .unwrap();
    add_event_inner(
        &mira,
        "翌月".to_string(),
        "2026-07-01 19:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();

    let with_stella = get_month_data_inner(Some(&stella), &mira, 2026, 6).unwrap();
    let mut days = with_stella.active_days.clone();
    days.sort_unstable();
    assert_eq!(days, vec![5, 18]);
    assert_eq!(with_stella.events.len(), 2);
    assert_eq!(with_stella.events[0].title, "前半");
    assert_eq!(
        with_stella.events[0].recurrence_kind.as_deref(),
        Some("weekly")
    );
    assert_eq!(with_stella.events[1].title, "後半");

    // Stella 未接続でも Mira の予定は返る
    let without_stella = get_month_data_inner(None, &mira, 2026, 6).unwrap();
    assert_eq!(without_stella.active_days, Vec::<u8>::new());
    assert_eq!(without_stella.events.len(), 2);
}

#[test]
fn update_calendar_event_preserves_or_resets_reminded_state_and_remove_event_deletes() {
    let mira = open_mira_mem();
    let id = add_event_inner(
        &mira,
        "集会".to_string(),
        "2026-06-03 20:00:00".to_string(),
        15,
        None,
        None,
    )
    .unwrap();

    // 通知済み状態をセット
    mira.execute(
        "UPDATE mira_scheduled_events SET reminded = 1, last_fired_at = '2026-06-03' WHERE id = ?1",
        [id],
    )
    .unwrap();

    // scheduled_at を変えずにタイトル・通知分数を変更 -> reminded / last_fired_at が維持される
    update_calendar_event_inner(
        &mira,
        id,
        "集会 (更新)".to_string(),
        "2026-06-03T20:00".to_string(),
        "none".to_string(),
        30,
    )
    .unwrap();
    let (reminded, last_fired): (i64, Option<String>) = mira
        .query_row(
            "SELECT reminded, last_fired_at FROM mira_scheduled_events WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(reminded, 1);
    assert_eq!(last_fired.as_deref(), Some("2026-06-03"));

    // scheduled_at を変更 -> reminded=0, last_fired_at=NULL に巻き戻る
    update_calendar_event_inner(
        &mira,
        id,
        "集会 (リスケ)".to_string(),
        "2026-06-04 21:00".to_string(),
        "weekly".to_string(),
        15,
    )
    .unwrap();
    let (reminded2, last_fired2, kind2): (i64, Option<String>, Option<String>) = mira
        .query_row(
            "SELECT reminded, last_fired_at, recurrence_kind FROM mira_scheduled_events WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(reminded2, 0);
    assert!(last_fired2.is_none());
    assert_eq!(kind2.as_deref(), Some("weekly"));

    // 存在しない ID
    assert!(update_calendar_event_inner(
        &mira,
        9999,
        "無い".to_string(),
        "2026-06-04 21:00".to_string(),
        "none".to_string(),
        10,
    )
    .is_err());

    // 物理削除
    remove_event_inner(&mira, id).unwrap();
    let count: i64 = mira
        .query_row(
            "SELECT COUNT(*) FROM mira_scheduled_events WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
}

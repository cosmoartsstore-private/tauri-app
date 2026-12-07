use super::*;
use crate::commands::calendar::{add_event_inner, update_calendar_event_inner};
use crate::db::test_fixtures::open_mira_mem;
use chrono::TimeZone;

fn local_dt(
    year: i32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
) -> chrono::DateTime<chrono::Local> {
    chrono::Local
        .with_ymd_and_hms(year, month, day, hour, minute, second)
        .single()
        .unwrap()
}

#[test]
fn one_shot_fires_once_within_window_and_catches_up_within_60_minutes() {
    let mut mira = open_mira_mem();

    // 21:00 予定 (15分前通知 -> 20:45 から発火対象)
    add_event_inner(
        &mira,
        "夜の集会".to_string(),
        "2026-06-03 21:00:00".to_string(),
        15,
        None,
        None,
    )
    .unwrap();
    // 19:30 予定 (20:15 時点で 45分経過 -> 60分以内なので救済発火)
    add_event_inner(
        &mira,
        "取りこぼし救済".to_string(),
        "2026-06-03 19:30:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();
    // 19:00 予定 (20:15 時点で 75分経過 -> 60分超なので発火しない)
    add_event_inner(
        &mira,
        "期限超過".to_string(),
        "2026-06-03 19:00:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();

    // 20:15 時点: 「取りこぼし救済」のみ発火
    let due1 = check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 15, 0)).unwrap();
    assert_eq!(due1.len(), 1);
    assert_eq!(due1[0].title, "取りこぼし救済");
    assert_eq!(due1[0].minutes_until, -45);

    // 20:44 時点: 21:00 予定はまだ1分前なので発火しない
    assert!(
        check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 44, 0))
            .unwrap()
            .is_empty()
    );

    // 20:50 時点: 21:00 予定が発火 (minutes_until = 10)
    let due2 = check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 50, 0)).unwrap();
    assert_eq!(due2.len(), 1);
    assert_eq!(due2[0].title, "夜の集会");
    assert_eq!(due2[0].minutes_until, 10);

    // 二重発火ガード: 直後に再ポーリングしても空
    assert!(
        check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 51, 0))
            .unwrap()
            .is_empty()
    );
}

#[test]
fn dismissed_events_are_suppressed_for_both_one_shot_and_weekly() {
    let mut mira = open_mira_mem();

    let oneshot_id = add_event_inner(
        &mira,
        "スキップ単発".to_string(),
        "2026-06-03 21:00:00".to_string(),
        15,
        None,
        None,
    )
    .unwrap();
    let weekly_id = add_event_inner(
        &mira,
        "スキップ週次".to_string(),
        "2026-05-27 21:00:00".to_string(),
        15,
        Some(true),
        Some("weekly".to_string()),
    )
    .unwrap();

    // 単発は "<id>", 週次は "<id>_YYYY-MM-DD" で dismiss 済み
    mira.execute(
        "INSERT INTO mira_dismissed_events (source_ref, dismissed_at) VALUES (?1, '2026-06-03 10:00:00')",
        [oneshot_id.to_string()],
    )
    .unwrap();
    mira.execute(
        "INSERT INTO mira_dismissed_events (source_ref, dismissed_at) VALUES (?1, '2026-06-03 10:00:00')",
        [format!("{weekly_id}_2026-06-03")],
    )
    .unwrap();

    // 2026-06-03 20:50: 両方スキップされる
    assert!(
        check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 50, 0))
            .unwrap()
            .is_empty()
    );

    // 単発は再採用防止のため reminded=1 になっていること
    let reminded: i64 = mira
        .query_row(
            "SELECT reminded FROM mira_scheduled_events WHERE id = ?1",
            [oneshot_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(reminded, 1);

    // 翌週 2026-06-10 20:50: 週次予定は先週の dismiss に阻害されず発火する
    let next_week = check_due_reminders_at(&mut mira, local_dt(2026, 6, 10, 20, 50, 0)).unwrap();
    assert_eq!(next_week.len(), 1);
    assert_eq!(next_week[0].id, weekly_id);
    assert_eq!(next_week[0].scheduled_at, "2026-06-10 21:00:00");
}

#[test]
fn weekly_recurrence_respects_weekday_future_base_date_and_rejects_malformed_times() {
    let mut mira = open_mira_mem();

    // 過去の水曜 (2026-05-27) 起点の週次予定
    let active_weekly = add_event_inner(
        &mira,
        "水曜定例".to_string(),
        "2026-05-27 21:00:00".to_string(),
        15,
        Some(true),
        Some("weekly".to_string()),
    )
    .unwrap();
    // 未来の水曜 (2026-06-10) 起点の週次予定 -> 2026-06-03 にはまだ発火しない
    add_event_inner(
        &mira,
        "来週開始定例".to_string(),
        "2026-06-10 21:00:00".to_string(),
        15,
        Some(true),
        Some("weekly".to_string()),
    )
    .unwrap();

    // 火曜 (別曜日) は発火しない
    assert!(
        check_due_reminders_at(&mut mira, local_dt(2026, 6, 2, 20, 50, 0))
            .unwrap()
            .is_empty()
    );

    // 水曜 (2026-06-03): 過去起点のみ発火、同日2回目は last_fired_at で抑止
    let wed = check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 50, 0)).unwrap();
    assert_eq!(wed.len(), 1);
    assert_eq!(wed[0].id, active_weekly);
    assert_eq!(wed[0].scheduled_at, "2026-06-03 21:00:00");
    assert!(
        check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 55, 0))
            .unwrap()
            .is_empty()
    );

    // 不正時刻文字列は fail-fast で None (分/秒を 0 に握り潰さない)
    let now = local_dt(2026, 6, 3, 8, 0, 0);
    assert!(next_fire_today("2026-05-27 08:XX:30", &now).is_none());
    assert!(next_fire_today("2026-05-27 08:30:XX", &now).is_none());
    assert!(next_fire_today("2026-05-27", &now).is_none());
    assert!(next_fire_today("2026-05-27 25:00:00", &now).is_none());
}

#[test]
fn rescheduling_event_via_calendar_command_allows_reminder_to_fire_again() {
    let mut mira = open_mira_mem();
    let id = add_event_inner(
        &mira,
        "リスケ検証".to_string(),
        "2026-06-03 21:00:00".to_string(),
        15,
        None,
        None,
    )
    .unwrap();

    // 初回発火 -> reminded=1
    let first = check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 20, 50, 0)).unwrap();
    assert_eq!(first.len(), 1);

    // 22:00 へリスケ -> reminded=0 に巻き戻り、21:50 に再発火する
    update_calendar_event_inner(
        &mira,
        id,
        "リスケ検証".to_string(),
        "2026-06-03 22:00:00".to_string(),
        "none".to_string(),
        15,
    )
    .unwrap();
    let second = check_due_reminders_at(&mut mira, local_dt(2026, 6, 3, 21, 50, 0)).unwrap();
    assert_eq!(second.len(), 1);
    assert_eq!(second[0].id, id);
    assert_eq!(second[0].minutes_until, 10);
}

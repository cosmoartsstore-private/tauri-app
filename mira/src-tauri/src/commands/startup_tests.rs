use super::*;
use crate::commands::calendar::add_event_inner;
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
fn startup_gc_cleans_ttl_and_orphans_while_preserving_non_event_prefixes() {
    let mira = open_mira_mem();
    let valid_id = add_event_inner(
        &mira,
        "残存予定".to_string(),
        "2026-06-03 20:00:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();

    // 31日前の TTL 超過 (イベント自体は存在しても消える)
    mira.execute(
        "INSERT INTO mira_dismissed_events (source_ref, dismissed_at)
         VALUES (?1, datetime('now', '-31 days'))",
        [valid_id.to_string()],
    )
    .unwrap();
    // 期限内だが存在しないイベント ID の orphan (旧形式・週次形式・新形式)
    mira.execute_batch(
        "
        INSERT INTO mira_dismissed_events (source_ref, dismissed_at) VALUES
            ('999',            datetime('now', '-1 day')),
            ('999_2026-06-03', datetime('now', '-1 day')),
            ('event_999',      datetime('now', '-1 day')),
            ('snapshot_2025-Q4', datetime('now', '-1 day'));
        ",
    )
    .unwrap();
    // 期限内かつ存在するイベントの週次 dismiss
    let valid_weekly_ref = format!("{valid_id}_2026-06-03");
    mira.execute(
        "INSERT INTO mira_dismissed_events (source_ref, dismissed_at)
         VALUES (?1, datetime('now', '-1 day'))",
        [&valid_weekly_ref],
    )
    .unwrap();

    let _ = get_startup_info_at(&mira, true, local_dt(2026, 6, 3, 12, 0, 0));

    let mut stmt = mira
        .prepare("SELECT source_ref FROM mira_dismissed_events ORDER BY source_ref")
        .unwrap();
    let remaining: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(std::result::Result::unwrap)
        .collect();
    assert_eq!(
        remaining,
        vec![valid_weekly_ref, "snapshot_2025-Q4".to_string()]
    );
}

#[test]
fn startup_self_heals_recurring_reminded_and_corrupt_view_hours() {
    let mira = open_mira_mem();
    let rec_id = add_event_inner(
        &mira,
        "壊れた週次".to_string(),
        "2026-05-27 20:00:00".to_string(),
        10,
        Some(true),
        Some("weekly".to_string()),
    )
    .unwrap();
    let oneshot_id = add_event_inner(
        &mira,
        "通知済み単発".to_string(),
        "2026-06-01 20:00:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();

    mira.execute_batch(&format!(
        "
        UPDATE mira_scheduled_events SET reminded = 1, last_fired_at = NULL WHERE id IN ({rec_id}, {oneshot_id});
        UPDATE mira_settings SET value = '25' WHERE key = 'view_hour_start';
        UPDATE mira_settings SET value = '10' WHERE key = 'view_hour_end';
        "
    ))
    .unwrap();

    let _ = get_startup_info_at(&mira, false, local_dt(2026, 6, 3, 12, 0, 0));

    // 週次のみ reminded=0 へ修復、単発は reminded=1 を維持
    let rec_reminded: i64 = mira
        .query_row(
            "SELECT reminded FROM mira_scheduled_events WHERE id = ?1",
            [rec_id],
            |r| r.get(0),
        )
        .unwrap();
    let one_reminded: i64 = mira
        .query_row(
            "SELECT reminded FROM mira_scheduled_events WHERE id = ?1",
            [oneshot_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(rec_reminded, 0);
    assert_eq!(one_reminded, 1);

    // 破損 view_hour は空文字へリセット
    let start: String = mira
        .query_row(
            "SELECT value FROM mira_settings WHERE key = 'view_hour_start'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let end: String = mira
        .query_row(
            "SELECT value FROM mira_settings WHERE key = 'view_hour_end'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(start, "");
    assert_eq!(end, "");
}

#[test]
fn pending_notifications_handles_window_weekly_and_dismiss() {
    let mira = open_mira_mem();
    let now = local_dt(2026, 6, 3, 12, 0, 0); // 水曜

    let today_id = add_event_inner(
        &mira,
        "今日の予定".to_string(),
        "2026-06-03 20:00:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();
    let far_id = add_event_inner(
        &mira,
        "8日後の予定".to_string(),
        "2026-06-11 20:00:00".to_string(),
        10,
        None,
        None,
    )
    .unwrap();
    let weekly_id = add_event_inner(
        &mira,
        "毎週金曜定例".to_string(),
        "2026-05-29 21:00:00".to_string(),
        10,
        Some(true),
        Some("weekly".to_string()),
    )
    .unwrap();
    // 未来起点の週次 -> 今週内には出ない
    let _future_weekly = add_event_inner(
        &mira,
        "未来開始定例".to_string(),
        "2026-06-12 21:00:00".to_string(),
        10,
        Some(true),
        Some("weekly".to_string()),
    )
    .unwrap();

    let notifs = query_pending_notifications_at(&mira, now);
    let ids: Vec<(i64, String)> = notifs
        .iter()
        .map(|n| (n.id, n.source_ref.clone()))
        .collect();
    assert_eq!(
        ids,
        vec![
            (today_id, today_id.to_string()),
            (weekly_id, format!("{weekly_id}_2026-06-05")),
        ]
    );
    assert!(!notifs.iter().any(|n| n.id == far_id));

    // dismiss 後は pending から除外される
    dismiss_notification_at(&mira, today_id.to_string(), now).unwrap();
    let after_dismiss = query_pending_notifications_at(&mira, now);
    assert_eq!(after_dismiss.len(), 1);
    assert_eq!(after_dismiss[0].id, weekly_id);
}

#[test]
fn pending_review_and_mark_review_seen_follow_january_annual_to_q4_flow() {
    let mira = open_mira_mem();
    let jan = local_dt(2026, 1, 15, 10, 0, 0);

    // オンボーディング未完了時は抑制される
    let before_onboard = get_startup_info_at(&mira, true, jan);
    assert!(before_onboard.onboarding_needed);
    assert!(before_onboard.pending_review.is_none());

    // オンボーディング完了後: 1月はまず前年 annual を返す
    mira.execute(
        "UPDATE mira_settings SET value = '1' WHERE key = 'onboarding_completed'",
        [],
    )
    .unwrap();
    let first = get_startup_info_at(&mira, true, jan);
    assert!(!first.onboarding_needed);
    assert_eq!(first.pending_review.as_deref(), Some("annual_2025"));

    // annual_2025 を既読化 -> 次回は前年 Q4 スナップショットを返す
    mark_review_seen_inner(&mira, "annual_2025".to_string()).unwrap();
    let stored_annual: String = mira
        .query_row(
            "SELECT value FROM mira_settings WHERE key = 'last_annual_seen'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(stored_annual, "2025-annual");

    let second = get_startup_info_at(&mira, true, jan);
    assert_eq!(second.pending_review.as_deref(), Some("snapshot_2025-Q4"));

    // snapshot_2025-Q4 を既読化 -> 以降は None
    mark_review_seen_inner(&mira, "snapshot_2025-Q4".to_string()).unwrap();
    assert!(get_startup_info_at(&mira, true, jan)
        .pending_review
        .is_none());

    // snapshot_enabled=0 のときは 4月でも None
    mira.execute(
        "UPDATE mira_settings SET value = '0' WHERE key = 'snapshot_enabled'",
        [],
    )
    .unwrap();
    assert!(
        get_startup_info_at(&mira, true, local_dt(2026, 4, 10, 10, 0, 0))
            .pending_review
            .is_none()
    );

    // 再有効化で各四半期キーを返すこと + 旧形式 last_annual_seen="2025" 互換
    mira.execute_batch(
        "
        UPDATE mira_settings SET value = '1' WHERE key = 'snapshot_enabled';
        UPDATE mira_settings SET value = '2025' WHERE key = 'last_annual_seen';
        ",
    )
    .unwrap();
    assert_eq!(
        check_pending_review_at(&mira, local_dt(2026, 4, 10, 10, 0, 0)).as_deref(),
        Some("snapshot_2026-Q1")
    );
    assert_eq!(
        check_pending_review_at(&mira, local_dt(2026, 7, 10, 10, 0, 0)).as_deref(),
        Some("snapshot_2026-Q2")
    );
    assert_eq!(
        check_pending_review_at(&mira, local_dt(2026, 10, 10, 10, 0, 0)).as_deref(),
        Some("snapshot_2026-Q3")
    );
    // 旧形式 "2025" 既読扱いにより 1月でも annual_2025 は再提示されない
    assert!(check_pending_review_at(&mira, jan).is_none());
}

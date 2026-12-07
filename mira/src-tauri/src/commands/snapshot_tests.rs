use super::*;
use crate::db::test_fixtures::open_mira_mem;

#[test]
fn parse_key_maps_annual_and_all_quarters_and_rejects_invalid() {
    assert_eq!(
        parse_key("annual_2025"),
        Some((
            "2025-01-01".to_string(),
            "2025-12-31".to_string(),
            "2025年 年間レビュー".to_string(),
        ))
    );
    assert_eq!(
        parse_key("snapshot_2026-Q1"),
        Some((
            "2026-04-01".to_string(),
            "2026-06-30".to_string(),
            "2026年 Q1 スナップショット (4月-6月)".to_string(),
        ))
    );
    assert_eq!(
        parse_key("snapshot_2026-Q2"),
        Some((
            "2026-07-01".to_string(),
            "2026-09-30".to_string(),
            "2026年 Q2 スナップショット (7月-9月)".to_string(),
        ))
    );
    assert_eq!(
        parse_key("snapshot_2026-Q3"),
        Some((
            "2026-10-01".to_string(),
            "2026-12-31".to_string(),
            "2026年 Q3 スナップショット (10月-12月)".to_string(),
        ))
    );
    assert_eq!(
        parse_key("snapshot_2025-q4"),
        Some((
            "2025-01-01".to_string(),
            "2025-03-31".to_string(),
            "2025年 Q4 スナップショット (1月-3月)".to_string(),
        ))
    );

    for bad in [
        "snapshot_2026-Q0",
        "snapshot_2026-Q5",
        "snapshot_2026",
        "annual_xyz",
        "unknown",
    ] {
        assert!(parse_key(bad).is_none(), "expected None for {bad}");
    }
}

#[test]
fn get_snapshot_summary_aggregates_inclusive_boundaries_and_unicode_char_counts() {
    let mira = open_mira_mem();

    mira.execute_batch(
        "
        INSERT INTO mira_scheduled_events (event_type, title, scheduled_at, source, created_at) VALUES
            ('reservation', '前年大晦日', '2024-12-31 23:59:59', 'user', '2024-12-01 00:00:00'),
            ('reservation', '元日開始',   '2025-01-01 00:00:00', 'user', '2024-12-01 00:00:00'),
            ('reservation', '大晦日終端', '2025-12-31 23:59:59', 'user', '2025-12-01 00:00:00'),
            ('reservation', '翌年元日',   '2026-01-01 00:00:00', 'user', '2025-12-01 00:00:00');

        INSERT INTO mira_journal_entries (date, user_memo, created_at, updated_at) VALUES
            ('2024-12-31', '期間外', '2024-12-31 10:00:00', '2024-12-31 10:00:00'),
            ('2025-01-01', 'あいう🎉', '2025-01-01 10:00:00', '2025-01-01 10:00:00'),
            ('2025-06-15', '', '2025-06-15 10:00:00', '2025-06-15 10:00:00'),
            ('2025-06-16', NULL, '2025-06-16 10:00:00', '2025-06-16 10:00:00'),
            ('2025-12-31', 'abc', '2025-12-31 23:00:00', '2025-12-31 23:00:00'),
            ('2026-01-01', '翌年外', '2026-01-01 10:00:00', '2026-01-01 10:00:00');
        ",
    )
    .unwrap();

    let summary = get_snapshot_summary_inner(&mira, "annual_2025".to_string()).unwrap();
    assert_eq!(summary.period_start, "2025-01-01");
    assert_eq!(summary.period_end, "2025-12-31");
    assert_eq!(summary.event_count, 2);
    // 空文字と NULL メモは集計対象外。SQLite の length('あいう🎉') = 4 + length('abc') = 3 -> 7
    assert_eq!(summary.memo_day_count, 2);
    assert_eq!(summary.memo_char_total, 7);

    assert_eq!(
        get_snapshot_summary_inner(&mira, "invalid_key".to_string())
            .err()
            .unwrap(),
        "未対応の集計キーです"
    );
}

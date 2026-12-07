use super::*;
use crate::db::test_fixtures::{open_stella_mem, seed_session};

/// `StellaRecord` と同様に、ローカル時刻文字列 (`YYYY-MM-DD HH:MM:SS`) をそのまま投入する。
fn insert_visit_local_hour(stella: &Connection, sid: i64, days_ago: i64, local_hour: u8) {
    let modifier = format!("-{days_ago} days");
    let hh = format!(" {local_hour:02}:15:00");
    stella
        .execute(
            "INSERT INTO visits (session_id, world_name, instance_id, join_time)
             VALUES (?1, 'TestWorld', 'inst', date('now', ?2, 'localtime') || ?3)",
            rusqlite::params![sid, modifier, hh],
        )
        .unwrap();
}

#[test]
fn empty_and_stale_visits_fall_back_to_default_range() {
    let stella = open_stella_mem();
    assert_eq!(detect_activity_range(&stella), (12, 26));

    let sid = seed_session(&stella, "stale.txt");
    insert_visit_local_hour(&stella, sid, 45, 19);
    assert_eq!(detect_activity_range(&stella), (12, 26));
}

#[test]
fn normal_evening_activity_computes_p5_minus_1_to_p95_plus_2() {
    let stella = open_stella_mem();
    let sid = seed_session(&stella, "normal.txt");

    // 20件投入: 1件だけ早朝外れ値 (3時)、18件が19時、1件が22時 -> p5=19, p95=22 -> (18, 24)
    insert_visit_local_hour(&stella, sid, 2, 3);
    for _ in 0..18 {
        insert_visit_local_hour(&stella, sid, 2, 19);
    }
    insert_visit_local_hour(&stella, sid, 2, 22);

    assert_eq!(detect_activity_range(&stella), (18, 24));
}

#[test]
fn midnight_spanning_hours_clamp_start_at_zero_and_allow_end_over_24() {
    let stella = open_stella_mem();
    let sid = seed_session(&stella, "overnight.txt");

    // 0時・1時・22時・23時が混在する場合: sort 後は [0, 1, 22, 23] となり
    // p5=0 (saturating_sub(1) -> 0), p95=23 (23 + 2 = 25) になる現行挙動を検証する。
    for hour in [0u8, 1, 22, 23] {
        insert_visit_local_hour(&stella, sid, 1, hour);
    }

    assert_eq!(detect_activity_range(&stella), (0, 25));
}

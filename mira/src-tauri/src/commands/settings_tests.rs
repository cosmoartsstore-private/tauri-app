use super::*;
use crate::db::test_fixtures::open_mira_mem;

#[test]
fn defaults_match_initial_migration() {
    let mira = open_mira_mem();
    let s = get_settings_inner(&mira);

    assert_eq!(s.font_family, "Yomogi");
    assert_eq!(s.font_scope, "content_only");
    assert_eq!(s.memo_max_length, 1000);
    assert!(s.transition_enabled);
    assert!(s.snapshot_enabled);
    assert!(!s.onboarding_completed);
    assert!(s.reminder_sound_enabled);
    assert_eq!(s.view_hour_start, 0);
    assert_eq!(s.view_hour_end, 24);
    assert_eq!(s.remind_minutes_before_default, 10);
}

#[test]
fn set_setting_enforces_allowlist_bool_and_numeric_bounds() {
    let mira = open_mira_mem();

    // 未知キー、廃止済み VOICEVOX キー、および内部レビュー用キーは拒否
    assert!(set_setting_inner(&mira, "unknown_key".to_string(), "1".to_string()).is_err());
    let vv_enabled_err =
        set_setting_inner(&mira, "voicevox_enabled".to_string(), "1".to_string()).unwrap_err();
    assert!(vv_enabled_err.contains("不明な設定キーです"));
    let vv_char_err =
        set_setting_inner(&mira, "voice_character".to_string(), "metan".to_string()).unwrap_err();
    assert!(vv_char_err.contains("不明な設定キーです"));
    assert!(set_setting_inner(
        &mira,
        "last_snapshot_seen".to_string(),
        "2026-Q1".to_string()
    )
    .is_err());
    assert!(set_setting_inner(
        &mira,
        "last_annual_seen".to_string(),
        "2025-annual".to_string()
    )
    .is_err());

    // bool キーは "0" / "1" のみ許可し value_type='bool' で保存
    assert!(
        set_setting_inner(&mira, "reminder_sound_enabled".to_string(), "true".to_string()).is_err()
    );
    set_setting_inner(&mira, "reminder_sound_enabled".to_string(), "0".to_string()).unwrap();
    let vtype: String = mira
        .query_row(
            "SELECT value_type FROM mira_settings WHERE key = 'reminder_sound_enabled'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(vtype, "bool");
    assert!(!get_settings_inner(&mira).reminder_sound_enabled);
    set_setting_inner(&mira, "reminder_sound_enabled".to_string(), "1".to_string()).unwrap();
    assert!(get_settings_inner(&mira).reminder_sound_enabled);

    // memo_max_length: 1..=100000
    assert!(set_setting_inner(&mira, "memo_max_length".to_string(), "0".to_string()).is_err());
    assert!(set_setting_inner(&mira, "memo_max_length".to_string(), "100001".to_string()).is_err());
    assert!(set_setting_inner(&mira, "memo_max_length".to_string(), "abc".to_string()).is_err());
    set_setting_inner(&mira, "memo_max_length".to_string(), "100000".to_string()).unwrap();
    assert_eq!(get_settings_inner(&mira).memo_max_length, 100_000);

    // remind_minutes_before_default: 0..=1440
    assert!(set_setting_inner(
        &mira,
        "remind_minutes_before_default".to_string(),
        "-1".to_string()
    )
    .is_err());
    assert!(set_setting_inner(
        &mira,
        "remind_minutes_before_default".to_string(),
        "1441".to_string()
    )
    .is_err());
    set_setting_inner(
        &mira,
        "remind_minutes_before_default".to_string(),
        "30".to_string(),
    )
    .unwrap();
    assert_eq!(get_settings_inner(&mira).remind_minutes_before_default, 30);

    // view_hour_start / view_hour_end の境界と順序
    assert!(set_setting_inner(&mira, "view_hour_end".to_string(), "31".to_string()).is_err());
    assert!(set_setting_inner(&mira, "view_hour_start".to_string(), "24".to_string()).is_err());
    set_setting_inner(&mira, "view_hour_start".to_string(), "18".to_string()).unwrap();
    assert!(set_setting_inner(&mira, "view_hour_end".to_string(), "18".to_string()).is_err());
}

#[test]
fn set_view_hour_range_updates_both_bounds_atomically() {
    let mut mira = open_mira_mem();

    assert!(set_view_hour_range_inner(&mut mira, 12, 12).is_err());
    assert!(set_view_hour_range_inner(&mut mira, 10, 31).is_err());

    set_view_hour_range_inner(&mut mira, 18, 28).unwrap();
    // 1キーずつでは start=6, end=12 に直接変更できない (18 >= 12) ケースを原子更新できること
    set_view_hour_range_inner(&mut mira, 6, 12).unwrap();

    let s = get_settings_inner(&mira);
    assert_eq!((s.view_hour_start, s.view_hour_end), (6, 12));
}

#[test]
fn corrupt_numeric_settings_fall_back_safely() {
    let mira = open_mira_mem();
    mira.execute_batch(
        "
        UPDATE mira_settings SET value = 'corrupt' WHERE key = 'memo_max_length';
        UPDATE mira_settings SET value = 'bad' WHERE key = 'view_hour_start';
        UPDATE mira_settings SET value = '-5' WHERE key = 'view_hour_end';
        INSERT OR REPLACE INTO mira_settings (key, value) VALUES ('remind_minutes_before_default', 'NaN');
        ",
    )
    .unwrap();

    let s = get_settings_inner(&mira);
    assert_eq!(s.memo_max_length, 1000);
    assert_eq!(s.view_hour_start, 0);
    assert_eq!(s.view_hour_end, 24);
    assert_eq!(s.remind_minutes_before_default, 10);
}

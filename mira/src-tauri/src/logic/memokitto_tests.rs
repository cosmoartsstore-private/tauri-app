use super::*;
use crate::db::test_fixtures::{open_stella_mem, seed_session};

#[test]
fn extracts_worlds_by_first_join_and_non_self_people_sorted_with_date_isolation() {
    let stella = open_stella_mem();
    let sid = seed_session(&stella, "output_log_1.txt");

    // 対象日 (2026-06-03): WorldB が先、次に WorldA、その後 WorldB を再訪
    stella
        .execute_batch(&format!(
            "
            INSERT INTO visits (id, session_id, world_name, instance_id, join_time, leave_time) VALUES
                (1, {sid}, 'WorldB', 'inst1', '2026-06-03 20:00:00', '2026-06-03 20:30:00'),
                (2, {sid}, 'WorldA', 'inst2', '2026-06-03 21:00:00', '2026-06-03 21:30:00'),
                (3, {sid}, 'WorldB', 'inst3', '2026-06-03 22:00:00', '2026-06-03 22:30:00'),
                (4, {sid}, 'OtherDayWorld', 'inst4', '2026-06-04 20:00:00', '2026-06-04 21:00:00');

            INSERT INTO find_users (vrchat_id, account_name) VALUES
                ('usr_self', 'SelfUser'),
                ('usr_z', 'Zeta'),
                ('usr_a', 'Alpha'),
                ('usr_other', 'OtherDayUser');

            INSERT INTO with_users (visit_id, vrchat_id, is_self, join_time) VALUES
                (1, 'usr_self', 1, '2026-06-03 20:00:00'),
                (1, 'usr_z',    0, '2026-06-03 20:05:00'),
                (2, 'usr_z',    0, '2026-06-03 21:05:00'),
                (2, 'usr_a',    0, '2026-06-03 21:10:00'),
                (4, 'usr_other',0, '2026-06-04 20:05:00');
            "
        ))
        .unwrap();

    let chips = extract("2026-06-03", &stella);
    let pairs: Vec<(&str, &str)> = chips
        .iter()
        .map(|c| (c.category.as_str(), c.label.as_str()))
        .collect();

    assert_eq!(
        pairs,
        vec![
            ("world", "WorldB"),
            ("world", "WorldA"),
            ("person", "Alpha"),
            ("person", "Zeta"),
        ]
    );

    // 活動が無い日は空 Vec
    assert!(extract("2026-06-01", &stella).is_empty());
}

use super::*;

#[test]
fn prefers_longest_match_and_excludes_overlapping_shorter_terms() {
    let text = "今日はぷらねっとで遊んだ";
    let worlds = vec!["ぷら".to_string(), "ぷらねっと".to_string()];
    let people: Vec<String> = vec![];

    let matches = find_markers(text, &worlds, &people);
    assert_eq!(matches.len(), 1);
    assert_eq!(matches[0].text, "ぷらねっと");
    assert!(matches[0].kind == MarkerKind::World);
    assert_eq!(matches[0].start, 3);
    assert_eq!(matches[0].end, 8);
}

#[test]
fn prioritizes_person_over_world_on_same_or_overlapping_span() {
    let text = "AliceとAliceWorldに行った";
    let worlds = vec!["Alice".to_string(), "AliceWorld".to_string()];
    let people = vec!["Alice".to_string()];

    // Person ループが World ループより先に走るため、両方の "Alice" が Person として確保され、
    // 後続の "AliceWorld" は "Alice" と重複するため採用されない。
    let matches = find_markers(text, &worlds, &people);
    assert_eq!(matches.len(), 2);
    assert!(matches.iter().all(|m| m.kind == MarkerKind::Person));
    assert_eq!(matches[0].start, 0);
    assert_eq!(matches[0].end, 5);
    assert_eq!(matches[1].start, 6);
    assert_eq!(matches[1].end, 11);
}

#[test]
fn computes_unicode_scalar_offsets_with_japanese_and_4byte_emoji() {
    // "🎉" (1 scalar, 4 bytes) + "今日" (2) + "Alice" (5) + "🌌" (1) + "茶室" (2)
    let text = "🎉今日Alice🌌茶室";
    let worlds = vec!["茶室".to_string(), String::new()];
    let people = vec!["Alice".to_string(), String::new()];

    let matches = find_markers(text, &worlds, &people);
    assert_eq!(matches.len(), 2);

    // 結果が start 昇順であること
    assert_eq!(matches[0].text, "Alice");
    assert!(matches[0].kind == MarkerKind::Person);
    assert_eq!((matches[0].start, matches[0].end), (3, 8));

    assert_eq!(matches[1].text, "茶室");
    assert!(matches[1].kind == MarkerKind::World);
    assert_eq!((matches[1].start, matches[1].end), (9, 11));
}

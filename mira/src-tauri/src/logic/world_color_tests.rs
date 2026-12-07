use super::*;

fn palette_hex_list() -> Vec<String> {
    PALETTE
        .iter()
        .map(|(r, g, b)| format!("#{r:02x}{g:02x}{b:02x}"))
        .collect()
}

#[test]
fn generate_color_is_deterministic_and_returns_valid_palette_hex() {
    let valid = palette_hex_list();

    for input in [
        "",
        "VRChat Home",
        "日本語ワールド",
        "🌌🎉 Emoji World",
        "wrld_12345",
    ] {
        let c1 = generate_color(input);
        let c2 = generate_color(input);
        assert_eq!(c1, c2);
        assert_eq!(c1.len(), 7);
        assert!(c1.starts_with('#'));
        assert!(valid.contains(&c1), "unexpected color {c1} for {input}");
    }
}

#[test]
fn generate_color_distributes_across_multiple_palette_entries() {
    let distinct: std::collections::HashSet<String> = (0..50)
        .map(|i| generate_color(&format!("World-{i}")))
        .collect();
    assert!(distinct.len() >= 6);
}

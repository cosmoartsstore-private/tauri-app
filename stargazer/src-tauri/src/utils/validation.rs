//! JSON設定と各種入力の検証から共有する、副作用を持たない判定処理。

pub(crate) fn has_exact_json_keys(value: &serde_json::Value, expected: &[&str]) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    object.len() == expected.len() && expected.iter().all(|key| object.contains_key(*key))
}

pub(crate) fn is_json_integer_in_range(value: &serde_json::Value, min: i64, max: i64) -> bool {
    value.as_i64().is_some_and(|number| number >= min && number <= max)
}

pub(crate) fn is_hex_color(value: &str) -> bool {
    let hex = value.trim().strip_prefix('#').unwrap_or(value.trim());
    matches!(hex.len(), 3 | 6) && hex.bytes().all(|byte| byte.is_ascii_hexdigit())
}

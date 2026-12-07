use super::{errors, logging};

#[test]
fn redact_reports_unicode_scalar_count_without_leaking_content() {
    assert_eq!(logging::redact(""), "<redacted:0>");
    assert_eq!(logging::redact("abc"), "<redacted:3>");
    assert_eq!(logging::redact("ワールド名"), "<redacted:5>");
    assert_eq!(logging::redact("🎉a"), "<redacted:2>");
}

#[test]
fn db_err_returns_only_context_and_hides_internal_error_detail() {
    let handler = errors::db_err::<&str>("journal", "メモの保存に失敗しました");
    let msg = handler("UNIQUE constraint failed: secret_value");
    assert_eq!(msg, "メモの保存に失敗しました");
    assert!(!msg.contains("secret_value"));
}

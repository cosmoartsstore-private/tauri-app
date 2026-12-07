/// コマンド層の汎用エラーメッセージを整形する。
///
/// # 引数
/// * `context` - 操作内容を表す説明文。
/// * `err` - 付加する元エラー値。
///
/// # 戻り値
/// UI 向けコマンドエラーに適した結合エラー文字列。
pub fn command_err<E: std::fmt::Display>(context: &str, err: E) -> String {
    format!("{context}: {err}")
}

/// オープン失敗時のエラーメッセージを整形する。
///
/// # 引数
/// * `path` - オープンに失敗したパス。
/// * `err` - 元エラー値。
///
/// # 戻り値
/// コンテキスト付きエラー文字列。
pub fn command_open_err<E: std::fmt::Display>(path: &std::path::Path, err: E) -> String {
    command_err(&crate::messages::utils::command_open_err_open_failed(&path.display()), err)
}

/// 読み取り失敗時のエラーメッセージを整形する。
///
/// # 引数
/// * `path` - 読み取りに失敗したパス。
/// * `err` - 元エラー値。
///
/// # 戻り値
/// コンテキスト付きエラー文字列。
pub fn command_read_err<E: std::fmt::Display>(path: &std::path::Path, err: E) -> String {
    command_err(&crate::messages::utils::command_read_err_read_failed(&path.display()), err)
}

/// 作成失敗時のエラーメッセージを整形する。
///
/// # 引数
/// * `path` - 作成に失敗したパス。
/// * `err` - 元エラー値。
///
/// # 戻り値
/// コンテキスト付きエラー文字列。
pub fn command_create_err<E: std::fmt::Display>(path: &std::path::Path, err: E) -> String {
    command_err(&crate::messages::utils::command_create_err_create_failed(&path.display()), err)
}

/// 削除失敗時のエラーメッセージを整形する。
///
/// # 引数
/// * `path` - 削除に失敗したパス。
/// * `err` - 元エラー値。
///
/// # 戻り値
/// コンテキスト付きエラー文字列。
pub fn command_remove_err<E: std::fmt::Display>(path: &std::path::Path, err: E) -> String {
    command_err(&crate::messages::utils::command_remove_err_delete_failed(&path.display()), err)
}

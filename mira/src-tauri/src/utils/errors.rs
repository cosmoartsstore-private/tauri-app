//! コマンド層 / DB 層で繰り返し書かれるログ出力と UI 向けエラー整形を集約する。

use super::logging;

/// DB 操作の失敗を `[ERROR][module] context: err` 形式でログに残し、
/// UI 向けには `context` のみを返すクロージャを生成する。
pub fn db_err<E: std::fmt::Display>(module: &'static str, context: &'static str) -> impl Fn(E) -> String {
    move |err: E| {
        logging::log_error(module, &format!("{context}: {err}"));
        context.to_string()
    }
}

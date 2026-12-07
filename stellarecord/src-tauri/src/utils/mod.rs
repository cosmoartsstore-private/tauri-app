//! 共通ユーティリティ（エラー整形、ファイル共有読込・検証、運用ログ・イベント送出）。

mod errors;
mod io;
mod logging;

#[allow(clippy::wildcard_imports)]
pub use errors::*;
#[allow(clippy::wildcard_imports)]
pub use io::*;
#[allow(clippy::wildcard_imports)]
pub use logging::*;

#[cfg(test)]
mod utils_tests;

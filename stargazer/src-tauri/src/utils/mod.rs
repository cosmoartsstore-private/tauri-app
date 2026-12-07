//! JSON 設定と各種入力の検証から共有する、副作用を持たない判定処理モジュール。

pub(crate) mod validation;

#[allow(unused_imports, clippy::wildcard_imports)]
pub(crate) use validation::*;

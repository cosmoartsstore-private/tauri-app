//! Tauri に `manage()` させる共有 DB ステートと、両 DB への接続・マイグレーションモジュール。

pub mod migrations;
pub mod mira_db;
pub mod state;
pub mod stellarecord_db;
#[cfg(test)]
pub(crate) mod test_fixtures;

#[allow(clippy::wildcard_imports)]
pub use state::*;

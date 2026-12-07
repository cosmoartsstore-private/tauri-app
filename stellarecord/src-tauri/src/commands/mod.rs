//! Frontendから `invoke()` で呼び出される Tauri v2 コマンドハンドラ。

pub(crate) mod archive;
pub(crate) mod common;
pub(crate) mod database;
pub(crate) mod import;
pub(crate) mod registry;
pub(crate) mod settings;

#[allow(unused_imports, clippy::wildcard_imports)]
pub(crate) use common::*;

#[cfg(test)]
include!("commands_tests.rs");

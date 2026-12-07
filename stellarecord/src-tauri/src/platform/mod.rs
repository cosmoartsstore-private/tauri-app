//! OS 固有処理（パニックフック、設定レジストリ、ファイルダイアログ、アイコン抽出、プロセス起動）。

pub mod config;
mod windows;

#[allow(clippy::wildcard_imports)]
pub use windows::*;

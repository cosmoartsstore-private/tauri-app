//! `StellaRecord` Tauri Backend。
//!
//! `VRChat` ログデータを管理する Tauri v2 デスクトップアプリの Rust 側。
//! 以下のモジュールを提供する:
//!
//! - **commands** -- React Frontendから呼び出される Tauri IPC コマンドハンドラ。
//! - **db** -- `SQLite` スキーマ定義と初期化。
//! - **logic** -- `VRChat` ログ解析・パーサ・同席集計パイプライン。
//! - **models** -- `Backend`と`Frontend`間でやり取りする共有データ構造体。
//! - **platform** -- Windows 固有のユーティリティ（パニックフック、registry 設定、
//!   ファイルダイアログ、プロセス起動）。
//! - **utils** -- ログ出力、エラー整形、registry参照、イベント送信ヘルパー。

// `output_log_*.txt` の大小区別比較は意図通り。
#![allow(clippy::case_sensitive_file_extension_comparisons)]

pub(crate) mod messages;

pub mod commands;
pub mod constants;
pub mod db;
pub mod logic;
pub mod models;
pub mod platform;
pub mod utils;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// 長時間実行される解析タスクの共有状態。
///
/// キャンセルフラグと実行中フラグを `AtomicBool` で保持し、Frontendの
/// 表示状態に依存せずBackend境界で取り込みワーカーを1本に制限する。
pub struct AnalyzeCancelStatus {
    pub cancel: Arc<AtomicBool>,
    pub running: Arc<AtomicBool>,
}

/// `StellaRecord` Tauri アプリケーションを構築し実行する。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }

    let app = builder
        .plugin(tauri_plugin_opener::init())
        .manage(AnalyzeCancelStatus { cancel: Arc::new(AtomicBool::new(false)), running: Arc::new(AtomicBool::new(false)) })
        .invoke_handler(tauri::generate_handler![
            commands::archive::list_archive_files,
            commands::archive::read_archive_log_viewer,
            commands::archive::get_storage_status,
            commands::archive::open_folder,
            commands::archive::get_deletable_source_logs,
            commands::archive::delete_source_logs,
            commands::archive::pick_log_files,
            commands::archive::read_external_log_viewer,
            commands::database::get_db_tables,
            commands::database::get_db_table_data,
            commands::import::launch_enhanced_import,
            commands::import::launch_startup_archive_import,
            commands::import::cancel_analyze,
            commands::registry::launch_external_app,
            commands::registry::show_app_in_folder,
            commands::registry::pick_exe_file,
            commands::registry::extract_exe_display_name,
            commands::registry::register_app,
            commands::registry::unregister_app,
            commands::settings::get_management_settings,
            commands::settings::save_management_settings,
            commands::settings::get_startup_import_settings,
            commands::settings::change_source_log_directory,
            commands::settings::save_startup_import_preference,
            commands::settings::read_registry_catalog,
            commands::common::log_client_error,
        ])
        .setup(|app| {
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default()).title(constants::APP_DISPLAY_NAME).inner_size(1280.0, 800.0).maximized(true);

            if let Some(install_dir) = utils::get_stellarecord_install_dir() {
                builder = builder.data_directory(install_dir.join(constants::DATA_DIRECTORY).join("EBWebView"));
            }

            builder.build()?;

            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(err) = app {
        let msg = messages::backend::run_failed(&err);
        utils::log_err(&msg);
        show_error_dialog(&msg);
        std::process::exit(1);
    }
}

/// 致命的エラーを Windows メッセージボックスで表示する。
#[cfg(windows)]
fn show_error_dialog(msg: &str) {
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let text = HSTRING::from(msg);
    let caption = HSTRING::from(constants::APP_NAME);
    unsafe {
        MessageBoxW(None, &text, &caption, MB_ICONERROR | MB_OK);
    }
}

#[cfg(not(windows))]
fn show_error_dialog(_msg: &str) {}

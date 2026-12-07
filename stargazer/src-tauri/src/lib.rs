#![warn(clippy::print_stderr)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::print_stdout, clippy::print_stderr, clippy::dbg_macro, clippy::too_many_lines, clippy::pedantic))]

mod commands;
mod constants;
mod db;
mod logic;
pub(crate) mod messages;
mod models;
mod platform;
mod utils;

use platform::paths::{cleanup_in_progress_sessions, resolve_webview_data_root, STARTUP_SESSION_CLEANUP_ERROR};
use tauri::Manager;

// Tauri の generate_handler! が lib.rs 内の識別子からコマンド本体とマクロ定義を解決できるよう再公開する。
#[allow(clippy::wildcard_imports)]
use commands::backup::*;
#[allow(clippy::wildcard_imports)]
use commands::device_settings::*;
#[allow(clippy::wildcard_imports)]
use commands::event::*;
#[allow(clippy::wildcard_imports)]
use commands::session::*;
#[allow(clippy::wildcard_imports)]
use commands::stellarecord::*;

#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use constants::*;
#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use db::session_store::*;
#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use db::*;
#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use logic::lottery_matching::*;
#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use models::*;
#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use platform::paths::*;
#[cfg(test)]
#[allow(unused_imports)]
use rusqlite::OptionalExtension;
#[cfg(test)]
#[allow(unused_imports)]
use std::collections::{HashMap, HashSet};
#[cfg(test)]
#[allow(unused_imports)]
use std::fs::{File, OpenOptions};
#[cfg(test)]
#[allow(unused_imports)]
use std::io::{Read, Write};
#[cfg(test)]
#[allow(unused_imports)]
use std::path::{Path, PathBuf};
#[cfg(test)]
#[allow(unused_imports)]
use std::process::Command;
#[cfg(test)]
#[allow(unused_imports)]
use std::sync::atomic::Ordering;
#[cfg(test)]
#[allow(unused_imports)]
use std::sync::Mutex;
#[cfg(test)]
#[allow(unused_imports)]
use std::time::Duration;
#[cfg(test)]
#[allow(unused_imports, clippy::wildcard_imports)]
use utils::*;

pub fn run() {
    let webview_data_dir = resolve_webview_data_root();
    // 事前作成に失敗してもWebView側の作成可否へ委ね、アプリ起動を継続する。
    let _ = std::fs::create_dir_all(&webview_data_dir);
    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", webview_data_dir.to_string_lossy().to_string());

    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        // 二重起動したプロセスが、先に起動している側の操作中セッションを破棄しないようにする。
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }

    match builder
        .plugin(tauri_plugin_dialog::init())
        // 外部URL起動は検証付きRust command経由に限定し、`<a target="_blank">` の既定挙動を横取りしない。
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .setup(|_| {
            // 主プロセスの確定後にだけ、前回の強制終了で残った未保存セッションを回収する。
            let _ = STARTUP_SESSION_CLEANUP_ERROR.set(cleanup_in_progress_sessions().err());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            register_to_stellarecord,
            unregister_from_stellarecord,
            check_stellarecord_available,
            list_events,
            get_startup_session_cleanup_error,
            verify_event_shared_db,
            list_event_saved_lottery_results,
            list_event_saved_matching_results,
            get_event_saved_matching_result,
            create_import_session_atomic,
            create_session_from_saved_lottery_atomic,
            discard_session,
            verify_session_db,
            load_applicants,
            get_cast_attendance_history,
            get_cast_attendance_record_dates,
            has_cast_attendance_for_date,
            get_all_casts,
            get_all_caution_users,
            upsert_caution_user_atomic,
            delete_caution_user_atomic,
            get_lottery_results,
            get_session_workflow_row,
            get_event_setting,
            set_event_setting_atomic,
            persist_applicants_atomic,
            update_applicant_cast_preferences_atomic,
            delete_applicant_atomic,
            persist_session_workflow_state_atomic,
            replace_applicant_guarantees_atomic,
            insert_cast_atomic,
            update_cast_fields_atomic,
            set_all_cast_presence_atomic,
            rename_cast_atomic,
            delete_cast_atomic,
            record_cast_attendance_atomic,
            get_event_meta,
            get_event_meta_read_only,
            set_event_meta_atomic,
            replace_lottery_results_atomic,
            save_lottery_result_atomic,
            save_matching_result_atomic,
            create_data_backup_archive,
            get_device_settings,
            set_device_setting,
            get_data_restore_token,
            prepare_data_backup_restore,
            cancel_prepared_data_backup_restore,
            commit_prepared_data_backup_restore,
            create_event,
            delete_event,
            rename_event,
            open_external_url,
        ])
        .build(tauri::generate_context!())
    {
        Ok(app) => app.run(|_, _| {}),
        Err(_) => std::process::exit(1),
    }
}

#[cfg(test)]
include!("tests/lib_tests.rs");

//! Mira バックエンドのエントリポイント。
//! - DB 初期化 (Mira DB は書込可能、STELLA DB は読込専用で接続)
//! - `WebView2` のユーザーデータディレクトリを Mira の Data 配下に固定
//! - 全 Tauri コマンドを `invoke_handler` に登録して起動

mod commands;
mod constants;
mod db;
mod logic;
mod messages;
mod models;
mod utils;

use constants::{MAX_SINGLE_INSTANCE_ARGS, MAX_SINGLE_INSTANCE_ARG_LEN, WEBVIEW_DATA_DIRECTORY};
use tauri::Manager;
use utils::logging;

/// Tauri アプリの起動本体。main.rs から 1 回だけ呼ばれる。
/// DB を先に初期化して `manage()` で共有し、WebView2 のキャッシュ位置を環境変数で誘導してから起動する。
/// 起動失敗は panic させず stderr に記録して正常 return する。
pub fn run() {
    let db_state = match db::initialize() {
        Ok(s) => s,
        Err(e) => {
            logging::log_error("app", &format!("Mira DB の初期化に失敗しました: {e}"));
            return;
        }
    };

    // WebView2 のユーザーデータ (Cookie / キャッシュ) を Mira の Data 配下に固定し、
    // インストーラ/アンインストーラで一括管理できるようにする。
    let webview_data_dir = db::mira_db::resolve_data_root().join(WEBVIEW_DATA_DIRECTORY);
    std::fs::create_dir_all(&webview_data_dir).ok();
    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", webview_data_dir.to_string_lossy().to_string());

    let result = tauri::Builder::default()
        // 多重起動防止: 2 つ目のインスタンスは即時 exit させ、初回インスタンスのウィンドウを前面化する。
        // CLI 引数は現状使用しないが、過大な引数入力は上限チェックで早期に無視する。
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let arg_count = args.len();
            if arg_count > MAX_SINGLE_INSTANCE_ARGS {
                logging::log_warn("single-instance", &format!("引数数が上限超過 ({arg_count} > {MAX_SINGLE_INSTANCE_ARGS}); 無視します"));
            } else if args.iter().any(|a| a.len() > MAX_SINGLE_INSTANCE_ARG_LEN) {
                logging::log_warn("single-instance", &format!("引数長が上限 ({MAX_SINGLE_INSTANCE_ARG_LEN} chars) 超過; 無視します"));
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(db_state)
        // 全 plugin / manage / invoke_handler 登録完了の節目を INFO ログに残す。
        .setup(|_app| {
            logging::log_info("app", "startup_completed");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::startup::get_startup_info,
            commands::startup::get_pending_notifications,
            commands::startup::dismiss_notification,
            commands::startup::mark_review_seen,
            commands::journal::get_week_lane_data,
            commands::journal::get_day_focus_data,
            commands::journal::save_day_memo,
            commands::journal::add_manual_marker,
            commands::journal::remove_manual_marker,
            commands::calendar::get_month_data,
            commands::calendar::add_event,
            commands::calendar::remove_event,
            commands::calendar::update_calendar_event,
            commands::settings::get_settings,
            commands::settings::set_setting,
            commands::settings::set_view_hour_range,
            commands::reminder::check_due_reminders,
            commands::snapshot::get_snapshot_summary,
            commands::stellarecord::check_stellarecord_available,
            commands::stellarecord::register_to_stellarecord,
            commands::stellarecord::unregister_from_stellarecord,
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        logging::log_error("app", &format!("Mira の起動に失敗しました: {err}"));
    }
}

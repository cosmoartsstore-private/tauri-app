//! Rust 側の表示文言とエラー詳細の型付き定義。

pub mod parse_setting_json {
    use std::fmt::Display;

    pub fn backup_device_settings_invalid(setting_name: &dyn Display) -> String {
        format!("バックアップ内の端末設定 '{setting_name}' が不正です")
    }
}

pub mod validate_theme_customization_setting {
    pub const BACKUP_THEME_SETTINGS_INVALID: &str = "バックアップ内のテーマカラー設定が現行形式ではありません";
}

pub mod validate_import_mapping_setting {
    pub const BACKUP_IMPORT_MAPPING_SETTINGS_INVALID: &str = "バックアップ内の取込列設定が現行形式ではありません";
}

pub mod validate_applicant_display_column_setting {
    pub const BACKUP_APPLICANT_DISPLAY_SETTINGS_INVALID: &str = "バックアップ内の応募データ表示項目設定が現行形式ではありません";
    pub const BACKUP_APPLICANT_DISPLAY_SETTINGS_DUPLICATE: &str = "バックアップ内の応募データ表示項目設定が重複しています";
}

pub mod validate_device_setting_values {
    pub const BACKUP_THEME_SETTINGS_INVALID: &str = "バックアップ内のテーマ設定が現行形式ではありません";
    pub const BACKUP_EVENT_SETTINGS_INVALID: &str = "バックアップ内の最終使用イベント設定が現行形式ではありません";
}

pub mod validate_device_settings {
    pub const BACKUP_EVENT_MISSING: &str = "バックアップ内の最終使用イベントがイベントデータに存在しません";
}

pub mod read_device_settings_connection {
    use std::fmt::Display;

    pub fn save_device_settings_verify_failed(error: &dyn Display) -> String {
        format!("保存済み端末設定の形式を確認できませんでした: {error}")
    }
    pub const SAVE_DEVICE_SETTINGS_INVALID: &str = "保存済み端末設定が現行形式ではありません。設定は変更していません";
    pub fn save_device_settings_read_failed(error: &dyn Display) -> String {
        format!("保存済み端末設定を読み取れませんでした: {error}")
    }
    pub const INVALID_DEVICE_SETTINGS_FORMAT: &str = "保存済み端末設定が現行形式ではありません";
}

pub mod read_device_settings_at {
    use std::fmt::Display;

    pub fn device_settings_destination_save_verify_failed(error: &dyn Display) -> String {
        format!("端末設定の保存先を確認できませんでした: {error}")
    }
    pub fn device_settings_verify_failed(error: &dyn Display) -> String {
        format!("端末設定の形式を確認できませんでした: {error}")
    }
    pub const DEVICE_SETTINGS_INVALID: &str = "このDataの端末設定は現行形式ではありません。Dataと設定は変更していません";
    pub fn save_device_settings_open_failed(error: &dyn Display) -> String {
        format!("保存済み端末設定を開けませんでした: {error}")
    }
    pub fn device_settings_prepare_failed(error: &dyn Display) -> String {
        format!("端末設定の読取りを準備できませんでした: {error}")
    }
}

pub mod persist_device_settings_at {
    use std::fmt::Display;

    pub const SAVE_DEVICE_SETTINGS_INVALID: &str = "保存する端末設定が現行形式ではありません";
    pub fn device_settings_destination_save_verify_failed(error: &dyn Display) -> String {
        format!("端末設定の保存先を確認できませんでした: {error}")
    }
    pub fn device_settings_destination_save_create_failed(error: &dyn Display) -> String {
        format!("端末設定の保存先を作成できませんでした: {error}")
    }
    pub fn device_settings_file_create_failed(error: &dyn Display) -> String {
        format!("端末設定の一時ファイルを作成できませんでした: {error}")
    }
    pub fn device_settings_save_open_failed(error: &dyn Display) -> String {
        format!("端末設定を保存用に開けませんでした: {error}")
    }
    pub fn device_settings_save_prepare_failed(error: &dyn Display) -> String {
        format!("端末設定の保存を準備できませんでした: {error}")
    }
    pub fn device_settings_prepare_failed(error: &dyn Display) -> String {
        format!("端末設定の確定処理を準備できませんでした: {error}")
    }
    pub fn device_settings_save_begin_failed(error: &dyn Display) -> String {
        format!("端末設定の保存を開始できませんでした: {error}")
    }
    pub fn device_settings_save_serialized_format_create_failed(error: &dyn Display) -> String {
        format!("端末設定の保存形式を作成できませんでした: {error}")
    }
    pub fn device_settings_update_failed(error: &dyn Display) -> String {
        format!("端末設定を更新できませんでした: {error}")
    }
    pub fn device_settings_save_serialized_format_convert_failed(error: &dyn Display) -> String {
        format!("端末設定を保存形式へ変換できませんでした: {error}")
    }
    pub fn device_settings_commit_failed(error: &dyn Display) -> String {
        format!("端末設定を確定できませんでした: {error}")
    }
    pub fn device_settings_publish_failed(error: &dyn Display) -> String {
        format!("端末設定を配置できませんでした: {error}")
    }
}

pub mod set_device_setting {
    pub const BACKUP_RESTORE_DEVICE_SETTINGS_PREPARE_FAILED: &str = "バックアップの復元準備中は端末設定を変更できません";
    pub const DEVICE_SETTINGS_INVALID: &str = "端末設定の項目が現行形式ではありません";
}

pub mod validate_event_name {
    pub const EVENT_TEXT: &str = "イベント名が空です";
    pub const INVALID_EVENT_NAME_CHARACTERS: &str = "イベント名には半角英数字・ハイフン・アンダースコアだけを使用できます";
    pub const EVENT_NAME_TOO_LONG: &str = "イベント名は64文字以下にしてください";
    pub const NAME_DIRECTORY_FAILED: &str = "この名前はWindowsでフォルダー名として使用できません";
}

pub mod validate_timestamp {
    pub const TIMESTAMP_TEXT: &str = "タイムスタンプは14桁である必要があります";
    pub const INVALID_TIMESTAMP_CHARACTERS: &str = "タイムスタンプは数字のみで構成されている必要があります";
}

pub mod validate_required_tables {
    use std::fmt::Display;

    pub fn database_table_missing(database_name: &dyn Display, table: &dyn Display) -> String {
        format!("{database_name}DBに必要なテーブル '{table}' がありません")
    }
}

pub mod validate_schema_queries {
    use std::fmt::Display;

    pub fn database_failed(database_name: &dyn Display, error: &dyn Display) -> String {
        format!("{database_name}DBが現行schemaに一致しません: {error}")
    }
}

pub mod open_connection {
    use std::fmt::Display;

    pub fn database_open_failed(e: &dyn Display) -> String {
        format!("DBを開けませんでした: {e}")
    }
    pub fn database_settings_failed(e: &dyn Display) -> String {
        format!("DB待機設定に失敗しました: {e}")
    }
    pub fn database_connection_setup_failed(e: &dyn Display) -> String {
        format!("DB接続を設定できませんでした: {e}")
    }
}

pub mod create_schema_connection {
    use std::fmt::Display;

    pub fn database_text(arg1: &dyn Display) -> String {
        format!("DBは既に存在します: {arg1}")
    }
    pub const DATABASE_PATH_INVALID: &str = "DBパスが不正です";
    pub fn directory_create_failed(e: &dyn Display) -> String {
        format!("ディレクトリ作成に失敗しました: {e}")
    }
    pub fn database_failed(database_name: &dyn Display, e: &dyn Display) -> String {
        format!("{database_name}DBを初期化できませんでした: {e}")
    }
}

pub mod create_staging_directory {
    use std::fmt::Display;

    pub fn verify_failed(e: &dyn Display) -> String {
        format!("作成先を確認できませんでした: {e}")
    }
    pub fn text(arg1: &dyn Display) -> String {
        format!("作成先は既に存在します: {arg1}")
    }
    pub const DIRECTORY_MISSING: &str = "作成先の親ディレクトリがありません";
    pub fn directory_create_failed(e: &dyn Display) -> String {
        format!("作成先の親ディレクトリを作成できませんでした: {e}")
    }
    pub const DESTINATION_DIRECTORY_NAME_MISSING: &str = "作成先のディレクトリ名がありません";
    pub fn staging_directory_create_failed(error: &dyn Display) -> String {
        format!("作成用の一時ディレクトリを作成できませんでした: {error}")
    }
    pub const DIRECTORY_DUPLICATE: &str = "重複しない作成用ディレクトリ名を確保できませんでした";
}

pub mod create_initialized_directory_atomically {
    use std::fmt::Display;

    pub fn database_commit_failed(e: &dyn Display) -> String {
        format!("DBの確定処理に失敗しました: {e}")
    }
    pub fn verify_failed(e: &dyn Display) -> String {
        format!("作成先を確認できませんでした: {e}")
    }
    pub fn text(arg1: &dyn Display) -> String {
        format!("作成先は既に存在します: {arg1}")
    }
    pub fn publish_failed(e: &dyn Display) -> String {
        format!("完成したデータを配置できませんでした: {e}")
    }
    pub fn directory_delete_failed(error: &dyn Display, cleanup_error: &dyn Display) -> String {
        format!("{error} 一時ディレクトリの削除にも失敗しました: {cleanup_error}")
    }
}

pub mod open_existing_schema_connection {
    use std::fmt::Display;

    pub fn database_missing(arg1: &dyn Display) -> String {
        format!("DBが存在しません: {arg1}")
    }
    pub fn named_database_open_failed(database_name: &dyn Display, e: &dyn Display) -> String {
        format!("{database_name}DBを開けませんでした: {e}")
    }
}

pub mod open_existing_schema_read_only_connection {
    use std::fmt::Display;

    pub fn database_missing(arg1: &dyn Display) -> String {
        format!("DBが存在しません: {arg1}")
    }
    pub fn database_open_failed(e: &dyn Display) -> String {
        format!("DBを読み取り専用で開けませんでした: {e}")
    }
    pub fn database_settings_failed(e: &dyn Display) -> String {
        format!("DB待機設定に失敗しました: {e}")
    }
    pub fn named_database_open_failed(database_name: &dyn Display, e: &dyn Display) -> String {
        format!("{database_name}DBを開けませんでした: {e}")
    }
}

pub mod create_event_shared_db {
    pub const EVENT_TEXT: &str = "イベント共有";
}

pub mod open_event_shared_db {
    pub const EVENT_TEXT: &str = "イベント共有";
}

pub mod open_event_shared_read_only_db {
    pub const EVENT_TEXT: &str = "イベント共有";
}

pub mod write_session_in_progress_marker {
    use std::fmt::Display;

    pub const SESSION_DESTINATION_SAVE_INVALID: &str = "操作中セッションの一時保存先が不正です";
    pub fn session_save_failed(e: &dyn Display) -> String {
        format!("操作中セッションの状態を保存できませんでした: {e}")
    }
}

pub mod open_session_db {
    pub const SESSION_TEXT: &str = "取込セッション";
}

pub mod open_session_read_only_db {
    pub const SESSION_TEXT: &str = "取込セッション";
}

pub mod reject_session_with_saved_result {
    pub const SESSION_VERIFY_FAILED: &str = "作業セッションを確認できませんでした";
    pub const SAVE_RESULT_VERIFY_FAILED: &str = "保存済み結果を確認できませんでした";
    pub const SESSION_RESULT_SAVE_TEXT: &str = "この作業セッションでは既に結果を保存しています";
}

pub mod insert_cast_in_transaction {
    pub const CAST_TEXT: &str = "キャストNG";
}

pub mod validate_session_workflow_state {
    pub const MATCHING_TEXT: &str = "対応していないマッチング方式です";
    pub const LOTTERY_MATCHING_TEXT: &str = "抽選・マッチング条件の数値が範囲外です";
    pub const INVALID: &str = "当日枠の計数単位が不正です";
}

pub mod canonicalize_optional_x_id {
    use std::fmt::Display;

    pub fn invalid(context: &dyn Display, value: &dyn Display) -> String {
        format!("{context}のX ID '{value}' は形式が不正です")
    }
}

pub mod validate_unique_x_ids {
    use std::fmt::Display;

    pub fn text(context: &dyn Display) -> String {
        format!("{context}にX IDが空のデータがあります")
    }
    pub fn invalid(context: &dyn Display, x_id: &dyn Display) -> String {
        format!("{context}に形式が不正なX ID '{x_id}' があります")
    }
    pub fn duplicate(context: &dyn Display, x_id: &dyn Display) -> String {
        format!("{context}に重複するX ID '{x_id}' があります")
    }
}

pub mod validate_applicant_inputs {
    use std::fmt::Display;

    pub fn applicant_cast_failed(arg1: &dyn Display) -> String {
        format!("応募者 '{arg1}' の希望キャスト名とIDの件数が一致しません")
    }
    pub fn empty_preference_has_cast_id(arg1: &dyn Display) -> String {
        format!("応募者 '{arg1}' の空の希望キャストにIDが指定されています")
    }
    pub fn applicant_invalid(arg1: &dyn Display) -> String {
        format!("応募者 '{arg1}' の希望方式が不正です")
    }
}

pub mod reject_lottery_input_session_write {
    pub const SAVE_LOTTERY_RESTORE_APPLICANT_RESTORE_FAILED: &str = "保存済み抽選から復元した応募データと抽選条件は変更できません";
}

pub mod validate_session_workflow_write_access {
    pub const SAVE_LOTTERY_SAVE_FAILED: &str = "保存済み抽選の方式と抽選人数は変更できません";
}

pub mod resolve_applicant_cast_preferences {
    use std::fmt::Display;

    pub fn cast_missing(cast_id: &dyn Display) -> String {
        format!("希望キャストID '{cast_id}' は現在の名簿に存在しません")
    }
}

pub mod apply_applicant_guarantee_diff {
    pub const WINNER_TEXT: &str = "確定当選者一覧";
}

pub mod update_cast_fields_in_connection {
    pub const CAST_TEXT: &str = "キャストNG";
}

pub mod record_cast_attendance_in_connection {
    pub const TEXT: &str = "出席記録日は実在する YYYY-MM-DD 形式の日付で指定してください";
    pub const CAST_DUPLICATE: &str = "出席者一覧に同じキャストが重複しています";
}

pub mod validate_lottery_result_inputs {
    pub const LOTTERY_RESULT_TEXT: &str = "抽選結果";
}

pub mod validate_lottery_result_rows_against_workflow {
    use std::fmt::Display;

    pub const LOTTERY_INVALID: &str = "抽選条件の抽選人数が不正です";
    pub const APPLICANT_INVALID: &str = "応募者の確定当選区分が不正です";
    pub fn lottery_limit_exceeded(lottery_count: &dyn Display, candidate_count: &dyn Display) -> String {
        format!("抽選人数（{lottery_count}名）が抽選候補数（{candidate_count}名）を超えています")
    }
    pub fn winner_invalid(arg1: &dyn Display) -> String {
        format!("当選者 '{arg1}' のX IDは形式が不正です")
    }
    pub fn winner_session_missing(arg1: &dyn Display) -> String {
        format!("当選者 '{arg1}' は現在の取込セッションに存在しません")
    }
    pub fn winner_applicant_commit_failed(arg1: &dyn Display) -> String {
        format!("当選者 '{arg1}' の確定当選区分が応募者データと一致しません")
    }
    pub fn lottery_result_winner_settings_failed(drawn_result_count: &dyn Display, lottery_count: &dyn Display) -> String {
        format!("抽選結果の抽選当選者数（{drawn_result_count}名）が設定された抽選人数（{lottery_count}名）と一致しません")
    }
    pub fn lottery_result_winner_applicant_commit_failed(guaranteed_result_count: &dyn Display, guaranteed_count: &dyn Display) -> String {
        format!("抽選結果の確定当選者数（{guaranteed_result_count}名）が応募者データの確定当選者数（{guaranteed_count}名）と一致しません")
    }
    pub const LOTTERY_RESULT_SAVE_LIMIT_EXCEEDED: &str = "抽選結果の件数が保存可能な範囲を超えています";
}

pub mod read_current_lottery_result_rows {
    pub const LOTTERY_RESULT_APPLICANT_TEXT: &str = "抽選結果が存在しない応募者を参照しています";
    pub const LOTTERY_RESULT_INVALID: &str = "抽選結果の確定当選区分が不正です";
}

pub mod validate_stored_applicant_x_ids {
    pub const APPLICANT_TEXT: &str = "応募者一覧";
}

pub mod replace_lottery_rows_in_transaction {
    use std::fmt::Display;

    pub fn winner_invalid(arg1: &dyn Display) -> String {
        format!("当選者 '{arg1}' のX IDは形式が不正です")
    }
    pub fn winner_session_missing(arg1: &dyn Display) -> String {
        format!("当選者 '{arg1}' は現在の取込セッションに存在しません")
    }
}

pub mod read_session_applicant_snapshot {
    pub const APPLICANT_INVALID: &str = "応募者の確定当選区分が不正です";
    pub const CAST_INVALID: &str = "希望キャストの順序が不正です";
    pub const CAST_DUPLICATE: &str = "希望キャストの順序が重複しています";
}

pub mod validate_saved_lottery_snapshot {
    pub const SAVE_LOTTERY_APPLICANT_INVALID: &str = "保存済み抽選の応募データが不正です";
    pub const SAVE_LOTTERY_APPLICANT_TEXT: &str = "保存済み抽選の応募者一覧";
    pub const SAVE_LOTTERY_WINNER_INVALID: &str = "保存済み抽選の当選者データが不正です";
    pub const SAVE_LOTTERY_HEADER_SAVE_FAILED: &str = "保存済み抽選の見出しと条件が一致しません";
    pub const INVALID_SAVED_WINNER_ID: &str = "保存済み抽選の当選者X IDが不正です";
    pub const SAVE_LOTTERY_WINNER_APPLICANT_MISSING: &str = "保存済み抽選の当選者が応募者一覧に存在しません";
    pub const SAVED_WINNER_TYPE_MISMATCH: &str = "保存済み抽選の確定当選区分が応募者データと一致しません";
    pub const SAVE_LOTTERY_HEADER_WINNER_SAVE_FAILED: &str = "保存済み抽選の見出しと当選者データが一致しません";
}

pub mod read_validated_saved_lottery_result {
    pub const SAVE_LOTTERY_RESULT_SAVE_FAILED: &str = "保存済み抽選結果を特定できません";
    pub const SAVED_LOTTERY_RESULT_READ_FAILED: &str = "保存済み抽選結果を読み込めませんでした";
    pub const SAVE_LOTTERY_RESULT_MISSING: &str = "保存済み抽選結果が見つかりません";
    pub const SAVE_LOTTERY_RESULT_DISPLAY_TEXT: &str = "保存済み抽選結果の表示データが壊れています";
}

pub mod save_lottery_result_in_connections {
    use std::fmt::Display;

    pub const LOTTERY_RESULT_SAVE_INVALID: &str = "抽選結果の保存名が不正です";
    pub const LOTTERY_RESULT_SAVE_FAILED: &str = "抽選結果を保存できませんでした";
    pub const SESSION_VERIFY_FAILED: &str = "作業セッションを確認できませんでした";
    pub const SAVE_RESULT_VERIFY_FAILED: &str = "保存済み結果を確認できませんでした";
    pub const SESSION_RESULT_SAVE_TEXT: &str = "この作業セッションでは既に結果を保存しています";
    pub const LOTTERY_RESULT_SAVE_BEGIN_FAILED: &str = "抽選結果の保存準備を開始できませんでした";
    pub const LOTTERY_VERIFY_FAILED: &str = "抽選条件を確認できませんでした";
    pub const CURRENT_LOTTERY_RESULT_MISSING: &str = "現在の条件で確定した抽選結果がないため保存できません";
    pub const LOTTERY_RESULT_FAILED: &str = "抽選結果を読み込めませんでした";
    pub const SAVE_LOTTERY_RESULT_MISSING: &str = "保存できる抽選結果がありません";
    pub const LOTTERY_RESULT_VERIFY_FAILED: &str = "抽選結果を確認できませんでした";
    pub const APPLICANT_SAVE_SERIALIZED_FORMAT_CONVERT_FAILED: &str = "応募データを保存形式へ変換できませんでした";
    pub const LOTTERY_SAVE_SERIALIZED_FORMAT_CONVERT_FAILED: &str = "抽選条件を保存形式へ変換できませんでした";
    pub fn lottery_result_save_serialized_format_convert_failed(e: &dyn Display) -> String {
        format!("抽選結果を保存形式へ変換できませんでした: {e}")
    }
    pub const LOTTERY_RESULT_SAVE_COMMIT_FAILED: &str = "抽選結果の保存準備を確定できませんでした";
    pub const RESULT_SAVE_TRANSACTION_BEGIN_FAILED: &str = "抽選結果の保存を開始できませんでした";
    pub const RESULT_SAVE_TRANSACTION_COMMIT_FAILED: &str = "抽選結果の保存を確定できませんでした";
}

pub mod invalid_matching_snapshot {
    use std::fmt::Display;

    pub fn matching_result_save_invalid(reason: &dyn Display) -> String {
        format!("マッチング結果の保存データが不正です: {reason}")
    }
}

pub mod validate_matching_snapshot_assignment {
    pub const CAST_TEXT: &str = "存在しないキャストを参照しています";
    pub const ABSENT_CAST_ASSIGNED: &str = "欠席扱いのキャストを割り当てています";
    pub const INVALID: &str = "希望順位が不正です";
    pub const ROTATION_INVALID: &str = "ローテーション番号が不正です";
    pub const SCORE_INVALID: &str = "評価点が不正です";
    pub const MISSING: &str = "NG判定の理由がありません";
}

pub mod validate_matching_snapshot_assignments {
    pub const CAST_ROUND_TEXT: &str = "同じキャストが複数のラウンドへ割り当てられています";
}

pub mod validate_matching_snapshot_structure {
    pub const SAVE_MATCHING_TEXT: &str = "保存できないマッチング方式です";
    pub const SAVE_MATCHING_RESULT_MISSING: &str = "保存できるマッチング結果がありません";
    pub const FAILED: &str = "形式が現在のアプリに対応していません";
    pub const WINNER_APPLICANT_FAILED: &str = "当選者数と応募者データの件数が一致しません";
    pub const CAST_TABLE_MISSING: &str = "キャストまたはテーブルのデータがありません";
    pub const CAST_INVALID: &str = "キャスト情報が不正です";
    pub const INVALID_CAST_NG_ACCOUNT_ID: &str = "キャストNGのX IDが不正です";
    pub const CAST_DUPLICATE: &str = "キャストIDが重複しています";
    pub const APPLICANT_INVALID: &str = "応募者のX IDが不正です";
    pub const APPLICANT_TEXT: &str = "割り当てがない応募者が含まれています";
    pub const APPLICANT_DUPLICATE: &str = "応募者のX IDが重複しています";
    pub const TABLE_INVALID: &str = "テーブル番号が不正です";
    pub const TABLE_APPLICANT_INVALID: &str = "テーブルの応募者X IDが不正です";
    pub const TABLE_WINNER_TEXT: &str = "テーブルに当選者以外が含まれています";
    pub const APPLICANT_TABLE_FAILED: &str = "応募者とテーブルの割り当てが一致しません";
    pub const APPLICANT_ASSIGNED_TO_MULTIPLE_TABLES: &str = "同じ応募者が複数のテーブルに割り当てられています";
    pub const TABLE_APPLICANT_TEXT: &str = "テーブルに割り当てられていない応募者がいます";
    pub const SCORE_FAILED: &str = "割り当てと評価集計が一致しません";
}

pub mod validate_matching_snapshot_against_current_lottery {
    pub const APPLICANT_VERIFY_FAILED: &str = "応募データを確認できませんでした";
    pub const WINNER_VERIFY_FAILED: &str = "当選者を確認できませんでした";
    pub const WINNER_FAILED: &str = "現在の当選者数と一致しません";
    pub const WINNER_INVALID: &str = "現在の当選者X IDが不正です";
    pub const APPLICANT_INVALID: &str = "応募者のX IDが不正です";
    pub const WINNER_APPLICANT_FAILED: &str = "現在の当選者と応募者データが一致しません";
}

pub mod validate_matching_snapshot_against_current_casts {
    pub const CAST_VERIFY_FAILED: &str = "現在のキャストNG条件を確認できませんでした";
    pub const CURRENT_CAST_CONDITIONS_READ_FAILED: &str = "現在のキャスト条件を確認できませんでした";
    pub const MATCHING_CAST_SAVE_FAILED: &str = "マッチング実行後にキャスト名簿・出席・NG条件が変更されたため保存できません";
}

pub mod read_validated_matching_snapshot {
    pub const SAVE_MATCHING_RESULT_DISPLAY_TEXT: &str = "保存済みマッチング結果の表示データが壊れています";
}

pub mod save_matching_result_in_connections {
    use std::fmt::Display;

    pub const MATCHING_RESULT_SAVE_INVALID: &str = "マッチング結果の保存名が不正です";
    pub fn matching_result_save_serialized_format_convert_failed(e: &dyn Display) -> String {
        format!("マッチング結果を保存形式へ変換できませんでした: {e}")
    }
    pub const SESSION_VERIFY_FAILED: &str = "作業セッションを確認できませんでした";
    pub const SAVE_RESULT_VERIFY_FAILED: &str = "保存済み結果を確認できませんでした";
    pub const SESSION_RESULT_SAVE_TEXT: &str = "この作業セッションでは既に結果を保存しています";
    pub const MATCHING_RESULT_SAVE_BEGIN_FAILED: &str = "マッチング結果の保存を開始できませんでした";
    pub const LOTTERY_VERIFY_FAILED: &str = "抽選条件を確認できませんでした";
    pub const LOTTERY_RESULT_MATCHING_SAVE_FAILED: &str = "現在の抽選結果と一致しないため、マッチング結果を保存できません";
    pub const WINNER_VERIFY_FAILED: &str = "当選者を確認できませんでした";
    pub const LOTTERY_RESULT_VERIFY_FAILED: &str = "現在の抽選結果を確認できませんでした";
    pub const WINNER_MATCHING_RESULT_SAVE_FAILED: &str = "現在の当選者と一致しないため、マッチング結果を保存できません";
    pub const MATCHING_RESULT_SAVE_COMMIT_FAILED: &str = "マッチング結果の保存準備を確定できませんでした";
    pub const MATCHING_RESULT_SAVE_FAILED: &str = "マッチング結果を保存できませんでした";
    pub const MATCHING_TRANSACTION_COMMIT_FAILED: &str = "マッチング結果の保存を確定できませんでした";
}

pub mod list_events {
    use std::fmt::Display;

    pub fn event_failed(e: &dyn Display) -> String {
        format!("イベント一覧を読み込めませんでした: {e}")
    }
}

pub mod canonical_data_root_for_boundary_check {
    use std::fmt::Display;

    pub fn directory_verify_failed(error: &dyn Display) -> String {
        format!("Dataフォルダーを確認できませんでした: {error}")
    }
    pub fn destination_save_verify_failed(error: &dyn Display) -> String {
        format!("アプリの保存先を確認できませんでした: {error}")
    }
}

pub mod resolve_user_backup_path {
    use std::fmt::Display;

    pub const BACKUP_FILE_PATH_INVALID: &str = "バックアップファイルのパスが不正です";
    pub const BACKUP_FILE_TEXT: &str = "StargazerのバックアップはZIPファイルを指定してください";
    pub const BACKUP_FILE_MISSING: &str = "指定したバックアップファイルが存在しません";
    pub fn backup_file_verify_failed(error: &dyn Display) -> String {
        format!("バックアップファイルを確認できませんでした: {error}")
    }
    pub const BACKUP_FILE_NAME_MISSING: &str = "バックアップファイル名がありません";
    pub const BACKUP_DESTINATION_SAVE_MISSING: &str = "バックアップの保存先がありません";
    pub fn backup_destination_save_verify_failed(error: &dyn Display) -> String {
        format!("バックアップの保存先を確認できませんでした: {error}")
    }
    pub const DIRECTORY_BACKUP_FILE_SAVE_PUBLISH_FAILED: &str = "Dataフォルダー内にはバックアップファイルを保存・配置できません";
}

pub mod create_unique_internal_file {
    use std::fmt::Display;

    pub fn backup_file_create_failed(error: &dyn Display) -> String {
        format!("バックアップの一時ファイルを作成できませんでした: {error}")
    }
    pub const BACKUP_FILE_FAILED: &str = "バックアップの一時ファイル名を確保できませんでした";
}

pub mod unique_uncreated_path {
    use std::fmt::Display;

    pub fn destination_save_verify_failed(error: &dyn Display) -> String {
        format!("一時保存先を確認できませんでした: {error}")
    }
    pub const DESTINATION_SAVE_DUPLICATE: &str = "重複しない一時保存先を確保できませんでした";
}

pub mod publish_backup_archive {
    use std::fmt::Display;

    pub fn backup_destination_save_verify_failed(error: &dyn Display) -> String {
        format!("バックアップの保存先を確認できませんでした: {error}")
    }
    pub fn backup_save_failed(error: &dyn Display) -> String {
        format!("バックアップを保存できませんでした: {error}")
    }
    pub fn backup_verify_failed(error: &dyn Display) -> String {
        format!("既存のバックアップを確認できませんでした: {error}")
    }
    pub const DESTINATION_SAVE_FILE_MISSING: &str = "選択した保存先は通常のファイルではありません";
    pub const BACKUP_DESTINATION_SAVE_MISSING: &str = "バックアップの保存先がありません";
    pub fn backup_failed(error: &dyn Display) -> String {
        format!("既存のバックアップを安全な位置へ移動できませんでした: {error}")
    }
    pub fn new_backup_publish_failed(error: &dyn Display) -> String {
        format!("新しいバックアップを保存できませんでした: {error}")
    }
    pub fn backup_save_file_save_failed(arg1: &dyn Display, error: &dyn Display, rollback_error: &dyn Display) -> String {
        format!("新しいバックアップを保存できず、既存ファイルも元の位置へ戻せませんでした。退避先: {arg1}。詳細: {error}; {rollback_error}")
    }
    pub fn backup_save_file_delete_failed(arg1: &dyn Display, error: &dyn Display) -> String {
        format!("バックアップは保存されましたが、置換前のファイルを削除できませんでした。退避先: {arg1}。詳細: {error}")
    }
}

pub mod validate_database_integrity {
    use std::fmt::Display;

    pub fn database_verify_failed(database_name: &dyn Display, error: &dyn Display) -> String {
        format!("{database_name}DBの整合性を確認できませんでした: {error}")
    }
    pub fn database_invalid(database_name: &dyn Display, result: &dyn Display) -> String {
        format!("{database_name}DBが破損しています: {result}")
    }
}

pub mod checkpoint_event_database_for_backup {
    use std::fmt::Display;

    pub const EVENT_TEXT: &str = "イベント共有";
    pub fn event_database_commit_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' のDBを確定できませんでした: {error}")
    }
    pub fn event_database_backup_commit_failed(event_name: &dyn Display) -> String {
        format!("イベント '{event_name}' のDBが使用中のため、バックアップ用に確定できませんでした")
    }
}

pub mod validate_manifest_bytes {
    pub const BACKUP_READ_FAILED: &str = "バックアップのmanifestを読み取れませんでした";
    pub const BACKUP_MISSING: &str = "Stargazerの現行バックアップ形式ではありません";
    pub const BACKUP_INVALID: &str = "バックアップの作成情報が不正です";
    pub const BACKUP_EVENT_TEXT: &str = "バックアップに含まれるイベント数が多すぎます";
    pub const BACKUP_EVENT_INVALID: &str = "バックアップ内のイベント名が不正です";
    pub const INVALID_BACKUP_EVENT_LIST: &str = "バックアップ内のイベント一覧が不正です";
}

pub mod create_backup_archive_at {
    use std::fmt::Display;

    pub fn event_failed(error: &dyn Display) -> String {
        format!("イベント一覧を読み込めませんでした: {error}")
    }
    pub const BACKUP_EVENT_TEXT: &str = "バックアップ対象のイベント数が多すぎます";
    pub fn backup_create_failed(error: &dyn Display) -> String {
        format!("バックアップ情報を作成できませんでした: {error}")
    }
    pub const DEVICE_SETTINGS_BACKUP_CREATE_FAILED: &str = "端末設定が大きすぎるためバックアップを作成できません";
    pub const BACKUP_DESTINATION_SAVE_MISSING: &str = "バックアップの保存先がありません";
    pub fn backup_failed(error: &dyn Display) -> String {
        format!("バックアップ情報を書き込めませんでした: {error}")
    }
    pub fn event_database_verify_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' のDBを確認できませんでした: {error}")
    }
    pub const BACKUP_CAPACITY_FAILED: &str = "バックアップ対象の容量を計算できませんでした";
    pub const BACKUP_LIMIT_EXCEEDED: &str = "バックアップ対象のDataが64 GiBを超えています";
    pub fn event_archive_entry_write_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' をZIPへ追加できませんでした: {error}")
    }
    pub fn event_database_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' のDBを読み込めませんでした: {error}")
    }
    pub fn event_database_write_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' のDBを書き込めませんでした: {error}")
    }
    pub fn backup_commit_failed(error: &dyn Display) -> String {
        format!("バックアップZIPを確定できませんでした: {error}")
    }
    pub fn backup_file_commit_failed(error: &dyn Display) -> String {
        format!("バックアップファイルをディスクへ確定できませんでした: {error}")
    }
}

pub mod create_restore_staging_data_root {
    use std::fmt::Display;

    pub fn restore_destination_save_create_failed(error: &dyn Display) -> String {
        format!("復元用の保存先を作成できませんでした: {error}")
    }
    pub fn restore_create_failed(error: &dyn Display) -> String {
        format!("復元処理の識別情報を作成できませんでした: {error}")
    }
    pub fn restore_staging_data_create_failed(error: &dyn Display) -> String {
        format!("復元用の一時Dataを作成できませんでした: {error}")
    }
    pub const RESTORE_FAILED: &str = "復元用の一時Data名を確保できませんでした";
}

pub mod validate_restored_shared_database {
    use std::fmt::Display;

    pub fn event_database_read_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' のDBを読み取れませんでした: {error}")
    }
    pub fn event_database_settings_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' のDB待機設定に失敗しました: {error}")
    }
    pub const EVENT_TEXT: &str = "イベント共有";
    pub fn event_missing(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' はStargazerの現行schemaではありません: {error}")
    }
    pub fn event_restore_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' を復元できません: {error}")
    }
}

pub mod inspect_backup_archive {
    use std::fmt::Display;

    pub fn backup_file_open_failed(error: &dyn Display) -> String {
        format!("バックアップファイルを開けませんでした: {error}")
    }
    pub const FILE_BACKUP_MISSING: &str = "指定したファイルは有効なStargazerバックアップZIPではありません";
    pub const BACKUP_FILE_INVALID: &str = "バックアップZIPのファイル構成が不正です";
    pub fn backup_read_failed(error: &dyn Display) -> String {
        format!("バックアップZIPを読み取れませんでした: {error}")
    }
    pub const UNEXPECTED_ARCHIVE_ENTRY: &str = "バックアップZIPに許可されていない項目があります";
    pub const INVALID_ARCHIVE_FILE_NAME: &str = "バックアップZIPに不正なファイル名があります";
    pub const BACKUP_FILE_DUPLICATE: &str = "バックアップZIPに同じファイルが重複しています";
    pub const BACKUP_CAPACITY_FAILED: &str = "バックアップZIPの容量を計算できませんでした";
    pub const BACKUP_CAPACITY_LIMIT_EXCEEDED: &str = "バックアップZIPの展開後容量が64 GiBを超えています";
    pub const MANIFEST_TOO_LARGE: &str = "バックアップのmanifestが大きすぎます";
    pub const BACKUP_PATH_TEXT: &str = "バックアップZIPにStargazer管理外のパスがあります";
    pub const BACKUP_EVENT_INVALID: &str = "バックアップZIPに不正なイベント名があります";
    pub const BACKUP_EVENT_DUPLICATE: &str = "バックアップZIPに重複するイベント名があります";
    pub const BACKUP_MISSING: &str = "Stargazerバックアップのmanifestがありません";
    pub fn backup_open_failed(error: &dyn Display) -> String {
        format!("バックアップのmanifestを開けませんでした: {error}")
    }
    pub fn manifest_read_failed(error: &dyn Display) -> String {
        format!("バックアップのmanifestを読み取れませんでした: {error}")
    }
    pub const MANIFEST_SIZE_MISMATCH: &str = "バックアップのmanifest容量が一致しません";
    pub const BACKUP_EVENT_FAILED: &str = "バックアップのイベント一覧とDataの内容が一致しません";
}

pub mod extract_backup_to_staging {
    use std::fmt::Display;

    pub fn backup_file_open_failed(error: &dyn Display) -> String {
        format!("バックアップファイルを開けませんでした: {error}")
    }
    pub const FILE_BACKUP_MISSING: &str = "指定したファイルは有効なStargazerバックアップZIPではありません";
    pub const BACKUP_EVENT_TEXT: &str = "バックアップのイベントDataが不足しています";
    pub fn event_read_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' を読み取れませんでした: {error}")
    }
    pub const RESTORE_DATABASE_PATH_INVALID: &str = "復元先のDBパスが不正です";
    pub fn event_restore_create_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元先を作成できませんでした: {error}")
    }
    pub fn event_restore_database_create_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元DBを作成できませんでした: {error}")
    }
    pub fn event_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' を展開できませんでした: {error}")
    }
    pub fn event_capacity_failed(event_name: &dyn Display) -> String {
        format!("イベント '{event_name}' の展開後容量が一致しません")
    }
    pub fn event_restore_database_commit_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元DBを確定できませんでした: {error}")
    }
}

pub mod lock_pending_data_restore {
    pub const RESTORE_VERIFY_FAILED: &str = "復元処理の状態を確認できませんでした";
}

pub mod validate_staged_restore {
    use std::fmt::Display;

    pub fn restore_verify_failed(error: &dyn Display) -> String {
        format!("復元用Dataを確認できませんでした: {error}")
    }
    pub const RESTORE_DIRECTORY_MISSING: &str = "検証済みの復元用Dataが通常のフォルダーではありません";
    pub const RESTORE_TEXT: &str = "検証済みの復元用Dataが変更されています";
    pub fn event_restore_verify_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元先を確認できませんでした: {error}")
    }
    pub fn event_restore_directory_missing(event_name: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元先が通常のフォルダーではありません")
    }
    pub fn event_restore_database_verify_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元DBを確認できませんでした: {error}")
    }
    pub fn event_restore_database_file_missing(event_name: &dyn Display) -> String {
        format!("イベント '{event_name}' の復元DBが通常のファイルではありません")
    }
}

pub mod copy_data_for_rollback {
    use std::fmt::Display;

    pub fn create_failed(error: &dyn Display) -> String {
        format!("旧Dataの復旧用folderを作成できませんでした: {error}")
    }
    pub fn failed(error: &dyn Display) -> String {
        format!("旧Dataを列挙できませんでした: {error}")
    }
    pub fn verify_failed(error: &dyn Display) -> String {
        format!("旧Dataを確認できませんでした: {error}")
    }
    pub const ROLLBACK_LINK_UNSUPPORTED: &str = "旧Dataのlinkを復旧用に複製できません";
    pub fn rollback_data_copy_failed(error: &dyn Display) -> String {
        format!("旧Dataを復旧用に複製できませんでした: {error}")
    }
    pub const TEXT: &str = "旧Dataに通常のfileではない項目があります";
    pub fn delete_failed(arg1: &dyn Display, arg2: &dyn Display, cleanup_error: &dyn Display) -> String {
        format!("{arg1}。復旧用一時folderも削除できませんでした: {arg2}: {cleanup_error}")
    }
}

pub mod replace_data_root_safely {
    use std::fmt::Display;

    pub const DIRECTORY_MISSING: &str = "Dataフォルダーの親ディレクトリがありません";
    pub const RESTORE_DIRECTORY_MISSING: &str = "復元用Dataの親ディレクトリがありません";
    pub const RESTORE_DESTINATION_SAVE_INVALID: &str = "復元用Dataの保存先が不正です";
    pub fn directory_verify_failed(error: &dyn Display) -> String {
        format!("現在のDataフォルダーを確認できませんでした: {error}")
    }
    pub const DESTINATION_SAVE_DIRECTORY_MISSING: &str = "現在のData保存先が通常のフォルダーではありません";
    pub fn failed(error: &dyn Display) -> String {
        format!("現在のDataを安全な位置へ退避できませんでした: {error}")
    }
    pub fn restore_publish_failed(error: &dyn Display) -> String {
        format!("復元したDataを配置できませんでした: {error}")
    }
    pub const TEXT: &str = "既存Dataの復旧原本";
    pub fn restore_destination_save_failed(error: &dyn Display, previous_path: &dyn Display) -> String {
        format!("復元したDataを配置できませんでした: {error}。元のDataは通常の保存先へ復旧しました。使用中の旧退避先は保持しています: {previous_path}")
    }
    pub fn publish_and_rollback_failed(arg1: &dyn Display, error: &dyn Display, rollback_error: &dyn Display, recovery_error: &dyn Display) -> String {
        format!("復元したDataを配置できず、元のDataも戻せませんでした。退避先: {arg1}。詳細: {error}; {rollback_error}; {recovery_error}")
    }
    pub fn restore_delete_failed(arg1: &dyn Display, error: &dyn Display) -> String {
        format!("復元前のDataを削除できませんでした。退避先: {arg1}。詳細: {error}")
    }
    pub fn delete_failed(arg1: &dyn Display, error: &dyn Display) -> String {
        format!("旧Dataの復旧用folderを削除できませんでした: {arg1}: {error}")
    }
}

pub mod ensure_event_name_is_unique_ignoring_ascii_case {
    use std::fmt::Display;

    pub fn event_duplicate(e: &dyn Display) -> String {
        format!("イベント名の重複を確認できませんでした: {e}")
    }
    pub fn event_text(event_name: &dyn Display) -> String {
        format!("イベント '{event_name}' は既に存在します")
    }
}

pub mod list_event_saved_lottery_results {
    pub const SAVED_LOTTERY_RESULT_READ_FAILED: &str = "保存済み抽選結果を読み込めませんでした";
}

pub mod list_event_saved_matching_results {
    pub const SAVED_MATCHING_RESULT_READ_FAILED: &str = "保存済みマッチング結果を読み込めませんでした";
}

pub mod get_event_saved_matching_result {
    pub const SAVE_MATCHING_RESULT_SAVE_FAILED: &str = "保存済みマッチング結果を特定できません";
    pub const SAVED_MATCHING_RESULT_READ_FAILED: &str = "保存済みマッチング結果を読み込めませんでした";
    pub const SAVE_MATCHING_RESULT_MISSING: &str = "保存済みマッチング結果が見つかりません";
}

pub mod ensure_no_work_sessions_for_data_transfer {
    use std::fmt::Display;

    pub fn session_verify_failed(error: &dyn Display) -> String {
        format!("作業セッションを確認できませんでした: {error}")
    }
    pub fn event_session_verify_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("イベント '{event_name}' の作業セッションを確認できませんでした: {error}")
    }
    pub const APPLICANT_BACKUP_RESTORE_STARTED: &str = "作業中の応募データがあります。応募管理の開始画面へ戻って現在の作業を終了してから、バックアップまたは復元を実行してください";
}

pub mod quarantine_in_progress_session {
    use std::fmt::Display;

    pub const SESSION_DESTINATION_SAVE_INVALID: &str = "操作中セッションの保存先が不正です";
    pub fn session_failed(error: &dyn Display) -> String {
        format!("操作中セッションを破棄対象へ移動できませんでした: {error}")
    }
    pub const DIRECTORY_DUPLICATE: &str = "重複しない破棄用ディレクトリ名を確保できませんでした";
}

pub mod remove_quarantined_session_directory {
    use std::fmt::Display;

    pub fn delete_failed(error: &dyn Display) -> String {
        format!("破棄対象へ移動済みですが、物理削除を完了できませんでした: {error}")
    }
}

pub mod discard_session_directory {
    use std::fmt::Display;

    pub fn session_destination_save_verify_failed(e: &dyn Display) -> String {
        format!("作業セッションの保存先を確認できませんでした: {e}")
    }
}

pub mod lock_work_session_lifecycle {
    pub const SESSION_READ_FAILED: &str = "作業セッションの排他状態を取得できませんでした";
}

pub mod cleanup_in_progress_sessions_at {
    use std::fmt::Display;

    pub fn session_event_verify_failed(e: &dyn Display) -> String {
        format!("操作中セッションのイベント一覧を確認できませんでした: {e}")
    }
    pub fn session_verify_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("{event_name}: 破棄未完了セッションを確認できませんでした: {error}")
    }
    pub fn in_progress_session_read_failed(event_name: &dyn Display, error: &dyn Display) -> String {
        format!("{event_name}: 操作中セッションを確認できませんでした: {error}")
    }
}

pub mod get_startup_session_cleanup_error {
    use std::fmt::Display;

    pub fn session_begin_failed(error: &dyn Display) -> String {
        format!("前回終了時の作業セッションを完全に削除できませんでした。新しい作業を開始できない場合は、アプリを終了してから再度起動してください。\n{error}")
    }
}

pub mod discard_session {
    pub const SESSION_MISSING: &str = "破棄対象が現在の作業セッションではありません";
}

pub mod ensure_no_work_session {
    use std::fmt::Display;

    pub fn session_event_verify_failed(e: &dyn Display) -> String {
        format!("作業セッションのイベント一覧を確認できませんでした: {e}")
    }
    pub fn event_session_verify_failed(event_name: &dyn Display, e: &dyn Display) -> String {
        format!("イベント '{event_name}' の作業セッションを確認できませんでした: {e}")
    }
    pub fn event_session_text(event_name: &dyn Display) -> String {
        format!("イベント '{event_name}' に別の作業セッションが残っています。先に現在の作業を終了してください")
    }
}

pub mod create_import_session_atomic {
    pub const APPLICANT_MISSING: &str = "取り込む応募データがありません";
    pub const SESSION_TEXT: &str = "取込セッション";
    pub const APPLICANT_SAVE_FAILED: &str = "応募者一覧の保存に失敗しました";
}

pub mod create_session_from_saved_lottery_atomic {
    pub const SESSION_TEXT: &str = "取込セッション";
    pub const SAVE_LOTTERY_APPLICANT_RESTORE_FAILED: &str = "保存済み抽選の応募データを復元できませんでした";
    pub const SAVE_LOTTERY_RESTORE_FAILED: &str = "保存済み抽選の条件を復元できませんでした";
    pub const RESTORE_LOTTERY_VERIFY_FAILED: &str = "復元した抽選条件を確認できませんでした";
    pub const SAVE_LOTTERY_WINNER_RESTORE_FAILED: &str = "保存済み抽選の当選者を復元できませんでした";
    pub const RESTORE_LOTTERY_RESTORE_FAILED: &str = "復元した抽選状態を固定できませんでした";
}

pub mod persist_applicants_atomic {
    pub const APPLICANT_SAVE_FAILED: &str = "応募者一覧の保存に失敗しました";
}

pub mod update_applicant_cast_preferences_atomic {
    pub const CAST_VERIFY_FAILED: &str = "希望キャストの確認に失敗しました";
    pub const CAST_SAVE_FAILED: &str = "希望キャストの保存に失敗しました";
}

pub mod delete_applicant_atomic {
    pub const APPLICANT_DELETE_FAILED: &str = "応募者の削除に失敗しました";
}

pub mod persist_session_workflow_state_atomic {
    pub const LOTTERY_MATCHING_SAVE_FAILED: &str = "抽選・マッチング条件の保存に失敗しました";
}

pub mod replace_applicant_guarantees_atomic {
    pub const WINNER_SAVE_FAILED: &str = "確定当選者の保存に失敗しました";
}

pub mod insert_cast_atomic {
    pub const CAST_FAILED: &str = "キャスト追加に失敗しました";
}

pub mod update_cast_fields_atomic {
    pub const CAST_UPDATE_FAILED: &str = "キャスト更新に失敗しました";
}

pub mod set_all_cast_presence_atomic {
    pub const CAST_UPDATE_FAILED: &str = "キャスト出席状態の一括更新に失敗しました";
}

pub mod rename_cast_atomic {
    pub const CAST_FAILED: &str = "キャスト名変更に失敗しました";
}

pub mod delete_cast_atomic {
    pub const CAST_DELETE_FAILED: &str = "キャスト削除に失敗しました";
}

pub mod record_cast_attendance_atomic {
    pub const CAST_SAVE_FAILED: &str = "キャスト出席記録の保存に失敗しました";
}

pub mod get_event_meta_read_only {
    pub const EVENT_FAILED: &str = "イベント説明メモを読み込めませんでした";
    pub const EVENT_PHOTO_READ_FAILED: &str = "イベント写真を読み込めませんでした";
}

pub mod set_event_meta_atomic {
    pub const EVENT_SAVE_BEGIN_FAILED: &str = "イベント情報の保存を開始できませんでした";
    pub const EVENT_SAVE_FAILED: &str = "イベント説明メモの保存に失敗しました";
    pub const EVENT_PHOTO_SAVE_FAILED: &str = "イベント写真の保存に失敗しました";
    pub const EVENT_SAVE_COMMIT_FAILED: &str = "イベント情報の保存を確定できませんでした";
}

pub mod replace_lottery_results_atomic {
    pub const LOTTERY_RESULT_SAVE_FAILED: &str = "抽選結果の保存に失敗しました";
}

pub mod get_data_restore_token {
    use std::fmt::Display;

    pub const RESTORE_DEVICE_SETTINGS_INVALID: &str = "復元した端末設定の確定状態が不正です。Dataと設定は変更していません";
    pub fn restore_device_settings_read_failed(error: &dyn Display) -> String {
        format!("復元した端末設定の確定状態を読み取れませんでした: {error}")
    }
}

pub mod prepare_data_backup_restore {
    use std::fmt::Display;

    pub const BACKUP_RESTORE_TEXT: &str = "別のバックアップが復元準備中です";
    pub fn restore_delete_failed(error: &dyn Display, cleanup_error: &dyn Display) -> String {
        format!("{error} 復元用の一時Dataも削除できませんでした: {cleanup_error}")
    }
}

pub mod cancel_prepared_data_backup_restore {
    use std::fmt::Display;

    pub const RESTORE_FAILED: &str = "復元処理の識別情報が一致しません";
    pub fn restore_delete_failed(error: &dyn Display) -> String {
        format!("復元用の一時Dataを削除できませんでした: {error}")
    }
}

pub mod commit_prepared_data_backup_restore {
    use std::fmt::Display;

    pub const RESTORE_MISSING: &str = "検証済みの復元用Dataがありません";
    pub const RESTORE_FAILED: &str = "復元処理の識別情報が一致しません";
    pub fn restore_device_settings_prepare_failed(error: &dyn Display) -> String {
        format!("復元した端末設定の確定状態を準備できませんでした: {error}")
    }
    pub fn restore_device_settings_save_failed(error: &dyn Display) -> String {
        format!("復元した端末設定の確定状態を保存できませんでした: {error}")
    }
}

pub mod delete_event {
    use std::fmt::Display;

    pub fn delete_failed(e: &dyn Display) -> String {
        format!("削除に失敗しました: {e}")
    }
}

pub mod rename_event {
    use std::fmt::Display;

    pub fn event_missing(old_name: &dyn Display) -> String {
        format!("イベント '{old_name}' が存在しません")
    }
    pub fn event_text(new_name: &dyn Display) -> String {
        format!("イベント '{new_name}' は既に存在します")
    }
    pub fn failed(e: &dyn Display) -> String {
        format!("リネームに失敗しました: {e}")
    }
}

pub mod register_to_stellarecord {
    use std::fmt::Display;

    pub const FAILED: &str = "StellaRecord がインストールされていません";
    pub fn database_open_failed(e: &dyn Display) -> String {
        format!("DB を開けませんでした: {e}")
    }
    pub fn table_create_failed(e: &dyn Display) -> String {
        format!("テーブル作成に失敗しました: {e}")
    }
    pub fn path_read_failed(e: &dyn Display) -> String {
        format!("実行パスを取得できませんでした: {e}")
    }
    pub const EVENT_LOTTERY_CAST_MATCHING_TEXT: &str = "イベント抽選・キャストマッチング用デスクトップアプリ";
    pub fn registration_failed(e: &dyn Display) -> String {
        format!("登録に失敗しました: {e}")
    }
}

pub mod unregister_from_stellarecord {
    use std::fmt::Display;

    pub const NOT_INSTALLED: &str = "StellaRecord がインストールされていません";
    pub fn database_open_failed(e: &dyn Display) -> String {
        format!("DB を開けませんでした: {e}")
    }
    pub fn path_read_failed(e: &dyn Display) -> String {
        format!("実行パスを取得できませんでした: {e}")
    }
    pub fn unregistration_failed(e: &dyn Display) -> String {
        format!("登録解除に失敗しました: {e}")
    }
}

pub mod open_external_url {
    pub const FAILED: &str = "開くURLが指定されていません";
}

pub mod open_url_with_system {
    use std::fmt::Display;

    pub fn failed(e: &dyn Display) -> String {
        format!("外部ブラウザの起動に失敗しました: {e}")
    }
}

pub mod load_applicants {
    pub const APPLICANT_READ_FAILED: &str = "応募者一覧を読み込めませんでした";
}

pub mod get_cast_attendance_history {
    pub const ATTENDANCE_READ_FAILED: &str = "キャスト出席履歴を読み込めませんでした";
}

pub mod get_cast_attendance_record_dates {
    pub const ATTENDANCE_DATES_READ_FAILED: &str = "出席記録日一覧を読み込めませんでした";
}

pub mod has_cast_attendance_for_date {
    pub const ATTENDANCE_VERIFY_FAILED: &str = "出席記録の有無を確認できませんでした";
}

pub mod get_all_casts {
    pub const CAST_READ_FAILED: &str = "キャスト一覧を読み込めませんでした";
}

pub mod get_all_caution_users {
    pub const CAUTION_USER_READ_FAILED: &str = "要注意人物一覧を読み込めませんでした";
}

pub mod upsert_caution_user_atomic {
    pub const INVALID_X_ID: &str = "X IDは username または @username 形式で入力してください。";
    pub const CAUTION_USER_SAVE_FAILED: &str = "要注意人物の保存に失敗しました";
    pub const DUPLICATE_X_ID: &str = "同一Xユーザー名の重複データが存在します";
}

pub mod delete_caution_user_atomic {
    pub const INVALID_X_ID: &str = "X IDは username または @username 形式で入力してください。";
    pub const CAUTION_USER_DELETE_FAILED: &str = "要注意人物の削除に失敗しました";
}

pub mod get_lottery_results {
    pub const LOTTERY_RESULT_READ_FAILED: &str = "抽選結果を読み込めませんでした";
}

pub mod get_session_workflow_row {
    pub const WORKFLOW_READ_FAILED: &str = "セッション条件を読み込めませんでした";
}

pub mod get_event_setting {
    pub const SETTING_READ_FAILED: &str = "イベント設定を読み込めませんでした";
}

pub mod set_event_setting_atomic {
    pub const SETTING_SAVE_FAILED: &str = "イベント設定の保存に失敗しました";
}

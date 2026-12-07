//! 起動エラーとバックアップ失敗詳細の型付き表示文言。

use std::fmt::Display;

pub mod runtime {
    use super::Display;

    pub const INSTALL_INFORMATION_UNAVAILABLE: &str = "インストール情報を取得できませんでした。再インストールしてください。";
    pub const INSTALL_DIRECTORY_MISSING: &str = "インストール先フォルダが見つかりません。再インストールしてください。";
    pub const PROFILE_DIRECTORY_UNAVAILABLE: &str = "VRChatのログ排出先を特定できないため終了します。";
    pub const VRCHAT_LOG_DIRECTORY_MISSING: &str = "VRChatのログ排出先が見つからないため終了します。";

    pub fn mutex_create_failed(error: &dyn Display) -> String {
        format!("ミューテックスを作成できませんでした: {error}")
    }

    pub fn logger_initialization_failed(error: &dyn Display) -> String {
        format!("ロガーを初期化できませんでした: {error}")
    }
}

pub mod backup {
    use super::Display;

    pub fn copy_failed(error: &dyn Display) -> String {
        format!("一時ファイルへのコピーに失敗: {error}")
    }

    pub fn size_verification_failed(copied: u64, written: u64) -> String {
        format!("サイズ検証失敗 (コピー: {copied}, 書込: {written})")
    }

    pub fn rename_failed(error: &dyn Display) -> String {
        format!("リネームに失敗: {error}")
    }
}

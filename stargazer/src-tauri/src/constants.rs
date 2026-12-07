//! 保存先、端末設定、DB接続など、複数の管理機能で共有する契約値。

use std::time::Duration;

pub(crate) const APP_NAME: &str = "Stargazer";
pub(crate) const PUBLISHER_NAME: &str = "CosmoArtsStore";
pub(crate) const REGISTRY_KEY_PATH: &str = "Software\\CosmoArtsStore\\Stargazer";
pub(crate) const INSTALL_LOCATION_VALUE: &str = "InstallLocation";
pub(crate) const DATA_DIR: &str = "Data";
pub(crate) const SHARED_DIR: &str = "shared";
pub(crate) const CACHE_DIR: &str = "Cache";
pub(crate) const WEBVIEW_DATA_DIR: &str = "EBWebView";
pub(crate) const DEVICE_SETTINGS_DB_FILE: &str = "device-settings.db";
pub(crate) const DEVICE_SETTING_KEYS: [&str; 5] = ["stargazer_theme_id", "stargazer_theme_customization", "stargazer_import_column_mappings", "stargazer_applicant_display_columns", "stargazer:lastLocation"];
pub(crate) const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(5);
pub(crate) const SAVED_RESULT_LABEL_MAX_LENGTH: usize = 200;
pub(crate) const BYTES_PER_MEBIBYTE: u64 = 1024 * 1024;
pub(crate) const BYTES_PER_GIBIBYTE: u64 = 1024 * BYTES_PER_MEBIBYTE;

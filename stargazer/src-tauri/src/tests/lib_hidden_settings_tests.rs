// OS pickerの可視操作と、選択結果以降の本体・実SQLite・実reloadを独立して判定する。
macro_rules! hidden_settings_case {
    ($name:ident, $case:ident) => {
        #[test]
        fn $name() -> CommandTestResult {
            native_owned_ipc_command_test(stringify!($name), |directory, _| {
                verify_native_ui_backup_restore(directory, true, NativeUiSettingsCase::$case, true)
            })
        }
    };
}
hidden_settings_case!(command_browser_hidden_settings_restore_and_reload, Restored);
hidden_settings_case!(command_browser_hidden_settings_import_and_display_consumers, Consumers);
hidden_settings_case!(command_browser_hidden_settings_write_failure_and_retry, StorageWriteFailure);
hidden_settings_case!(command_browser_hidden_settings_read_failure_and_retry, StorageReadFailure);
hidden_settings_case!(command_browser_hidden_settings_rollback_failure_and_retry, StorageRollbackFailure);
hidden_settings_case!(command_browser_hidden_settings_quota_does_not_block_native_restore, StorageRecordQuotaFailure);
hidden_settings_case!(command_browser_hidden_settings_invalid_zip_and_retry, InvalidBackups);
hidden_settings_case!(command_browser_hidden_settings_data_rename_failure_and_retry, DataRenameFailure);

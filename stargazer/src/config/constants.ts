/** 端末設定を保存するキー。業務データはSQLiteへ保存する。 */
export const STORAGE_KEYS = { THEME: 'stargazer_theme_id', THEME_CUSTOMIZATION: 'stargazer_theme_customization', IMPORT_COLUMN_MAPPINGS: 'stargazer_import_column_mappings', APPLICANT_DISPLAY_COLUMNS: 'stargazer_applicant_display_columns', LAST_LOCATION: 'stargazer:lastLocation' } as const;

/** 複数の管理画面で共通に適用する入力上限。 */
export const INPUT_LIMITS = { SEARCH_QUERY: 200, NAME: 200, NOTES: 2_000 } as const;

/** コピー完了の表示を解除するまでの時間。 */
export const COPY_FEEDBACK_DURATION_MS = 2_000;

// UI 表示文字列の集約定義。
// 単純な静的文字列はリテラル、引数依存の文言は関数として公開する。
export const MESSAGES = {
  loading: '読み込み中…',
  loadError: '読み込みに失敗しました',
  empty: 'データがありません',
  ui: {
    // HomePage: StellaRecord 接続関連
    stellaCheckingConnection: 'StellaRecord との接続を確認しています…',
    stellaCheckHint: 'StellaRecord がインストールされていることを確認してください。',
    stellaReconnect: '再接続',
    stellaReconnecting: '接続中…',
    // HomePage: 週ナビ / 詳細ビュー
    backToWeek: '← 週に戻る',
    thisWeek: '今週',
    todayHeading: '今日',
    laneFootHint: '✦ 日付ヘッダーをクリックすると詳細が開きます ✦',
    zoomHint: 'Shift + ホイールで拡縮',
    memoEmptyPick: '日付を選んでください',
    memoEmptyHint: 'メモが表示されます',
    memoPlaceholder: '今日のことを書き留める…',
    memoSaveFailedTitle: 'メモの保存に失敗しました',
    weekRangeSuffix: 'の週',
    // 各種ボタン / 汎用ラベル
    actionCancel: 'キャンセル',
    actionOk: 'OK',
    actionClose: '閉じる',
    actionAdd: '追加',
    actionUpdate: '更新',
    actionDelete: '削除',
    actionEdit: '編集',
    confirmDialogLabel: '確認',
    closeReminder: 'リマインダーを閉じる',
    closeModal: 'モーダルを閉じる',
    // Settings: StellaRecord 連携状態
    integrationConnected: '接続済み',
    integrationDisconnected: '未接続',
    integrationUnregister: '連携を解除',
    integrationConfirmUnregister: 'StellaRecord との連携を解除しますか？',
    // StartupReminder
    startupReminderTitle: '今日の予定',
  },
  placeholders: {
    eventTitle: '予定のタイトル',
  },
  ariaLabels: {
    eventTitle: '予定のタイトル',
    eventStartTime: '開始時刻',
    eventDate: '日付',
    eventReminder: 'リマインダー',
  },
  review: {
    seenFailedTitle: 'レビューの既読化に失敗しました',
    seenFailedBody: (reason: string): string =>
      `次回起動時に再表示される可能性があります (${reason})`,
    fetchFailedTitle: 'レビューの取得に失敗しました',
    fetchFailedBody: (reason: string): string => `次回起動時に再試行されます (${reason})`,
    annualShownTitle: '年間レビューを表示しました',
    annualQ4HintBody: '閉じた後、次回起動時に前年 Q4 のスナップショットが届きます。',
  },
  errors: {
    stellaUnavailable: 'StellaRecord に接続できません',
    // Settings
    remindDefaultSaveFailed: '通知タイミングの保存に失敗しました',
    integrationUnregisterFailed: '連携解除に失敗しました',
    fontSaveFailed: '書体設定の保存に失敗しました',
    settingSaveFailed: '設定の保存に失敗しました',
    viewHourSaveFailed: '表示時刻の保存に失敗しました',
    viewHourRangeInvalidTitle: '表示時刻の範囲が不正です',
    viewHourRangeInvalidBody: '開始時刻は終了時刻より前にしてください。',
    // HomePage
    markerAddFailed: 'マーカーの追加に失敗しました',
    markerRemoveFailed: 'マーカーの削除に失敗しました',
    // CalendarPage
    eventAddFailed: '予定の追加に失敗しました',
    eventDeleteFailed: '予定の削除に失敗しました',
    eventUpdateFailed: '予定の更新に失敗しました',
    eventDateTimeRequired: '日付・時刻を入力してください',
    // App 起動系
    unexpectedErrorTitle: '予期しないエラーが発生しました',
    unexpectedErrorBody: '詳細は開発者ツールのコンソールを確認してください。',
    stellaAutoRegisterFailedTitle: 'StellaRecord への自動登録に失敗しました',
    stellaAutoRegisterFailedBody: (reason: string): string =>
      `設定画面から手動で再試行してください (${reason})`,
    // StartupReminder
    dismissNotificationFailedTitle: '通知の非表示設定に失敗しました',
    dismissNotificationFailedBody: (title: string, reason: string): string =>
      `「${title}」は次回起動時に再表示される可能性があります (${reason})`,
  },
  warns: {
    eventPastAddTitle: '過去日時の予定として登録します',
    eventPastUpdateTitle: '過去日時で更新します',
    eventPastBody: '通知は行われません。内容を確認してください。',
    reminderFetchFailedTitle: 'リマインダーの取得に失敗しました',
    reminderFetchFailedBody:
      'バックエンドの接続状況を確認してください。自動的にリトライを継続します。',
    reminderStoppedTitle: 'リマインダー通知を停止しました',
    reminderStoppedBody: 'バックエンドとの通信が長時間回復しません。アプリを再起動してください。',
  },
} as const;

// バックエンド由来のエラーコードと表示文言の対応表。
export const ERROR_CODE_MESSAGES: Readonly<Record<string, string>> = {
  STELLA_UNAVAILABLE: MESSAGES.errors.stellaUnavailable,
} as const;

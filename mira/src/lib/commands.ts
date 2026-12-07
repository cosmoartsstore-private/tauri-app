// 複数機能・アプリシェルから共有参照する Tauri invoke ラッパー層。
import { invoke } from '@tauri-apps/api/core';
import type {
  DayFocusData,
  MiraSettings,
  MonthData,
  ReminderEvent,
  SnapshotSummary,
  StartupInfo,
  WeekLaneData,
} from '@/types/mira';

// 起動情報（StellaRecord 接続・予定通知・レビュー誘導）を一括取得する
export async function getStartupInfo(): Promise<StartupInfo> {
  return invoke('get_startup_info');
}

// 起動通知を恒久的に dismiss する (source_ref ベース)
export async function dismissNotification(sourceRef: string): Promise<void> {
  return invoke('dismiss_notification', { sourceRef });
}

// レビューキー (snapshot_* / annual_*) を既読にする
export async function markReviewSeen(key: string): Promise<void> {
  return invoke('mark_review_seen', { key });
}

// スナップショット/年間レビューの集計を取得する
export async function getSnapshotSummary(key: string): Promise<SnapshotSummary> {
  return invoke('get_snapshot_summary', { key });
}

// 指定週のタイムラインデータを取得する
export async function getWeekLaneData(weekStart: string): Promise<WeekLaneData> {
  return invoke('get_week_lane_data', { weekStart });
}

// 指定日の詳細データ（訪問・写真・メモ・マーカー）を取得する
export async function getDayFocusData(date: string): Promise<DayFocusData> {
  return invoke('get_day_focus_data', { date });
}

// カレンダー描画用の月別データ（アクティブ日・予定一覧）を取得する
export async function getMonthData(year: number, month: number): Promise<MonthData> {
  return invoke('get_month_data', { year, month });
}

// 現在の設定値を DB から取得する
export async function getSettings(): Promise<MiraSettings> {
  return invoke('get_settings');
}

// 発火すべきリマインダーを確認する
export async function checkDueReminders(): Promise<ReminderEvent[]> {
  return invoke('check_due_reminders');
}

// StellaRecord に Mira をサードパーティアプリとして登録する
export async function registerToStellarecord(): Promise<string> {
  return invoke('register_to_stellarecord');
}

// StellaRecord から Mira を登録解除する
export async function unregisterFromStellarecord(): Promise<string> {
  return invoke('unregister_from_stellarecord');
}

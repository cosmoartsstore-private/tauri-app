import { invoke } from '@tauri-apps/api/core';
import type { ScheduleNotification } from '@/types/mira';

// pending 通知だけを再取得するタスク (予定追加/削除後)
export async function refreshNotifications(): Promise<ScheduleNotification[]> {
  return invoke('get_pending_notifications');
}

// 予定イベントを追加し、ID を返す
export async function addEvent(
  title: string,
  scheduledAt: string,
  remindMinutesBefore: number,
  isRecurring = false,
  recurrenceKind: string | null = null,
): Promise<number> {
  return invoke('add_event', {
    title,
    scheduledAt,
    remindMinutesBefore,
    isRecurring,
    recurrenceKind,
  });
}

// 指定 ID の予定イベントを削除する
export async function removeEvent(id: number): Promise<void> {
  return invoke('remove_event', { id });
}

// 既存予定イベントを編集する (タイトル / 日時 / 繰り返し / 通知タイミング)
export async function updateCalendarEvent(
  id: number,
  title: string,
  scheduledAt: string,
  recurrenceKind: 'none' | 'weekly',
  remindMinutesBefore: number,
): Promise<void> {
  return invoke('update_calendar_event', {
    id,
    title,
    scheduledAt,
    recurrenceKind,
    remindMinutesBefore,
  });
}

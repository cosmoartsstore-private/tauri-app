// キャスト出席履歴はイベント共有 DB に保存し、同一イベント内の全取込セッションで累積する。
import { invoke } from '@tauri-apps/api/core';
import type { CastAttendanceRecord } from '@/types/entities';
import { enqueueEventWrite, getRequiredEventName } from './commandContext';

export type { CastAttendanceRecord } from '@/types/entities';

/** 履歴の表示名は記録時名称を複製せず、現在のキャスト名へ追随させる。 */
export async function getCastAttendanceHistory(): Promise<CastAttendanceRecord[]> {
  const eventName = getRequiredEventName();
  return invoke<CastAttendanceRecord[]>('get_cast_attendance_history', { eventName });
}

/** 出席者が0人の日を含む、保存済みの記録日を新しい順で返す。 */
export async function getCastAttendanceRecordDates(): Promise<string[]> {
  const eventName = getRequiredEventName();
  return invoke<string[]>('get_cast_attendance_record_dates', { eventName });
}

/** 出席記録を保存。同日付の既存レコードのみ削除して再挿入。recordedAt は "YYYY-MM-DD" 形式 */
export async function recordCastAttendance(presentCastIds: number[], recordedAt: string): Promise<void> {
  const eventName = getRequiredEventName();
  await enqueueEventWrite(eventName, () => invoke('record_cast_attendance_atomic', { eventName, presentCastIds, recordedAt }));
}

/** 指定日付の出席記録が存在するか。出席者0人の記録も対象にする。 */
export async function hasCastAttendanceForDate(date: string): Promise<boolean> {
  const eventName = getRequiredEventName();
  return invoke<boolean>('has_cast_attendance_for_date', { eventName, date });
}

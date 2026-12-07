import { invoke } from '@tauri-apps/api/core';

// 指定日のメモを保存する（バックエンドで1000文字に切り詰め）
export async function saveDayMemo(date: string, memo: string): Promise<void> {
  return invoke('save_day_memo', { date, memo });
}

// 手動マーカーを追加してIDを返す
export async function addManualMarker(
  date: string,
  start: number,
  end: number,
  color: string,
): Promise<number> {
  return invoke('add_manual_marker', { date, start, end, color });
}

// 指定 ID の手動マーカーを削除する
export async function removeManualMarker(id: number): Promise<void> {
  return invoke('remove_manual_marker', { id });
}

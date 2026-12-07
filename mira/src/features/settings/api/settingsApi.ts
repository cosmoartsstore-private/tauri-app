import { invoke } from '@tauri-apps/api/core';

// 設定値を1つ更新する（mira_settings テーブルへ upsert）
export async function setSetting(key: string, value: string): Promise<void> {
  return invoke('set_setting', { key, value });
}

// view_hour_start と view_hour_end を原子的に更新する (順序依存エラーを防ぐ)
export async function setViewHourRange(start: number, end: number): Promise<void> {
  return invoke('set_view_hour_range', { start, end });
}

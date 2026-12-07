/**
 * イベント単位の key/value 設定を保存する repository。
 * 設定は同一イベント内の取込セッションで共有するため、共有 DB を対象にする。
 */
import { invoke } from '@tauri-apps/api/core';
import { enqueueEventWrite, getRequiredEventName } from './commandContext';

/** 指定 key のイベント設定値を取得する。未保存の場合は null を返す。 */
export async function getSetting(key: string): Promise<string | null> {
  const eventName = getRequiredEventName();
  return invoke<string | null>('get_event_setting', { eventName, key });
}

/** 指定 key のイベント設定値を保存し、既存値があれば置き換える。 */
export async function setSetting(key: string, value: string): Promise<void> {
  const eventName = getRequiredEventName();
  await enqueueEventWrite(eventName, () => invoke<void>('set_event_setting_atomic', { eventName, key, value }));
}

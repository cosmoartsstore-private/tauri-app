/**
 * 端末設定の保存境界。デスクトップではNativeの確定値を読み込み、保存完了後に読取値を更新する。
 * ブラウザ開発時はlocalStorageを使用する。保存失敗は呼出元へ返し、保存済みとして扱わない。
 */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { STORAGE_KEYS } from '@/config/constants';
import { messages } from '@/messages/ja';

type DeviceSettingKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];
export type DeviceSettingValues = Record<DeviceSettingKey, string | null>;
const DEVICE_SETTING_KEYS = Object.values(STORAGE_KEYS);
let confirmedDeviceSettings: DeviceSettingValues | null = null;
let useNativeStorage = false;
let pendingStorageOperation: Promise<void> = Promise.resolve();

function isDeviceSettingKey(key: string): key is DeviceSettingKey {
  return DEVICE_SETTING_KEYS.includes(key as DeviceSettingKey);
}

function isDeviceSettingValues(value: unknown): value is DeviceSettingValues {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = value as Record<string, unknown>;
  return Object.keys(entries).length === DEVICE_SETTING_KEYS.length && DEVICE_SETTING_KEYS.every(key => entries[key] === null || typeof entries[key] === 'string');
}

/** 先行する設定保存と復元を完了させてから、次の処理を開始する。 */
export function runWithDeviceSettingsStorage<T>(operation: () => Promise<T>): Promise<T> {
  const result = pendingStorageOperation.then(operation);
  pendingStorageOperation = result.then(() => undefined, () => undefined);
  return result;
}

export async function flushDeviceSettingsWrites(): Promise<void> {
  await pendingStorageOperation;
}

export type BrowserStorageReadResult =
  | { ok: true; value: string | null }
  | { ok: false; value: null };

/** 使用可能なlocalStorageを返す。ブラウザ外または権限拒否時はnullを返す。 */
export function getBrowserStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage; } catch { return null; }
}

/** React起動前と復元確定後に、保存済みの5設定を読み込む。 */
export async function initializeDeviceSettingsStorage(): Promise<void> {
  await runWithDeviceSettingsStorage(async () => {
    confirmedDeviceSettings = null;
    useNativeStorage = isTauri();
    if (useNativeStorage) {
      const settings = await invoke<unknown>('get_device_settings');
      if (!isDeviceSettingValues(settings)) throw new Error(messages.tauri.deviceSettingsStorageUnavailable);
      confirmedDeviceSettings = { ...settings };
    } else {
      const storage = getBrowserStorage();
      if (!storage) throw new Error(messages.tauri.deviceSettingsStorageUnavailable);
      for (const key of DEVICE_SETTING_KEYS) storage.getItem(key);
    }
  });
}

/** 読み取り成否を含め、最後に保存が完了した値を取得する。 */
export function readBrowserStorageItemResult(key: string): BrowserStorageReadResult {
  if (useNativeStorage && isDeviceSettingKey(key)) {
    return confirmedDeviceSettings ? { ok: true, value: confirmedDeviceSettings[key] } : { ok: false, value: null };
  }
  const storage = getBrowserStorage();
  if (!storage) return { ok: false, value: null };
  try { return { ok: true, value: storage.getItem(key) }; } catch { return { ok: false, value: null }; }
}

export function readBrowserStorageItem(key: string): string | null {
  const result = readBrowserStorageItemResult(key);
  return result.ok ? result.value : null;
}

/** 保留中の保存完了後に、バックアップ対象の確定値を取得する。 */
export async function getDeviceSettingsSnapshot(): Promise<DeviceSettingValues> {
  return runWithDeviceSettingsStorage(async () => {
    if (useNativeStorage) {
      const settings = await invoke<unknown>('get_device_settings');
      if (!isDeviceSettingValues(settings)) throw new Error(messages.tauri.deviceSettingsReadFailed);
      confirmedDeviceSettings = { ...settings };
      return { ...settings };
    }
    const entries = DEVICE_SETTING_KEYS.map(key => {
      const result = readBrowserStorageItemResult(key);
      if (!result.ok) throw new Error(messages.tauri.deviceSettingsReadFailed);
      return [key, result.value] as const;
    });
    return Object.fromEntries(entries) as DeviceSettingValues;
  });
}

/** NativeのData置換が確定した応答値だけを反映する。保存queueを保持する呼出元で使用する。 */
export function applyCommittedDeviceSettings(settings: DeviceSettingValues): void {
  if (!isDeviceSettingValues(settings)) throw new Error(messages.tauri.deviceSettingsStorageUnavailable);
  confirmedDeviceSettings = { ...settings };
}

function saveItem(key: string, value: string | null): Promise<boolean> {
  return runWithDeviceSettingsStorage(async () => {
    try {
      if (useNativeStorage && isDeviceSettingKey(key)) {
        if (!confirmedDeviceSettings) return false;
        await invoke<void>('set_device_setting', { key, value });
        confirmedDeviceSettings = { ...confirmedDeviceSettings, [key]: value };
      } else {
        const storage = getBrowserStorage();
        if (!storage) return false;
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      }
      return true;
    } catch { return false; }
  });
}

/** 永続化が完了した場合だけtrueを返す。 */
export function writeBrowserStorageItem(key: string, value: string): Promise<boolean> {
  return saveItem(key, value);
}

export function removeBrowserStorageItem(key: string): Promise<boolean> {
  return saveItem(key, null);
}

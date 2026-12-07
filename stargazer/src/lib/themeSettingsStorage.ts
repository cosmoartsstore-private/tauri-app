/**
 * 端末単位の表示設定を保存する境界。
 * 応募者、抽選結果、抽選・マッチング条件などの業務データはSQLiteへ保存する。
 */

import { STORAGE_KEYS } from '@/config/constants';
import { normalizeThemeCustomization, type ThemeCustomizationState } from '@/config/themeCustomization';
import { DEFAULT_THEME_ID, THEME_IDS, type ThemeId } from '@/config/themes';
import { readBrowserStorageItem, writeBrowserStorageItem } from './deviceSettingsStorage';

/** JSON 文字列を object として読み取る。壊れた JSON や配列は復元不可として扱う。 */
function parseStoredObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** 起動時に読み込んだ端末設定からテーマを復元する。未保存または不正値なら既定テーマを返す。 */
export function getInitialThemeId(): ThemeId {
  const raw = readBrowserStorageItem(STORAGE_KEYS.THEME);
  if (!raw) return DEFAULT_THEME_ID;
  const id = raw.trim();
  return THEME_IDS.includes(id as ThemeId) ? (id as ThemeId) : DEFAULT_THEME_ID;
}

/** 起動時に読み込んだテーマカラー設定を復元する。壊れた値は既定設定に戻す。 */
export function getInitialThemeCustomization(): ThemeCustomizationState {
  const stored = parseStoredObject(readBrowserStorageItem(STORAGE_KEYS.THEME_CUSTOMIZATION));
  return normalizeThemeCustomization(stored);
}

/** テーマ選択を保存し、確定できた場合だけtrueを返す。 */
export function persistTheme(themeId: ThemeId): Promise<boolean> {
  return writeBrowserStorageItem(STORAGE_KEYS.THEME, themeId);
}

/** テーマカラー設定を保存し、確定できた場合だけtrueを返す。 */
export function persistThemeCustomization(customization: ThemeCustomizationState): Promise<boolean> {
  return writeBrowserStorageItem(STORAGE_KEYS.THEME_CUSTOMIZATION, JSON.stringify(normalizeThemeCustomization(customization)));
}

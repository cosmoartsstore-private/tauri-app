import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getInitialThemeCustomization,
  getInitialThemeId,
  persistTheme,
  persistThemeCustomization,
} from './themeSettingsStorage';

// 読込失敗時の復元値と保存先を本体定数から独立して固定する。
const expectedDefaultCustomization = {
  dark: { accent: '#5865F2', colors: ['#1A0A1A', '#05121B'], direction: 135, intensity: 70 },
  skyblue: { hue: 204 },
};

function createStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    clear: vi.fn(() => values.clear()),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    key: vi.fn((index: number) => Array.from(values.keys())[index] ?? null),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
}

function installWindowWithStorage(storage: Storage): void {
  vi.stubGlobal('window', { localStorage: storage });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('theme storage', () => {
  it('有効なテーマを復元し、不正値は既定テーマへ戻す', () => {
    installWindowWithStorage(
      createStorage({
        stargazer_theme_id: ' skyblue ',
      }),
    );
    expect(getInitialThemeId()).toBe('skyblue');

    installWindowWithStorage(
      createStorage({
        stargazer_theme_id: 'invalid',
      }),
    );
    expect(getInitialThemeId()).toBe('dark');
  });

  it('テーマとカスタマイズをそれぞれの端末設定キーへ保存する', async () => {
    const storage = createStorage();
    installWindowWithStorage(storage);
    const customization = {
      ...expectedDefaultCustomization,
      skyblue: { hue: 180 },
    };

    await persistTheme('skyblue');
    await persistThemeCustomization(customization);

    expect(storage.setItem).toHaveBeenCalledWith('stargazer_theme_id', 'skyblue');
    expect(storage.setItem).toHaveBeenCalledWith(
      'stargazer_theme_customization',
      JSON.stringify(customization),
    );
  });

  it('壊れたカスタマイズ値・配列・プリミティブは既定値へ戻す', () => {
    for (const raw of ['{invalid', '[]', '"text"', '123']) {
      installWindowWithStorage(
        createStorage({
          stargazer_theme_customization: raw,
        }),
      );
      expect(getInitialThemeCustomization()).toEqual(expectedDefaultCustomization);
    }
  });

  it('localStorageを利用できない場合も既定値を返す', () => {
    vi.stubGlobal('window', undefined);

    expect(getInitialThemeId()).toBe('dark');
    expect(getInitialThemeCustomization()).toEqual(expectedDefaultCustomization);
  });
});

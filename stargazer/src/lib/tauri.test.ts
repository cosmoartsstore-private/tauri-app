import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as bridge from './tauri';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke, isTauri: native.isTauri }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, save: native.save }));

const settings: bridge.DataBackupDeviceSettings = {
  stargazer_theme_id: 'dark',
  stargazer_theme_customization: null,
  stargazer_import_column_mappings: '{"version":1,"entries":[]}',
  stargazer_applicant_display_columns: null,
  'stargazer:lastLocation': '{"eventName":"イベントA"}',
};

function installStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
  };
  vi.stubGlobal('window', { localStorage: storage });
  return { values, storage };
}

beforeEach(async () => {
  vi.resetAllMocks();
  native.isTauri.mockReturnValue(true);
  native.invoke.mockResolvedValue(settings);
  await bridge.initializeDeviceSettingsRestore();
  native.invoke.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('バックアップの端末設定', () => {
  it('設定5種を元の文字列と未保存値のまま読み取る', async () => {
    const initial = Object.fromEntries(
      Object.entries(settings).filter((entry): entry is [string, string] => entry[1] !== null),
    );
    installStorage(initial);
    expect(await bridge.getDataBackupDeviceSettings()).toEqual(settings);
    expect(native.invoke).toHaveBeenCalledWith('get_device_settings');
  });

  it('読込拒否時に未保存値としてバックアップしない', async () => {
    native.invoke.mockRejectedValue(new Error('読込拒否'));
    await expect(bridge.getDataBackupDeviceSettings()).rejects.toThrow('読込拒否');
  });

  it('起動時にData側の確定設定を読み、古いブラウザ値を使用しない', async () => {
    const { storage } = installStorage({
      stargazer_theme_id: 'skyblue',
      'stargazer:deviceSettingsRestore': 'invalid-old-record',
    });
    await bridge.initializeDeviceSettingsRestore();
    expect(await bridge.getDataBackupDeviceSettings()).toEqual(settings);
    expect(native.invoke).toHaveBeenCalledWith('get_device_settings');
    expect(storage.getItem).not.toHaveBeenCalled();
  });
});

describe('デスクトップcommandと選択ダイアログ', () => {
  it('日時付きZIP名と専用filterを保存ダイアログへ渡す', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 7, 12, 34, 56));
    native.save.mockResolvedValue('chosen.zip');
    await expect(bridge.selectDataBackupDestination()).resolves.toBe('chosen.zip');
    expect(native.save).toHaveBeenCalledWith({
      defaultPath: 'Stargazer-backup-20261007-123456.zip',
      filters: [{ name: 'Stargazer バックアップ', extensions: ['zip'] }],
    });
  });

  it.each(['chosen.zip', null, ['unexpected.zip']])(
    '読込選択は単一パスだけを返す: %s',
    async (selected) => {
      native.open.mockResolvedValue(selected);
      await expect(bridge.selectDataBackupSource()).resolves.toBe(
        typeof selected === 'string' ? selected : null,
      );
      expect(native.open).toHaveBeenCalledWith({
        multiple: false,
        directory: false,
        filters: [{ name: 'Stargazer バックアップ', extensions: ['zip'] }],
      });
    },
  );

  it('command名と引数の契約を保持して作成・検証・破棄・復元を呼ぶ', async () => {
    native.invoke
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ restore_token: 'token', settings })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ settings, cleanup_warning: null });
    await bridge.createDataBackupArchive('destination.zip', settings);
    await expect(bridge.prepareDataBackupRestore('source.zip')).resolves.toEqual({
      restore_token: 'token',
      settings,
    });
    await bridge.cancelPreparedDataBackupRestore('token');
    await expect(bridge.commitPreparedDataBackupRestore('token')).resolves.toEqual({
      settings,
      cleanup_warning: null,
    });
    expect(native.invoke.mock.calls).toEqual([
      ['create_data_backup_archive', { destinationPath: 'destination.zip', settings }],
      ['prepare_data_backup_restore', { sourcePath: 'source.zip' }],
      ['cancel_prepared_data_backup_restore', { restoreToken: 'token' }],
      ['commit_prepared_data_backup_restore', { restoreToken: 'token' }],
    ]);
  });

  it('ブラウザ実行時はバックアップ操作をcommandへ渡さない', async () => {
    native.isTauri.mockReturnValue(false);
    for (const operation of [
      () => bridge.selectDataBackupDestination(),
      () => bridge.selectDataBackupSource(),
      () => bridge.createDataBackupArchive('destination.zip', settings),
      () => bridge.prepareDataBackupRestore('source.zip'),
      () => bridge.cancelPreparedDataBackupRestore('token'),
      () => bridge.commitPreparedDataBackupRestore('token'),
    ]) {
      await expect(operation()).rejects.toThrow(
        'データのバックアップと復元はデスクトップアプリでのみ利用できます。',
      );
    }
    expect(native.invoke).not.toHaveBeenCalled();
    expect(native.save).not.toHaveBeenCalled();
    expect(native.open).not.toHaveBeenCalled();
  });

  it('外部URLはデスクトップcommandまたはブラウザへ渡す', async () => {
    await bridge.openExternalUrl('https://example.test');
    expect(native.invoke).toHaveBeenCalledWith('open_external_url', {
      url: 'https://example.test',
    });
    const openWindow = vi.fn();
    vi.stubGlobal('window', { open: openWindow });
    native.isTauri.mockReturnValue(false);
    await bridge.openExternalUrl('https://example.test/browser');
    expect(openWindow).toHaveBeenCalledWith(
      'https://example.test/browser',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('StellaRecordの確認・登録・登録解除をデスクトップcommandへ渡す', async () => {
    native.invoke.mockResolvedValueOnce(true);
    await expect(bridge.isStellaRecordAvailable()).resolves.toBe(true);
    await bridge.registerToStellaRecord();
    await bridge.unregisterFromStellaRecord();
    expect(native.invoke.mock.calls).toEqual([
      ['check_stellarecord_available'],
      ['register_to_stellarecord'],
      ['unregister_from_stellarecord'],
    ]);
    native.isTauri.mockReturnValue(false);
    await expect(bridge.isStellaRecordAvailable()).resolves.toBe(false);
    await expect(bridge.registerToStellaRecord()).rejects.toThrow(
      'StellaRecordへの登録はデスクトップアプリでのみ利用できます。',
    );
    await expect(bridge.unregisterFromStellaRecord()).rejects.toThrow(
      'StellaRecordからの登録解除はデスクトップアプリでのみ利用できます。',
    );
    expect(native.invoke).toHaveBeenCalledTimes(3);
  });
});

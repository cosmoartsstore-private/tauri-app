import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCommittedDeviceSettings, type DeviceSettingValues, getBrowserStorage, getDeviceSettingsSnapshot, initializeDeviceSettingsStorage, readBrowserStorageItem, readBrowserStorageItemResult, removeBrowserStorageItem, runWithDeviceSettingsStorage, writeBrowserStorageItem } from './deviceSettingsStorage';

const native = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => native);
const oldSettings: DeviceSettingValues = { stargazer_theme_id: 'skyblue', stargazer_theme_customization: 'customization-before', stargazer_import_column_mappings: 'mapping-before', stargazer_applicant_display_columns: 'columns-before', 'stargazer:lastLocation': 'location-before' };
const restoredSettings: DeviceSettingValues = { stargazer_theme_id: 'dark', stargazer_theme_customization: 'customization-after', stargazer_import_column_mappings: 'mapping-after', stargazer_applicant_display_columns: 'columns-after', 'stargazer:lastLocation': null };

function createStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return { get length() { return values.size; }, clear: vi.fn(() => values.clear()), getItem: vi.fn((key: string) => values.get(key) ?? null), key: vi.fn((index: number) => Array.from(values.keys())[index] ?? null), removeItem: vi.fn((key: string) => { values.delete(key); }), setItem: vi.fn((key: string, value: string) => { values.set(key, value); }) };
}

function installStorage(storage = createStorage()): Storage {
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
}

beforeEach(async () => {
  vi.resetAllMocks();
  native.isTauri.mockReturnValue(false);
  installStorage();
  await initializeDeviceSettingsStorage();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('ブラウザ開発時の保存境界', () => {
  it('ブラウザ外では読込・書込・削除の失敗を返す', async () => {
    vi.stubGlobal('window', undefined);
    expect(getBrowserStorage()).toBeNull();
    expect(readBrowserStorageItem('sample')).toBeNull();
    expect(readBrowserStorageItemResult('sample')).toEqual({ ok: false, value: null });
    expect(await writeBrowserStorageItem('sample', 'value')).toBe(false);
    expect(await removeBrowserStorageItem('sample')).toBe(false);
  });
  it('localStorage取得拒否を未保存の成功として扱わない', async () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('blocked'); } });
    expect(getBrowserStorage()).toBeNull();
    expect(readBrowserStorageItemResult('sample')).toEqual({ ok: false, value: null });
    expect(await writeBrowserStorageItem('sample', 'value')).toBe(false);
    expect(await removeBrowserStorageItem('sample')).toBe(false);
  });
  it('文字列の保存・再読込・削除を確認し、未保存値はnullとして読み取る', async () => {
    const storage = installStorage();
    expect(getBrowserStorage()).toBe(storage);
    expect(readBrowserStorageItemResult('sample')).toEqual({ ok: true, value: null });
    expect(await writeBrowserStorageItem('sample', 'value')).toBe(true);
    expect(readBrowserStorageItem('sample')).toBe('value');
    expect(await removeBrowserStorageItem('sample')).toBe(true);
    expect(readBrowserStorageItemResult('sample')).toEqual({ ok: true, value: null });
  });
  it('個別読込の拒否を失敗として返す', () => {
    const storage = installStorage();
    vi.mocked(storage.getItem).mockImplementation(() => { throw new Error('read blocked'); });
    expect(readBrowserStorageItemResult('sample')).toEqual({ ok: false, value: null });
    expect(readBrowserStorageItem('sample')).toBeNull();
  });
  it.each(['write', 'remove'])('%sの拒否で旧値を保持し、拒否解除後に再操作できる', async operation => {
    const storage = installStorage(createStorage({ sample: 'old' }));
    const method = operation === 'write' ? storage.setItem : storage.removeItem;
    vi.mocked(method).mockImplementationOnce(() => { throw new Error('write blocked'); });
    const save = () => operation === 'write' ? writeBrowserStorageItem('sample', 'new') : removeBrowserStorageItem('sample');
    expect(await save()).toBe(false);
    expect(readBrowserStorageItem('sample')).toBe('old');
    expect(await save()).toBe(true);
    expect(readBrowserStorageItem('sample')).toBe(operation === 'write' ? 'new' : null);
  });
});

describe('デスクトップの確定した端末設定', () => {
  beforeEach(async () => {
    native.isTauri.mockReturnValue(true);
    native.invoke.mockResolvedValue({ ...oldSettings });
    await initializeDeviceSettingsStorage();
    native.invoke.mockClear();
  });
  it('Nativeの5設定を読み、古いlocalStorageと残存復元記録を参照しない', async () => {
    const storage = installStorage(createStorage({ stargazer_theme_id: 'dark', 'stargazer:deviceSettingsRestore': 'broken-old-record' }));
    expect(await getDeviceSettingsSnapshot()).toEqual(oldSettings);
    for (const [key, value] of Object.entries(oldSettings)) expect(readBrowserStorageItem(key)).toBe(value);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it('保存完了前は旧確定値を保持し、完了後だけ再読込値を更新する', async () => {
    let finish!: () => void;
    native.invoke.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const saving = writeBrowserStorageItem('stargazer_theme_id', 'dark');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledWith('set_device_setting', { key: 'stargazer_theme_id', value: 'dark' }));
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('skyblue');
    finish();
    expect(await saving).toBe(true);
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('dark');
  });
  it('保存失敗で成功を返さず、次の設定変更と失敗した設定の再試行を行える', async () => {
    native.invoke.mockRejectedValueOnce(new Error('disk locked')).mockResolvedValue(undefined);
    expect(await writeBrowserStorageItem('stargazer_theme_id', 'dark')).toBe(false);
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('skyblue');
    expect(await removeBrowserStorageItem('stargazer:lastLocation')).toBe(true);
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('skyblue');
    expect(readBrowserStorageItem('stargazer:lastLocation')).toBeNull();
    expect(await writeBrowserStorageItem('stargazer_theme_id', 'dark')).toBe(true);
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('dark');
  });
  it('連続した同じ設定の変更を入力順に保存し、最後の値を残す', async () => {
    let finish!: () => void;
    native.invoke.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
    const first = writeBrowserStorageItem('stargazer_theme_id', 'dark');
    const last = writeBrowserStorageItem('stargazer_theme_id', 'skyblue');
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledTimes(1));
    finish();
    expect(await first).toBe(true); expect(await last).toBe(true);
    expect(native.invoke.mock.calls).toEqual([['set_device_setting', { key: 'stargazer_theme_id', value: 'dark' }], ['set_device_setting', { key: 'stargazer_theme_id', value: 'skyblue' }]]);
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('skyblue');
  });
  it('バックアップの読込は保留中保存の完了を待ち、保存先の5値をそのまま取得する', async () => {
    let finish!: () => void;
    native.invoke.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValueOnce(restoredSettings);
    const saving = writeBrowserStorageItem('stargazer_theme_id', 'dark');
    const snapshot = getDeviceSettingsSnapshot();
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledTimes(1));
    finish(); await saving;
    expect(await snapshot).toEqual(restoredSettings);
    expect(native.invoke.mock.calls[1]).toEqual(['get_device_settings']);
  });
  it('復元中の通常編集は復元確定後に保存し、復元記録が新しい編集を上書きしない', async () => {
    let finish!: () => void;
    const restoring = runWithDeviceSettingsStorage(async () => {
      await new Promise<void>(resolve => { finish = resolve; });
      applyCommittedDeviceSettings(restoredSettings);
    });
    native.invoke.mockResolvedValue(undefined);
    const editing = writeBrowserStorageItem('stargazer_theme_id', 'skyblue');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(native.invoke).not.toHaveBeenCalled();
    expect(readBrowserStorageItem('stargazer:lastLocation')).toBe('location-before');
    finish(); await restoring; expect(await editing).toBe(true);
    expect(readBrowserStorageItem('stargazer_theme_id')).toBe('skyblue');
    expect(readBrowserStorageItem('stargazer:lastLocation')).toBeNull();
    expect(readBrowserStorageItem('stargazer_import_column_mappings')).toBe('mapping-after');
  });
  it('復元が確定しない場合は旧5値を保持し、その後の編集を保存できる', async () => {
    await expect(runWithDeviceSettingsStorage(async () => { throw new Error('restore failed'); })).rejects.toThrow('restore failed');
    for (const [key, value] of Object.entries(oldSettings)) expect(readBrowserStorageItem(key)).toBe(value);
    native.invoke.mockResolvedValue(undefined);
    expect(await writeBrowserStorageItem('stargazer_theme_id', 'dark')).toBe(true);
    expect(readBrowserStorageItem('stargazer_import_column_mappings')).toBe('mapping-before');
  });
  it.each([new Error('read refused'), { stargazer_theme_id: 'dark' }])('起動時にNative設定を取得できない場合、古いブラウザ値へ読み替えない: %s', async value => {
    installStorage(createStorage({ stargazer_theme_id: 'dark' }));
    if (value instanceof Error) native.invoke.mockRejectedValue(value); else native.invoke.mockResolvedValue(value);
    await expect(initializeDeviceSettingsStorage()).rejects.toThrow();
    expect(readBrowserStorageItemResult('stargazer_theme_id')).toEqual({ ok: false, value: null });
    expect(await writeBrowserStorageItem('stargazer_theme_id', 'skyblue')).toBe(false);
  });
  it('バックアップ取得拒否で未保存5値を返さず、再操作できる', async () => {
    native.invoke.mockRejectedValueOnce(new Error('read refused')).mockResolvedValueOnce(oldSettings);
    await expect(getDeviceSettingsSnapshot()).rejects.toThrow('read refused');
    expect(await getDeviceSettingsSnapshot()).toEqual(oldSettings);
  });
});

// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '@/app/App';
import { STORAGE_KEYS } from '@/config/constants';
import {
  type DeviceSettingValues,
  initializeDeviceSettingsStorage,
  readBrowserStorageItem,
} from '@/lib/deviceSettingsStorage';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';

type CloseHandler = (event: { preventDefault: () => void }) => Promise<void>;
const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  destroy: vi.fn(),
  onCloseRequested: vi.fn(),
  unlisten: vi.fn(),
  close: null as CloseHandler | null,
  mobile: false,
  mediaListeners: new Set<(event: MediaQueryListEvent) => void>(),
}));
const renderer = vi.hoisted(() => ({
  createRoot: vi.fn(),
  originalCreateRoot: null as typeof import('react-dom/client').createRoot | null,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke, isTauri: () => true }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: native.onCloseRequested, destroy: native.destroy }),
}));
vi.mock('react-dom/client', async (load) => {
  const original = await load<typeof import('react-dom/client')>();
  renderer.originalCreateRoot = original.createRoot;
  return {
    ...original,
    createRoot: renderer.createRoot,
    default: { ...original, createRoot: renderer.createRoot },
  };
});
let restoreDom = () => {};
let savedDeviceSettings: DeviceSettingValues;
beforeEach(async () => {
  vi.resetAllMocks();
  window.localStorage.clear();
  native.close = null;
  native.mobile = false;
  native.mediaListeners.clear();
  restoreDom = installDomInteractionBoundary();
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      media,
      matches: native.mobile,
      addEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) =>
        native.mediaListeners.add(listener),
      removeEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) =>
        native.mediaListeners.delete(listener),
    })),
  );
  savedDeviceSettings = {
    stargazer_theme_id: null,
    stargazer_theme_customization: null,
    stargazer_import_column_mappings: null,
    stargazer_applicant_display_columns: null,
    'stargazer:lastLocation': null,
  };
  native.invoke.mockImplementation(
    async (command: string, args?: { key: keyof DeviceSettingValues; value: string | null }) => {
      if (command === 'list_events') return [];
      if (command === 'get_device_settings') return { ...savedDeviceSettings };
      if (command === 'set_device_setting') {
        if (!args) throw new Error('expected set_device_setting args');
        savedDeviceSettings = { ...savedDeviceSettings, [args.key]: args.value };
        return;
      }
      if (command === 'get_startup_session_cleanup_error') return null;
      throw new Error(`未定義のcommand: ${command}`);
    },
  );
  await initializeDeviceSettingsStorage();
  native.invoke.mockClear();
  native.onCloseRequested.mockImplementation(async (handler: CloseHandler) => {
    native.close = handler;
    return native.unlisten;
  });
  native.destroy.mockResolvedValue(undefined);
  renderer.createRoot.mockImplementation((container, options) => {
    if (!renderer.originalCreateRoot) throw new Error('expected originalCreateRoot');
    return renderer.originalCreateRoot(container, options);
  });
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  restoreDom();
});

// 即時に完了するnative fixtureの更新をactで確定し、起動完了と操作可能状態を検証する。
async function ready() {
  await act(async () => {});
  expect(screen.queryByText(expectedMessage('AppContainer.dataLoading'))).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: expectedMessage('AppContainer.guide') })
      .disabled,
  ).toBe(false);
}
function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function invokeClose(event: { preventDefault: () => void }): Promise<void> {
  if (!native.close) throw new Error('expected close handler');
  return native.close(event);
}
function requireInvokeImpl() {
  const impl = native.invoke.getMockImplementation();
  if (!impl) throw new Error('expected invoke implementation');
  return impl;
}
function requireOriginalCreateRoot() {
  if (!renderer.originalCreateRoot) throw new Error('expected originalCreateRoot');
  return renderer.originalCreateRoot;
}

describe('実際のApp・Provider・主画面の接続', () => {
  it('起動はイベント一覧を取得して未選択の業務画面を無効にし、ガイド遷移とscroll初期化を接続する', async () => {
    render(<App />);
    await ready();
    expect(native.invoke).toHaveBeenCalledWith('list_events');
    expect(native.invoke).toHaveBeenCalledWith('get_startup_session_cleanup_error');
    for (const key of ['dataManagement', 'internalManagement']) {
      const name = expectedMessage('AppContainer.disabledPage', {
        pageName: expectedMessage(`AppContainer.${key}`),
      });
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    expect(native.onCloseRequested).toHaveBeenCalledTimes(1);
    expect(native.destroy).not.toHaveBeenCalled();

    const scroll = screen.getByRole('main').firstElementChild as HTMLElement;
    scroll.scrollTop = 100;
    scroll.scrollLeft = 50;
    const guide = screen.getByRole('button', { name: expectedMessage('AppContainer.guide') });
    await act(async () => {
      fireEvent.mouseDown(guide);
      fireEvent.click(guide);
    });
    expect(guide.getAttribute('aria-current')).toBe('page');
    expect(scroll.scrollTop).toBe(0);
    expect(scroll.scrollLeft).toBe(0);
    const events = screen.getByRole('button', {
      name: expectedMessage('AppContainer.eventManagement'),
    });
    await act(async () => {
      fireEvent.click(events);
    });
    expect(events.getAttribute('aria-current')).toBe('page');
  });

  it('モバイルメニューは表示・focus・Escape・外部操作・画面幅変更を接続する', async () => {
    native.mobile = true;
    render(<App />);
    await ready();
    const sidebar = document.getElementById('app-sidebar');
    if (!sidebar) throw new Error('expected app-sidebar');
    const main = screen.getByRole('main');
    const menu = screen.getByRole('button', { name: expectedMessage('AppContainer.openMenu') });
    expect(sidebar.hasAttribute('inert')).toBe(true);
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(sidebar.hasAttribute('inert')).toBe(false);
    expect(main.hasAttribute('inert')).toBe(true);
    expect(sidebar.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(sidebar.hasAttribute('inert')).toBe(true);
    expect(main.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(menu);
    fireEvent.click(menu);
    const overlay = screen
      .getAllByRole('button', { name: expectedMessage('AppContainer.closeMenu') })
      .find((item) => item.getAttribute('aria-controls') === null);
    if (!overlay) throw new Error('expected overlay close button');
    fireEvent.click(overlay);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menu);
    act(() => {
      for (const listener of native.mediaListeners)
        listener({ matches: false } as MediaQueryListEvent);
    });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(sidebar.hasAttribute('inert')).toBe(false);
  });

  it('テーマ入力はbodyと端末設定へ反映し、画面を離れても保存値を保持する', async () => {
    render(<App />);
    await ready();
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('ThemeSelector.openButton') }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: expectedMessage('ThemeSelector.skyblueThemeName') }),
      );
    });
    expect(document.body.dataset.theme).toBe('skyblue');
    expect(readBrowserStorageItem(STORAGE_KEYS.THEME)).toBe('skyblue');
    await act(async () => {
      fireEvent.change(screen.getByRole('slider'), { target: { value: '120' } });
    });
    const storedCustomization = readBrowserStorageItem(STORAGE_KEYS.THEME_CUSTOMIZATION);
    expect(storedCustomization).not.toBeNull();
    expect(JSON.parse(storedCustomization ?? '{}').skyblue.hue).toBe(120);
    const closeButtons = screen.getAllByRole('button', { name: expectedMessage('common.close') });
    const lastClose = closeButtons.at(-1);
    if (!lastClose) throw new Error('expected close button');
    fireEvent.click(lastClose);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: expectedMessage('AppContainer.guide') }));
    });
    expect(document.body.dataset.theme).toBe('skyblue');
    expect(readBrowserStorageItem(STORAGE_KEYS.THEME)).toBe('skyblue');
  });

  it('テーマ保存の失敗は表示と未保存を区別して通知し、次の画面移動で再試行できる', async () => {
    render(<App />);
    await ready();
    const usual = requireInvokeImpl();
    let failed = false;
    native.invoke.mockImplementation(
      async (command: string, args?: { key: keyof DeviceSettingValues; value: string | null }) => {
        if (command === 'set_device_setting' && args?.key === STORAGE_KEYS.THEME && !failed) {
          failed = true;
          throw new Error('設定の書込み拒否');
        }
        return usual(command, args);
      },
    );
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('ThemeSelector.openButton') }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: expectedMessage('ThemeSelector.skyblueThemeName') }),
      );
    });
    expect(
      screen.getByRole('dialog', { name: expectedMessage('ThemeSelector.dialogTitle') })
        .textContent,
    ).toContain(expectedMessage('AppContainer.themeSaveFailed'));
    expect(document.body.dataset.theme).toBe('skyblue');
    expect(savedDeviceSettings.stargazer_theme_id).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.close') }));
    const closeButtons = screen.getAllByRole('button', { name: expectedMessage('common.close') });
    const lastClose = closeButtons.at(-1);
    if (!lastClose) throw new Error('expected close button');
    fireEvent.click(lastClose);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: expectedMessage('AppContainer.guide') }));
    });
    expect(readBrowserStorageItem(STORAGE_KEYS.THEME)).toBe('skyblue');
    expect(savedDeviceSettings.stargazer_theme_id).toBe('skyblue');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('テーマ保存待ちの終了と二重終了は保存完了までwindowを破棄しない', async () => {
    render(<App />);
    await ready();
    const pending = deferred();
    const usual = requireInvokeImpl();
    native.invoke.mockImplementation(
      async (command: string, args?: { key: keyof DeviceSettingValues; value: string | null }) => {
        if (command === 'set_device_setting') await pending.promise;
        return usual(command, args);
      },
    );
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('ThemeSelector.openButton') }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: expectedMessage('ThemeSelector.skyblueThemeName') }),
      );
    });
    const preventDefault = vi.fn();
    let closing = Promise.resolve();
    act(() => {
      closing = invokeClose({ preventDefault });
    });
    await act(async () => {
      await invokeClose({ preventDefault });
    });
    expect(native.destroy).not.toHaveBeenCalled();
    expect(savedDeviceSettings.stargazer_theme_id).toBeNull();
    await act(async () => {
      pending.resolve();
      await closing;
    });
    expect(savedDeviceSettings.stargazer_theme_id).toBe('skyblue');
    expect(native.destroy).toHaveBeenCalledOnce();
  });

  it('通常終了は確認処理を待って1回だけnative windowを破棄し、unmountで登録を解除する', async () => {
    const { unmount } = render(<App />);
    await ready();
    const pending = deferred();
    native.destroy.mockReturnValueOnce(pending.promise);
    const preventDefault = vi.fn();
    let closing = Promise.resolve();
    act(() => {
      closing = invokeClose({ preventDefault });
    });
    await waitFor(() => expect(native.destroy).toHaveBeenCalledTimes(1));
    await act(async () => {
      await invokeClose({ preventDefault });
      pending.resolve();
      await closing;
    });
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(native.destroy).toHaveBeenCalledTimes(1);
    unmount();
    expect(native.unlisten).toHaveBeenCalledTimes(1);
    expect(native.mediaListeners.size).toBe(0);
    expect(document.body.dataset.theme).toBeUndefined();
  });

  it('native windowの破棄失敗は通知を出して終了成功と区別する', async () => {
    render(<App />);
    await ready();
    native.destroy.mockRejectedValueOnce(new Error('破棄不能'));
    await act(async () => {
      await invokeClose({ preventDefault: vi.fn() });
    });
    expect(screen.getByRole('dialog')).toBeDefined();
    expect(screen.getByText(expectedMessage('AppContainer.exitSaveFailed'))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.close') }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('初期化失敗を共通dialogへ表示し、閉じた後もガイドを利用できる', async () => {
    native.invoke.mockImplementation(async (command: string) => {
      if (command === 'get_startup_session_cleanup_error') throw new Error('初期化不能');
      if (command === 'list_events') return [];
      throw new Error(`未定義のcommand: ${command}`);
    });
    render(<App />);
    await screen.findByText(expectedMessage('AppContext.initializationFailed'));
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.close') }));
    await ready();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: expectedMessage('AppContainer.guide') }));
    });
    expect(screen.getByRole('tab', { name: expectedMessage('GuidePage.tab.flow') })).toBeDefined();
  });

  it('画面破棄後に返ったclose listenerも1回だけ解除する', async () => {
    let attach: (callback: () => void) => void = () => {};
    native.onCloseRequested.mockReturnValueOnce(
      new Promise<() => void>((done) => {
        attach = done;
      }),
    );
    const { unmount } = render(<App />);
    unmount();
    await act(async () => {
      attach(native.unlisten);
    });
    expect(native.unlisten).toHaveBeenCalledTimes(1);
    expect(native.mediaListeners.size).toBe(0);
  });

  it('実際のmain入口はReactDOMのrootへStrictModeでAppをmountし、終了時に全listenerを解除できる', async () => {
    vi.resetModules();
    const container = document.createElement('div');
    container.id = 'root';
    document.body.append(container);
    let mountedRoot: Root | null = null;
    renderer.createRoot.mockImplementation((target, options) => {
      const root = requireOriginalCreateRoot()(target, options);
      mountedRoot = root;
      return root;
    });
    try {
      await act(async () => {
        await import('@/main');
      });
      await ready();
      expect(renderer.createRoot).toHaveBeenCalledTimes(1);
      expect(renderer.createRoot).toHaveBeenCalledWith(container);
      expect(
        within(container).getByRole('navigation', {
          name: expectedMessage('AppContainer.navigationLabel'),
        }),
      ).toBeDefined();
      expect(
        native.invoke.mock.calls.filter(
          ([command]) => command === 'get_startup_session_cleanup_error',
        ),
      ).toHaveLength(1);
    } finally {
      await act(async () => {
        mountedRoot?.unmount();
      });
      container.remove();
    }
    expect(native.unlisten).toHaveBeenCalledTimes(native.onCloseRequested.mock.calls.length);
    expect(native.mediaListeners.size).toBe(0);
  });

  it('起動時のData確定状態を取得するまでは通常画面もDB初期化も開始しない', async () => {
    vi.resetModules();
    const container = document.createElement('div');
    container.id = 'root';
    document.body.append(container);
    let release: () => void = () => {};
    const pending = new Promise<Record<string, null>>((resolve) => {
      release = () =>
        resolve({
          stargazer_theme_id: null,
          stargazer_theme_customization: null,
          stargazer_import_column_mappings: null,
          stargazer_applicant_display_columns: null,
          'stargazer:lastLocation': null,
        });
    });
    const usual = requireInvokeImpl();
    let mountedRoot: Root | null = null;
    native.invoke.mockImplementation((command: string, ...args: unknown[]) =>
      command === 'get_device_settings' ? pending : usual(command, ...args),
    );
    renderer.createRoot.mockImplementation((target, options) => {
      const root = requireOriginalCreateRoot()(target, options);
      mountedRoot = root;
      return root;
    });
    try {
      await act(async () => {
        await import('@/main');
      });
      expect(container.textContent).toBe('');
      expect(native.invoke.mock.calls).toEqual([['get_device_settings']]);
      await act(async () => {
        release();
      });
      await ready();
      expect(
        within(container).getByRole('navigation', {
          name: expectedMessage('AppContainer.navigationLabel'),
        }),
      ).toBeDefined();
    } finally {
      release();
      await act(async () => {
        mountedRoot?.unmount();
      });
      container.remove();
    }
  });

  it('起動時のData確定状態が不正な場合は詳細を表示し、通常画面もDB初期化も開始しない', async () => {
    vi.resetModules();
    const container = document.createElement('div');
    container.id = 'root';
    document.body.append(container);
    const detail = '復元した端末設定の確定状態が不正です。Dataと設定は変更していません';
    const before = Object.entries(localStorage);
    let mountedRoot: Root | null = null;
    native.invoke.mockImplementation(async (command: string) => {
      if (command === 'get_device_settings') throw detail;
      throw new Error(`起動停止後に呼ばれたcommand: ${command}`);
    });
    renderer.createRoot.mockImplementation((target, options) => {
      const root = requireOriginalCreateRoot()(target, options);
      mountedRoot = root;
      return root;
    });
    try {
      await act(async () => {
        await import('@/main');
      });
      expect(within(container).getByRole('alert').textContent).toBe(detail);
      expect(within(container).getByRole('heading').textContent).toBe(
        expectedMessage('ErrorBoundary.heading'),
      );
      expect(within(container).queryByRole('navigation')).toBeNull();
      expect(native.invoke.mock.calls).toEqual([['get_device_settings']]);
      expect(Object.entries(localStorage)).toEqual(before);
      expect(native.onCloseRequested).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        mountedRoot?.unmount();
      });
      container.remove();
    }
  });
});

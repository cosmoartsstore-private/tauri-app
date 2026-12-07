// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext, useContext, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/config/constants';
import { enqueueEventWrite } from '@/lib/db/repositories/commandContext';
import { initializeDeviceSettingsStorage, writeBrowserStorageItem } from '@/lib/deviceSettingsStorage';
import * as fileReading from '@/lib/fileReading';
import { flushPendingPageCommits, registerPendingPageCommit } from '@/lib/pageCommitRegistry';
import {
  type DataBackupDeviceSettings,
  type DataRestoreResult,
  getDataBackupDeviceSettings,
} from '@/lib/tauri';
import { useEventLifecycleState } from '@/stores/useEventLifecycleState';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import {
  EventManagementPage,
  type EventManagementPageProps,
} from './EventManagementPage';

const boundary = vi.hoisted(() => ({
  event: null as string | null,
  session: null as string | null,
  generation: 1,
  names: ['Alpha', 'Beta'],
  initialEvent: 'Alpha' as string | null,
  meta: { notes: '既存の紹介' as string | null, photo_data_url: null as string | null },
  native: vi.fn(),
  read: vi.fn(),
  initialize: vi.fn(),
  openEvent: vi.fn(),
  closeEvent: vi.fn(),
  openSession: vi.fn(),
  closeSession: vi.fn(),
  saveDialog: vi.fn(),
  openDialog: vi.fn(),
  uiGeneration: vi.fn(),
  reset: vi.fn(),
  savedLocation: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) =>
    command === 'get_event_meta' ? boundary.read(command, args) : boundary.native(command, args),
  isTauri: () => true,
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: boundary.openDialog,
  save: boundary.saveDialog,
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentSessionTimestamp: () => boundary.session,
  getCurrentConnectionGeneration: () => boundary.generation,
  getCurrentEventConnectionGeneration: () => boundary.generation,
  openEvent: boundary.openEvent,
  closeEvent: boundary.closeEvent,
  openSession: boundary.openSession,
  closeSession: boundary.closeSession,
}));
vi.mock('@/lib/db/initializer', () => ({
  initializeApp: boundary.initialize,
  saveLastLocation: boundary.savedLocation,
  clearSavedLocation: vi.fn(),
}));
type LifecycleState = ReturnType<typeof useEventLifecycleState>;
const FixtureContext = createContext<LifecycleState | null>(null);
let state: LifecycleState;
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const value = useContext(FixtureContext);
    if (value === null) throw new Error('イベントfixtureのContextがありません');
    return value;
  },
}));
// lifecycle hook・repository・backup処理を実際に接続し、DB接続・native・OS dialogだけを置き換える。
function Harness(props: EventManagementPageProps) {
  const [, setCasts] = useState<CastBean[]>([]);
  const [, setApplicants] = useState<UserBean[]>([]);
  state = useEventLifecycleState({
    setCasts,
    setApplicants,
    beginSessionUiMutation: boundary.uiGeneration,
    clearSessionWorkflowState: boundary.reset,
    resetMatching: boundary.reset,
  });
  return (
    <FixtureContext.Provider value={state}>
      {state.isDbReady && <EventManagementPage {...props} />}
    </FixtureContext.Provider>
  );
}
const settings: DataBackupDeviceSettings = {
  stargazer_theme_id: 'dark',
  stargazer_theme_customization: null,
  stargazer_import_column_mappings: null,
  stargazer_applicant_display_columns: null,
  'stargazer:lastLocation': null,
};
let nativeSettings: DataBackupDeviceSettings = { ...settings };
function nativeCommand(command: string, args?: Record<string, unknown>) {
  if (command === 'get_device_settings') return { ...nativeSettings };
  if (command === 'set_device_setting') {
    nativeSettings = { ...nativeSettings, [args?.key as string]: (args?.value as string | null) ?? null };
    return;
  }
  if (command === 'list_events') return [...boundary.names];
  if (command === 'get_event_meta_read_only')
    return { notes: '未使用イベントの紹介', photo_data_url: null };
  if (command === 'create_event') {
    boundary.names.push(args?.eventName as string);
    return;
  }
  if (command === 'rename_event') {
    boundary.names = boundary.names.map((name) =>
      name === args?.oldName ? (args?.newName as string) : name,
    );
    return;
  }
  if (command === 'delete_event') {
    boundary.names = boundary.names.filter((name) => name !== args?.eventName);
    return;
  }
  if (command === 'create_import_session_atomic') return 'session';
  if (command === 'prepare_data_backup_restore')
    return { restore_token: 'fixture-token', settings };
  if (command === 'commit_prepared_data_backup_restore') {
    nativeSettings = { ...settings };
    return { settings, cleanup_warning: null } satisfies DataRestoreResult;
  }
  return undefined;
}
function deferred<T = void>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function settle() {
  await act(async () => {});
}
async function mount(props: EventManagementPageProps = {}) {
  const view = render(<Harness {...props} />);
  await settle();
  return view;
}
function calls(command: string) {
  return boundary.native.mock.calls.filter(([name]) => name === command);
}
function input(index = 0) {
  return screen.getAllByRole('textbox', {
    name: expectedMessage('EventManagementPage.addPlaceholder'),
  })[index] as HTMLInputElement;
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function eventButton(name: string) {
  return screen.getByRole('button', {
    name:
      name === state.currentEventName
        ? expectedMessage('EventManagementPage.currentEventAriaLabel', { eventName: name })
        : name,
  });
}
async function select(name: string) {
  fireEvent.click(eventButton(name));
  await settle();
}
function alertContains(key: string, params?: Record<string, string | number>) {
  expect(screen.getByRole('dialog').textContent).toContain(expectedMessage(key, params));
}
function holdCommand<T>(command: string, pending: ReturnType<typeof deferred<T>>) {
  let held = false;
  boundary.native.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
    if (name === command && !held) {
      held = true;
      const result = await pending.promise;
      if (name === 'commit_prepared_data_backup_restore')
        nativeSettings = { ...(result as DataRestoreResult).settings };
      return result;
    }
    return nativeCommand(name, args);
  });
}
function failCommand(command: string, error: unknown) {
  boundary.native.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
    if (name === command) throw error;
    return nativeCommand(name, args);
  });
}
let restoreDom = () => {};
beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  localStorage.setItem(STORAGE_KEYS.THEME, 'dark');
  boundary.event = null;
  boundary.session = null;
  boundary.generation = 1;
  boundary.names = ['Alpha', 'Beta'];
  boundary.initialEvent = 'Alpha';
  boundary.meta = { notes: '既存の紹介', photo_data_url: null };
  boundary.initialize.mockImplementation(async () => ({
    events: [...boundary.names],
    lastUsedEvent: boundary.initialEvent,
    startupSessionCleanupError: null,
  }));
  boundary.uiGeneration.mockReturnValue(1);
  boundary.openEvent.mockImplementation(async (name: string) => {
    boundary.event = name;
    boundary.session = null;
    boundary.generation++;
  });
  boundary.closeEvent.mockImplementation(async () => {
    boundary.event = null;
    boundary.session = null;
    boundary.generation++;
  });
  boundary.openSession.mockImplementation(async (timestamp: string) => {
    boundary.session = timestamp;
    boundary.generation++;
  });
  boundary.closeSession.mockImplementation(async () => {
    boundary.session = null;
    boundary.generation++;
  });
  boundary.native.mockImplementation(async (command: string, args?: Record<string, unknown>) =>
    nativeCommand(command, args),
  );
  nativeSettings = { ...settings };
  boundary.savedLocation.mockResolvedValue(true);
  await initializeDeviceSettingsStorage();
  boundary.read.mockImplementation(async () => ({
    notes: boundary.meta.notes,
    photo_data_url: boundary.meta.photo_data_url,
  }));
  boundary.openDialog.mockResolvedValue('C:/fixture/source.zip');
  boundary.saveDialog.mockResolvedValue('C:/fixture/destination.zip');
  restoreDom = installDomInteractionBoundary();
});

describe('event写真の保存・読込失敗と接続世代', () => {
  function photoInput() {
    return document.querySelector('input[type="file"]') as HTMLInputElement;
  }
  function upload() {
    fireEvent.change(photoInput(), {
      target: { files: [new File(['写真'], 'photo.png', { type: 'image/png' })] },
    });
  }

  it('実際のFileReader結果を写真項目だけへ保存し、入力欄を再選択可能に戻す', async () => {
    await mount();
    const input = photoInput();
    const picker = vi.spyOn(input, 'click');
    click('EventManagementPage.changePhotoAriaLabel');
    expect(picker).toHaveBeenCalledOnce();
    upload();
    expect(input.value).toBe('');
    await waitFor(() =>
      expect(document.querySelector('img')?.getAttribute('src')).toBe(
        'data:image/png;base64,5YaZ55yf',
      ),
    );
    expect(calls('set_event_meta_atomic')).toEqual([
      [
        'set_event_meta_atomic',
        {
          eventName: 'Alpha',
          patch: {
            update_notes: false,
            notes: null,
            update_photo_data_url: true,
            photo_data_url: 'data:image/png;base64,5YaZ55yf',
          },
        },
      ],
    ]);
  });

  it('写真の未選択では保存を開始しない', async () => {
    await mount();
    const read = vi.spyOn(fileReading, 'readFileAsDataUrl');
    fireEvent.change(photoInput(), { target: { files: [] } });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(calls('set_event_meta_atomic')).toHaveLength(0);
  });

  it.each(['read', 'write'] as const)('写真の%s失敗は段階を区別して通知する', async (stage) => {
    boundary.meta.photo_data_url = 'data:image/png;base64,b2xk';
    await mount();
    const read = vi.spyOn(fileReading, 'readFileAsDataUrl');
    if (stage === 'read') read.mockRejectedValueOnce(new Error('写真読込の失敗'));
    else {
      read.mockResolvedValueOnce('data:image/png;base64,bmV3');
      failCommand('set_event_meta_atomic', new Error('写真保存の失敗'));
    }
    upload();
    await settle();
    alertContains(
      stage === 'read' ? 'common.imageReadFailed' : 'EventManagementPage.photoSaveFailed',
    );
    expect(document.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,b2xk');
  });

  it('写真保存中は次の選択・追加を抑止し、旧接続の完了を表示へ反映しない', async () => {
    const busy = vi.fn();
    await mount({ onBusyChange: busy });
    const read = deferred<string>();
    vi.spyOn(fileReading, 'readFileAsDataUrl').mockReturnValueOnce(read.promise);
    upload();
    expect(eventButton('Beta')).toHaveProperty('disabled', true);
    expect(input()).toHaveProperty('disabled', true);
    boundary.generation++;
    await act(async () => {
      read.resolve('data:image/png;base64,bmV3');
    });
    expect(calls('set_event_meta_atomic')).toHaveLength(0);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it('破棄後の読込失敗は通知せず、共有busyを完了時に解除する', async () => {
    const busy = vi.fn();
    const view = await mount({ onBusyChange: busy });
    const read = deferred<string>();
    vi.spyOn(fileReading, 'readFileAsDataUrl').mockReturnValueOnce(read.promise);
    upload();
    view.unmount();
    await act(async () => {
      read.reject(new Error('破棄後の写真読込失敗'));
    });
    expect(busy.mock.calls).toEqual([[true], [false]]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('backup・restoreの画面操作・制約・通知境界', () => {
  it('backupの取消しはnativeへ到達せず、実行時は書込み完了後に接続を閉じて5設定を渡し元のeventを開き直す', async () => {
    boundary.saveDialog.mockResolvedValueOnce(null);
    const busy = vi.fn();
    await mount({ onBusyChange: busy });
    click('EventManagementPage.backupAction');
    await settle();
    expect(calls('create_data_backup_archive')).toHaveLength(0);
    expect(busy.mock.calls).toEqual([[true], [false]]);

    const pending = deferred();
    const write = enqueueEventWrite('Alpha', () => pending.promise);
    click('EventManagementPage.backupAction');
    await settle();
    expect(calls('create_data_backup_archive')).toHaveLength(0);
    expect(boundary.closeEvent).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve();
      await write;
    });
    expect(calls('create_data_backup_archive')).toEqual([
      ['create_data_backup_archive', { destinationPath: 'C:/fixture/destination.zip', settings }],
    ]);
    expect(boundary.event).toBe('Alpha');
    alertContains('EventManagementPage.backupComplete');
  });

  it('backup失敗は設定読取・native失敗ともに詳細を通知して接続を復元し、再試行を許可する', async () => {
    await mount();
    failCommand('create_data_backup_archive', new Error('native backupの失敗'));
    click('EventManagementPage.backupAction');
    await settle();
    alertContains('EventManagementPage.backupFailed', { detail: 'native backupの失敗' });
    expect(boundary.event).toBe('Alpha');
    expect(boundary.openEvent).toHaveBeenLastCalledWith('Alpha');
    click('common.close');
    boundary.native.mockImplementation(async (command: string, args?: Record<string, unknown>) =>
      nativeCommand(command, args),
    );
    click('EventManagementPage.backupAction');
    await settle();
    alertContains('EventManagementPage.backupComplete');
  });

  it('restoreの選択/確認取消し・dialog失敗・ZIP検証失敗はData置換を開始しない', async () => {
    boundary.openDialog
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('OS dialogの失敗'));
    await mount();
    click('EventManagementPage.restoreAction');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    click('EventManagementPage.restoreAction');
    await settle();
    alertContains('EventManagementPage.restoreSelectionFailed', { detail: 'OS dialogの失敗' });
    click('common.close');
    click('EventManagementPage.restoreAction');
    await settle();
    alertContains('EventManagementPage.restoreDialogMessage');
    click('common.cancel');
    failCommand('prepare_data_backup_restore', new Error('ZIP検証の失敗'));
    click('EventManagementPage.restoreAction');
    await settle();
    click('EventManagementPage.restoreConfirm');
    await settle();
    alertContains('EventManagementPage.restoreFailed', { detail: 'ZIP検証の失敗' });
    expect(boundary.closeEvent).not.toHaveBeenCalled();
    expect(calls('commit_prepared_data_backup_restore')).toHaveLength(0);
    expect(boundary.event).toBe('Alpha');
  });

  it('restoreは確定後に設定を反映し、再読み込み操作時だけreloadを1回要求する', async () => {
    const reload = vi.fn();
    const actualWindow = window;
    // jsdomが実装しないdocument navigationだけを観測し、画面・hook・repositoryは通常のfixtureへ接続する。
    vi.stubGlobal(
      'window',
      new Proxy(actualWindow, {
        get(target, key) {
          return key === 'location' ? { reload } : Reflect.get(target, key, target);
        },
      }),
    );
    try {
      await mount();
      await writeBrowserStorageItem(STORAGE_KEYS.THEME, 'skyblue');
      click('EventManagementPage.restoreAction');
      await settle();
      click('EventManagementPage.restoreConfirm');
      await settle();
      alertContains('EventManagementPage.restoreCompleteMessage');
      expect(reload).not.toHaveBeenCalled();
      expect(boundary.event).toBeNull();
      expect((await getDataBackupDeviceSettings()).stargazer_theme_id).toBe('dark');
      expect(calls('commit_prepared_data_backup_restore')).toEqual([
        ['commit_prepared_data_backup_restore', { restoreToken: 'fixture-token' }],
      ]);
      const commandCount = boundary.native.mock.calls.length;
      fireEvent.click(
        screen.getByRole('button', {
          name: expectedMessage('EventManagementPage.reloadAfterRestore'),
        }),
      );
      expect(reload).toHaveBeenCalledExactlyOnceWith();
      expect(boundary.native.mock.calls).toHaveLength(commandCount);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('restore成功後のcleanup警告とcommit失敗時のロールバック・再試行を区別する', async () => {
    await mount();
    await writeBrowserStorageItem(STORAGE_KEYS.THEME, 'skyblue');
    failCommand('commit_prepared_data_backup_restore', new Error('Data置換の失敗'));
    click('EventManagementPage.restoreAction');
    await settle();
    click('EventManagementPage.restoreConfirm');
    await settle();
    alertContains('EventManagementPage.restoreFailed', { detail: 'Data置換の失敗' });
    expect(calls('cancel_prepared_data_backup_restore')).toEqual([
      ['cancel_prepared_data_backup_restore', { restoreToken: 'fixture-token' }],
    ]);
    expect(boundary.event).toBe('Alpha');
    expect((await getDataBackupDeviceSettings()).stargazer_theme_id).toBe('skyblue');
    click('common.close');

    boundary.native.mockImplementation(async (name: string, args?: Record<string, unknown>) =>
      name === 'commit_prepared_data_backup_restore'
        ? { settings, cleanup_warning: '旧Dataの専用fileを削除できません' }
        : nativeCommand(name, args),
    );
    click('EventManagementPage.restoreAction');
    await settle();
    click('EventManagementPage.restoreConfirm');
    await settle();
    alertContains('EventManagementPage.restoreCompleteWithWarning', {
      detail: '旧Dataの専用fileを削除できません',
    });
    expect(button('EventManagementPage.reloadAfterRestore')).toBeTruthy();
  });

  it.each(['backup', 'restore'] as const)(
    '作業sessionが開いている間は%sを拒否する',
    async (kind) => {
      await mount();
      await act(async () => {
        await state.startNewImportSession([
          {
            name: '応募者',
            x_id: 'alice',
            casts: ['キャスト'],
            cast_ids: [1],
            preference_mode: 'ranked',
            raw_extra: [],
          },
        ]);
      });
      click(
        kind === 'backup'
          ? 'EventManagementPage.backupAction'
          : 'EventManagementPage.restoreAction',
      );
      await settle();
      alertContains('EventManagementPage.dataTransferSessionOpen');
      expect(boundary.openDialog).not.toHaveBeenCalled();
      expect(boundary.saveDialog).not.toHaveBeenCalled();
      expect(calls('create_data_backup_archive')).toHaveLength(0);
      expect(calls('prepare_data_backup_restore')).toHaveLength(0);
    },
  );
});

describe('名称変更・切替・削除のlifecycle接続', () => {
  it('現在eventの改名は接続を閉じてcommandを実行し、新名称で開き直す', async () => {
    const request = vi.fn(async (_kind: string, action: () => Promise<boolean>) => action());
    await mount({ onRequestEventBoundaryChange: request });
    fireEvent.change(input(1), { target: { value: ' Alpha2 ' } });
    fireEvent.blur(input(1));
    await settle();
    expect(request.mock.calls[0][0]).toBe('rename');
    expect(calls('rename_event')).toEqual([
      ['rename_event', { oldName: 'Alpha', newName: 'Alpha2' }],
    ]);
    expect(boundary.closeEvent).toHaveBeenCalledOnce();
    expect(boundary.openEvent).toHaveBeenLastCalledWith('Alpha2');
    expect(state.currentEventName).toBe('Alpha2');
    expect(input(1).value).toBe('Alpha2');
    expect(state.events).toEqual(['Alpha2', 'Beta']);
    const nativeOrder =
      boundary.native.mock.invocationCallOrder[
        boundary.native.mock.calls.findIndex(([name]) => name === 'rename_event')
      ];
    expect(boundary.closeEvent.mock.invocationCallOrder[0]).toBeLessThan(nativeOrder);
    expect(nativeOrder).toBeLessThan(boundary.openEvent.mock.invocationCallOrder[1]);
  });

  it.each([
    ['beta', 'duplicateEventName'],
    ['A/B', 'invalidEventName'],
    ['NUL', 'windowsReservedEventName'],
  ] as const)('改名%sの不正入力は元の値へ戻して保存しない', async (name, key) => {
    await mount();
    fireEvent.change(input(1), { target: { value: name } });
    fireEvent.blur(input(1));
    await settle();
    alertContains(`EventManagementPage.${key}`);
    click('common.close');
    expect(input(1).value).toBe('Alpha');
    expect(calls('rename_event')).toHaveLength(0);
  });

  it('改名失敗は元の接続を復元し、表示名と選択を保持する', async () => {
    await mount();
    failCommand('rename_event', new Error('名称更新の失敗'));
    fireEvent.change(input(1), { target: { value: 'Alpha2' } });
    fireEvent.blur(input(1));
    await settle();
    alertContains('EventManagementPage.renameFailed');
    click('common.close');
    expect(input(1).value).toBe('Alpha');
    expect(state.currentEventName).toBe('Alpha');
    expect(boundary.openEvent).toHaveBeenLastCalledWith('Alpha');
  });

  it('変更なしの名称はtrimだけを反映し、画面確定では保存しない', async () => {
    await mount();
    fireEvent.change(input(1), { target: { value: ' Alpha ' } });
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
    expect(input(1).value).toBe('Alpha');
    expect(calls('rename_event')).toHaveLength(0);
  });

  it('境界callbackが改名を取消した場合はnativeへ到達しない', async () => {
    const request = vi.fn(async () => false);
    await mount({ onRequestEventBoundaryChange: request });
    fireEvent.change(input(1), { target: { value: 'Alpha2' } });
    fireEvent.blur(input(1));
    await settle();
    expect(request).toHaveBeenCalledOnce();
    expect(calls('rename_event')).toHaveLength(0);
    expect(state.currentEventName).toBe('Alpha');
  });

  it('切替確認の取消しは接続を保持し、確定後だけ使用中eventを更新する', async () => {
    await mount();
    await select('Beta');
    expect(fireEvent.mouseDown(button('EventManagementPage.switchAction'))).toBe(false);
    click('EventManagementPage.switchAction');
    await settle();
    alertContains('EventManagementPage.switchDialogMessage', { eventName: 'Beta' });
    click('common.cancel');
    expect(boundary.openEvent).toHaveBeenCalledOnce();
    click('EventManagementPage.switchAction');
    await settle();
    click('EventManagementPage.switchConfirm');
    await settle();
    expect(state.currentEventName).toBe('Beta');
    expect(boundary.openEvent).toHaveBeenLastCalledWith('Beta');
    expect(input(1).value).toBe('Beta');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('切替接続の失敗は現在eventを維持して通知する', async () => {
    await mount();
    await select('Beta');
    boundary.openEvent.mockRejectedValueOnce(new Error('専用接続の失敗'));
    click('EventManagementPage.switchAction');
    await settle();
    click('EventManagementPage.switchConfirm');
    await settle();
    alertContains('EventManagementPage.switchFailed');
    expect(state.currentEventName).toBe('Alpha');
    expect(boundary.event).toBe('Alpha');
  });

  it('削除は確認した非使用eventだけへcommandを発行し、一覧から除く', async () => {
    await mount();
    await select('Beta');
    click('common.delete');
    await settle();
    alertContains('EventManagementPage.deleteDialogMessage', { eventName: 'Beta' });
    click('common.cancel');
    expect(calls('delete_event')).toHaveLength(0);
    click('common.delete');
    await settle();
    click('EventManagementPage.deleteConfirm');
    await settle();
    expect(calls('delete_event')).toEqual([['delete_event', { eventName: 'Beta' }]]);
    expect(state.events).toEqual(['Alpha']);
    expect(state.currentEventName).toBe('Alpha');
    expect(input(1).value).toBe('Alpha');
  });

  it('削除失敗では一覧を再取得し、元の対象を保持する', async () => {
    await mount();
    await select('Beta');
    failCommand('delete_event', new Error('event削除の失敗'));
    click('common.delete');
    await settle();
    click('EventManagementPage.deleteConfirm');
    await settle();
    alertContains('EventManagementPage.deleteFailed');
    expect(calls('list_events')).toHaveLength(2);
    expect(state.events).toEqual(['Alpha', 'Beta']);
    expect(state.currentEventName).toBe('Alpha');
  });

  it('画面確定の失敗は登録・選択・backupを開始させない', async () => {
    await mount();
    const unregister = registerPendingPageCommit(async () => false);
    try {
      fireEvent.change(input(), { target: { value: 'Gamma' } });
      click('EventManagementPage.createAriaLabel');
      fireEvent.click(eventButton('Beta'));
      click('EventManagementPage.backupAction');
      await settle();
      expect(calls('create_event')).toHaveLength(0);
      expect(boundary.saveDialog).not.toHaveBeenCalled();
      expect(input(1).value).toBe('Alpha');
    } finally {
      unregister();
    }
  });
});

describe('紹介memoの保存・失敗復元とcommit共有', () => {
  it.each(['更新した紹介', ''])('memo%sは空をnullとして指定項目だけを保存する', async (notes) => {
    await mount();
    click('EventManagementPage.notesLabel');
    const editor = screen.getByRole('textbox', {
      name: expectedMessage('EventManagementPage.notesLabel'),
    });
    fireEvent.change(editor, { target: { value: notes } });
    fireEvent.blur(editor);
    await settle();
    expect(calls('set_event_meta_atomic')).toEqual([
      [
        'set_event_meta_atomic',
        {
          eventName: 'Alpha',
          patch: {
            update_notes: true,
            notes: notes || null,
            update_photo_data_url: false,
            photo_data_url: null,
          },
        },
      ],
    ]);
    expect(button('EventManagementPage.notesLabel').textContent).toBe(
      notes || expectedMessage('EventManagementPage.editNotesPrompt'),
    );
  });

  it('memo失敗はDB値へ戻し、DB再読込も失敗したときは直前の値を保持して編集を止める', async () => {
    await mount();
    failCommand('set_event_meta_atomic', new Error('memo保存の失敗'));
    click('EventManagementPage.notesLabel');
    fireEvent.change(
      screen.getByRole('textbox', { name: expectedMessage('EventManagementPage.notesLabel') }),
      { target: { value: '未保存' } },
    );
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(false);
    });
    alertContains('EventManagementPage.notesRollback');
    click('common.close');
    expect(button('EventManagementPage.notesLabel').textContent).toBe('既存の紹介');
    boundary.read.mockRejectedValueOnce(new Error('復元のDB読取失敗'));
    click('EventManagementPage.notesLabel');
    fireEvent.change(
      screen.getByRole('textbox', { name: expectedMessage('EventManagementPage.notesLabel') }),
      { target: { value: '再度未保存' } },
    );
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(false);
    });
    alertContains('EventManagementPage.notesSaveFailed');
    click('common.close');
    expect(
      screen.queryByRole('button', { name: expectedMessage('EventManagementPage.notesLabel') }),
    ).toBeNull();
  });

  it('memoの保存待機を複数commitで共有し、旧接続へ完了した結果は確定しない', async () => {
    await mount();
    const pending = deferred();
    holdCommand('set_event_meta_atomic', pending);
    click('EventManagementPage.notesLabel');
    const editor = screen.getByRole('textbox', {
      name: expectedMessage('EventManagementPage.notesLabel'),
    });
    fireEvent.change(editor, { target: { value: '更新memo' } });
    fireEvent.blur(editor);
    let flush: Promise<boolean> | undefined;
    act(() => {
      flush = flushPendingPageCommits();
    });
    await settle();
    expect(calls('set_event_meta_atomic')).toHaveLength(1);
    boundary.generation++;
    await act(async () => {
      pending.resolve();
      expect(await flush).toBe(false);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.restoreAllMocks();
});

describe('イベント一覧・meta読取と新規登録', () => {
  it('改名を確定するために同じイベントを選択しても、旧名称へ選択を戻さない', async () => {
    await mount();
    fireEvent.change(input(1), { target: { value: 'Alpha2' } });
    fireEvent.click(eventButton('Alpha'));
    await settle();
    expect(calls('rename_event')).toEqual([
      ['rename_event', { oldName: 'Alpha', newName: 'Alpha2' }],
    ]);
    expect(input(1).value).toBe('Alpha2');
    expect(state.currentEventName).toBe('Alpha2');
    expect(eventButton('Alpha2').getAttribute('aria-pressed')).toBe('true');
    expect(calls('get_event_meta_read_only').some(([, args]) => args.eventName === 'Alpha')).toBe(
      false,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('DB書込み待機中に選択を変えた場合、古いmeta読取を開始しない', async () => {
    await mount();
    const pending = deferred();
    const write = enqueueEventWrite('Alpha', () => pending.promise);
    try {
      await settle();
      await select('Beta');
      await select('Alpha');
      expect(boundary.read).toHaveBeenCalledOnce();
      await select('Beta');
    } finally {
      await act(async () => {
        pending.resolve();
        await write;
      });
    }
    expect(boundary.read).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { name: 'Beta' })).toBeTruthy();
    expect(state.currentEventName).toBe('Alpha');
    expect(calls('set_event_meta_atomic')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('初回一覧の失敗が画面破棄後に届いても、保存処理や通知を開始しない', async () => {
    const pending = deferred<string[]>();
    holdCommand('list_events', pending);
    const view = await mount();
    expect(calls('list_events')).toHaveLength(1);
    view.unmount();
    await act(async () => {
      pending.reject(new Error('画面破棄後の一覧失敗'));
    });
    expect(calls('create_event')).toHaveLength(0);
    expect(calls('set_event_meta_atomic')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(boundary.event).toBe('Alpha');
  });

  it('作成ボタンの連続操作でもイベントを一度だけ作成する', async () => {
    await mount();
    const pending = deferred();
    boundary.native.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'create_event') await pending.promise;
      return nativeCommand(command, args);
    });
    fireEvent.change(input(), { target: { value: 'Gamma' } });
    try {
      click('EventManagementPage.createAriaLabel');
      click('EventManagementPage.createAriaLabel');
      await settle();
      expect(calls('create_event')).toEqual([['create_event', { eventName: 'Gamma' }]]);
      expect(button('EventManagementPage.createAriaLabel')).toHaveProperty('disabled', true);
    } finally {
      await act(async () => {
        pending.resolve();
      });
    }
    expect(boundary.names).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(input().value).toBe('');
    expect(state.currentEventName).toBe('Alpha');
    expect(calls('create_event')).toHaveLength(1);
  });

  it('削除確認の連続操作でも確認したイベントだけを一度削除する', async () => {
    await mount();
    await select('Beta');
    const pending = deferred();
    boundary.native.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'delete_event') await pending.promise;
      return nativeCommand(command, args);
    });
    try {
      click('common.delete');
      await settle();
      click('EventManagementPage.deleteConfirm');
      click('EventManagementPage.deleteConfirm');
      await settle();
      expect(calls('delete_event')).toEqual([['delete_event', { eventName: 'Beta' }]]);
    } finally {
      await act(async () => {
        pending.resolve();
      });
    }
    expect(boundary.names).toEqual(['Alpha']);
    expect(state.events).toEqual(['Alpha']);
    expect(state.currentEventName).toBe('Alpha');
    expect(calls('delete_event')).toHaveLength(1);
  });

  it('切替確認の連続操作でも接続切替は一度だけ実行する', async () => {
    await mount();
    await select('Beta');
    const pending = deferred();
    boundary.openEvent.mockImplementationOnce(async (name: string) => {
      await pending.promise;
      boundary.event = name;
      boundary.session = null;
      boundary.generation++;
    });
    try {
      click('EventManagementPage.switchAction');
      await settle();
      click('EventManagementPage.switchConfirm');
      click('EventManagementPage.switchConfirm');
      await settle();
      expect(boundary.openEvent.mock.calls).toEqual([['Alpha'], ['Beta']]);
    } finally {
      await act(async () => {
        pending.resolve();
      });
    }
    expect(state.currentEventName).toBe('Beta');
    expect(boundary.event).toBe('Beta');
    expect(boundary.openEvent).toHaveBeenCalledTimes(2);
  });

  it('改名中の画面確定を共有し、改名commandと接続再開を繰り返さない', async () => {
    await mount();
    const pending = deferred();
    boundary.native.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'rename_event') await pending.promise;
      return nativeCommand(command, args);
    });
    let first: Promise<boolean> | undefined;
    let second: Promise<boolean> | undefined;
    try {
      fireEvent.change(input(1), { target: { value: 'Alpha2' } });
      fireEvent.blur(input(1));
      await settle();
      act(() => {
        first = flushPendingPageCommits();
        second = flushPendingPageCommits();
      });
      await settle();
      expect(calls('rename_event')).toEqual([
        ['rename_event', { oldName: 'Alpha', newName: 'Alpha2' }],
      ]);
    } finally {
      await act(async () => {
        pending.resolve();
      });
    }
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(state.currentEventName).toBe('Alpha2');
    expect(boundary.event).toBe('Alpha2');
    expect(boundary.openEvent.mock.calls).toEqual([['Alpha'], ['Alpha2']]);
    expect(calls('rename_event')).toHaveLength(1);
  });

  it('DBのNULLメモは空の紹介として表示し、編集しない限り保存しない', async () => {
    boundary.meta.notes = null;
    await mount();
    expect(button('EventManagementPage.notesLabel').textContent).toBe(
      expectedMessage('EventManagementPage.editNotesPrompt'),
    );
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
    expect(calls('set_event_meta_atomic')).toHaveLength(0);
  });

  it.each(['success', 'failure'] as const)(
    '別イベントの遅延meta読取が%sでも、選択を戻した後の現在イベントを上書きしない',
    async (outcome) => {
      await mount();
      const pending = deferred<{ notes: string; photo_data_url: string | null }>();
      holdCommand('get_event_meta_read_only', pending);
      await select('Beta');
      expect(calls('get_event_meta_read_only')).toHaveLength(1);
      await select('Alpha');
      expect(button('EventManagementPage.notesLabel').textContent).toBe('既存の紹介');

      await act(async () => {
        if (outcome === 'success')
          pending.resolve({
            notes: 'Betaの遅延した紹介',
            photo_data_url: 'data:image/png;base64,YmV0YQ==',
          });
        else pending.reject(new Error('Betaの遅延読取失敗'));
      });
      expect(input(1).value).toBe('Alpha');
      expect(button('EventManagementPage.notesLabel').textContent).toBe('既存の紹介');
      expect(document.querySelector('img')).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.currentEventName).toBe('Alpha');
      expect(calls('set_event_meta_atomic')).toHaveLength(0);
    },
  );

  it('作成後の接続失敗は作成済みイベントを保持し、切替の再試行で開ける', async () => {
    boundary.initialEvent = null;
    await mount();
    boundary.openEvent.mockRejectedValueOnce(new Error('新規イベントの接続失敗'));
    fireEvent.change(input(), { target: { value: 'Gamma' } });
    click('EventManagementPage.createAriaLabel');
    await settle();
    alertContains('EventManagementPage.createdButOpenFailed');
    expect(boundary.names).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(state.currentEventName).toBeNull();
    expect(boundary.event).toBeNull();
    click('common.close');
    expect(input().value).toBe('');
    expect(eventButton('Gamma').getAttribute('aria-pressed')).toBe('true');

    click('EventManagementPage.switchAction');
    await settle();
    click('EventManagementPage.switchConfirm');
    await settle();
    expect(state.currentEventName).toBe('Gamma');
    expect(boundary.event).toBe('Gamma');
    expect(calls('create_event')).toHaveLength(1);
    expect(boundary.openEvent).toHaveBeenCalledTimes(2);
  });

  it('使用中イベントがない場合、最後のイベントを削除すると選択も空に戻る', async () => {
    boundary.initialEvent = null;
    boundary.names = ['Beta'];
    await mount();
    click('common.delete');
    await settle();
    click('EventManagementPage.deleteConfirm');
    await settle();

    expect(calls('delete_event')).toEqual([['delete_event', { eventName: 'Beta' }]]);
    expect(boundary.names).toEqual([]);
    expect(state.events).toEqual([]);
    expect(state.currentEventName).toBeNull();
    expect(screen.getByText(expectedMessage('EventManagementPage.noEvents'))).toBeTruthy();
    expect(screen.getByText(expectedMessage('EventManagementPage.selectEvent'))).toBeTruthy();
    expect(calls('get_event_meta_read_only')).toHaveLength(1);
  });

  it('現行eventのmetaを接続DBから読み、その他は読み取り専用commandで表示する', async () => {
    await mount();
    expect(input(1).value).toBe('Alpha');
    expect(
      screen.getByRole('button', { name: expectedMessage('EventManagementPage.notesLabel') })
        .textContent,
    ).toBe('既存の紹介');
    expect(boundary.read).toHaveBeenCalledOnce();
    expect(button('EventManagementPage.currentStatus')).toHaveProperty('disabled', true);
    expect(fireEvent.mouseDown(eventButton('Beta'))).toBe(false);
    await select('Beta');
    expect(calls('get_event_meta_read_only')).toEqual([
      ['get_event_meta_read_only', { eventName: 'Beta' }],
    ]);
    expect(screen.getByRole('heading', { name: 'Beta' })).toBeTruthy();
    expect(document.querySelector('input[type="file"]')).toHaveProperty('disabled', true);
    expect(
      screen.queryByRole('button', { name: expectedMessage('EventManagementPage.notesLabel') }),
    ).toBeNull();
  });

  it('空の一覧は選択と作成以外の編集を表示しない', async () => {
    boundary.names = [];
    boundary.initialEvent = null;
    await mount();
    expect(screen.getByText(expectedMessage('EventManagementPage.noEvents'))).toBeTruthy();
    expect(screen.getByText(expectedMessage('EventManagementPage.selectEvent'))).toBeTruthy();
    expect(button('EventManagementPage.createAriaLabel')).toHaveProperty('disabled', true);
  });

  it('初回一覧の失敗を通知し、一覧取得中は登録を無効化する', async () => {
    const pending = deferred<string[]>();
    holdCommand('list_events', pending);
    const view = render(<Harness />);
    await settle();
    expect(screen.getByText(expectedMessage('EventManagementPage.loading'))).toBeTruthy();
    expect(input()).toHaveProperty('disabled', true);
    await act(async () => {
      pending.reject(new Error('一覧の読取失敗'));
    });
    alertContains('EventManagementPage.loadFailed');
    view.unmount();
  });

  it('meta読取失敗は編集を無効化し、使用中eventの表示を保持する', async () => {
    boundary.read.mockRejectedValueOnce(new Error('metaの読取失敗'));
    await mount();
    alertContains('EventManagementPage.metaLoadFailed');
    click('common.close');
    expect(input(1).value).toBe('Alpha');
    expect(
      screen.getAllByText(expectedMessage('EventManagementPage.metaUnavailable')),
    ).toHaveLength(2);
    expect(
      screen.queryByRole('button', {
        name: expectedMessage('EventManagementPage.changePhotoAriaLabel'),
      }),
    ).toBeNull();
  });

  it.each([
    ['alpha', 'duplicateEventName'],
    ['CON', 'windowsReservedEventName'],
    ['日本語', 'invalidEventName'],
    ['a'.repeat(65), 'eventNameTooLong'],
  ] as const)('登録名%sの形式と重複をDB呼出し前に検査する', async (name, key) => {
    await mount();
    fireEvent.change(input(), { target: { value: name } });
    click('EventManagementPage.createAriaLabel');
    await settle();
    alertContains(`EventManagementPage.${key}`, { maxLength: 64 });
    expect(calls('create_event')).toHaveLength(0);
  });

  it('trimしたeventを登録して一覧・選択を更新し、使用中eventは維持する', async () => {
    await mount();
    fireEvent.change(input(), { target: { value: ' Gamma ' } });
    click('EventManagementPage.createAriaLabel');
    await settle();
    expect(calls('create_event')).toEqual([['create_event', { eventName: 'Gamma' }]]);
    expect(state.events).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(eventButton('Gamma').getAttribute('aria-pressed')).toBe('true');
    expect(input().value).toBe('');
    expect(state.currentEventName).toBe('Alpha');
  });

  it('使用中eventがないときは登録後に境界callbackを経て新規eventを開く', async () => {
    boundary.initialEvent = null;
    const request = vi.fn(async (_kind: string, action: () => Promise<boolean>) => action());
    await mount({ onRequestEventBoundaryChange: request });
    fireEvent.change(input(), { target: { value: 'Gamma' } });
    click('EventManagementPage.createAriaLabel');
    await settle();
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toBe('switch');
    expect(boundary.openEvent).toHaveBeenCalledExactlyOnceWith('Gamma');
    expect(state.currentEventName).toBe('Gamma');
  });

  it('登録失敗は入力を維持し、作成成功後の再取得失敗とは通知を区別する', async () => {
    await mount();
    failCommand('create_event', new Error('作成失敗'));
    fireEvent.change(input(), { target: { value: 'Gamma' } });
    click('EventManagementPage.createAriaLabel');
    await settle();
    alertContains('EventManagementPage.createFailed');
    click('common.close');
    expect(input().value).toBe('Gamma');
    failCommand('list_events', new Error('再取得失敗'));
    click('EventManagementPage.createAriaLabel');
    await settle();
    alertContains('EventManagementPage.createdButRefreshFailed');
    expect(calls('create_event')).toHaveLength(2);
    expect(state.currentEventName).toBe('Alpha');
  });
});

describe('画面破棄後のData転送とbusy解除', () => {
  it('memo保存の失敗が画面破棄後に届いた場合、古い画面用のrollback読取を実行しない', async () => {
    const busy = vi.fn();
    const view = await mount({ onBusyChange: busy });
    const pending = deferred();
    holdCommand('set_event_meta_atomic', pending);
    click('EventManagementPage.notesLabel');
    const editor = screen.getByRole('textbox', {
      name: expectedMessage('EventManagementPage.notesLabel'),
    });
    fireEvent.change(editor, { target: { value: '未保存の紹介' } });
    fireEvent.blur(editor);
    await settle();
    let flush: Promise<boolean> | undefined;
    act(() => {
      flush = flushPendingPageCommits();
    });
    view.unmount();
    await act(async () => {
      pending.reject(new Error('画面破棄後のmemo保存失敗'));
      expect(await flush).toBe(false);
    });
    expect(calls('set_event_meta_atomic')).toHaveLength(1);
    expect(boundary.read).toHaveBeenCalledOnce();
    expect(busy).toHaveBeenLastCalledWith(false);
    expect(boundary.meta.notes).toBe('既存の紹介');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['success', 'failure'] as const)(
    'Data置換の%sが画面破棄後に完了しても、設定適用と失敗時のtoken取消しを区別する',
    async (outcome) => {
      const busy = vi.fn();
      const view = await mount({ onBusyChange: busy });
      await writeBrowserStorageItem(STORAGE_KEYS.THEME, 'skyblue');
      const pending = deferred<DataRestoreResult>();
      holdCommand('commit_prepared_data_backup_restore', pending);
      click('EventManagementPage.restoreAction');
      await settle();
      click('EventManagementPage.restoreConfirm');
      await settle();
      expect(calls('commit_prepared_data_backup_restore')).toEqual([
        ['commit_prepared_data_backup_restore', { restoreToken: 'fixture-token' }],
      ]);
      expect(boundary.event).toBeNull();
      view.unmount();
      expect(busy).toHaveBeenLastCalledWith(true);
      await act(async () => {
        if (outcome === 'success') pending.resolve({ settings, cleanup_warning: null });
        else pending.reject(new Error('画面破棄後のData置換失敗'));
      });
      expect(busy).toHaveBeenLastCalledWith(false);
      expect(calls('commit_prepared_data_backup_restore')).toHaveLength(1);
      if (outcome === 'success') {
        expect((await getDataBackupDeviceSettings()).stargazer_theme_id).toBe('dark');
        expect(boundary.event).toBeNull();
        expect(calls('cancel_prepared_data_backup_restore')).toHaveLength(0);
      } else {
        expect((await getDataBackupDeviceSettings()).stargazer_theme_id).toBe('skyblue');
        // Data置換に失敗した場合は、Nativeと表示用の確定値が旧設定を保持する。
        expect(nativeSettings.stargazer_theme_id).toBe('skyblue');
        expect(boundary.event).toBe('Alpha');
        expect(calls('cancel_prepared_data_backup_restore')).toEqual([
          ['cancel_prepared_data_backup_restore', { restoreToken: 'fixture-token' }],
        ]);
      }
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(['success', 'failure'] as const)(
    'backupの%sが画面破棄後に完了しても接続を復元し、完了前にbusyを解除しない',
    async (outcome) => {
      const busy = vi.fn();
      const view = await mount({ onBusyChange: busy });
      const pending = deferred();
      holdCommand('create_data_backup_archive', pending);
      click('EventManagementPage.backupAction');
      await settle();
      expect(calls('create_data_backup_archive')).toHaveLength(1);
      expect(boundary.event).toBeNull();
      view.unmount();
      expect(busy.mock.calls).toEqual([[true]]);
      await act(async () => {
        if (outcome === 'success') pending.resolve();
        else pending.reject(new Error('画面破棄後のbackup失敗'));
      });
      expect(busy.mock.calls).toEqual([[true], [false]]);
      expect(boundary.event).toBe('Alpha');
      expect(boundary.openEvent).toHaveBeenLastCalledWith('Alpha');
      expect(calls('create_data_backup_archive')).toHaveLength(1);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(['success', 'failure'] as const)(
    '復元元選択の%sが画面破棄後に完了してもData置換を始めずbusyを解除する',
    async (outcome) => {
      const busy = vi.fn();
      const view = await mount({ onBusyChange: busy });
      const pending = deferred<string>();
      boundary.openDialog.mockReturnValueOnce(pending.promise);
      click('EventManagementPage.restoreAction');
      await settle();
      expect(boundary.openDialog).toHaveBeenCalledOnce();
      view.unmount();
      expect(busy.mock.calls).toEqual([[true]]);
      await act(async () => {
        if (outcome === 'success') pending.resolve('C:/fixture/source.zip');
        else pending.reject(new Error('画面破棄後の復元元選択失敗'));
      });
      expect(busy.mock.calls).toEqual([[true], [false]]);
      expect(calls('prepare_data_backup_restore')).toHaveLength(0);
      expect(calls('commit_prepared_data_backup_restore')).toHaveLength(0);
      expect(boundary.event).toBe('Alpha');
      expect(boundary.closeEvent).not.toHaveBeenCalled();
    },
  );
});

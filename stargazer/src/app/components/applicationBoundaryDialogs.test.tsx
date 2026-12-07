// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  type ComponentProps,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppDataHydrationState } from '@/app/hooks/useAppDataHydration';
import type { PageType } from '@/app/routes/appNavigation';
import type { DataManagementPage } from '@/app/routes/DataManagementPage';
import type { EventManagementPage } from '@/features/event-management/components/EventManagementPage';
import type {
  ImportCommitState,
  UseImportCommitOptions,
} from '@/features/import/hooks/useImportCommit';
import { registerPendingPageCommit } from '@/lib/pageCommitRegistry';
import type { AppContextType } from '@/stores/AppContext';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import { AppContainer } from './AppContainer';

type State = Pick<
  AppContextType,
  'activePage' | 'currentEventName' | 'currentSessionTimestamp' | 'initializationError'
>;
type DataProps = ComponentProps<typeof DataManagementPage>;
type EventProps = ComponentProps<typeof EventManagementPage>;
type CloseHandler = (event: { preventDefault: () => void }) => Promise<void>;
const boundary = vi.hoisted(() => ({
  discard: vi.fn(),
  closeEvent: vi.fn(),
  discardAndClose: vi.fn(),
  destroy: vi.fn(),
  attach: vi.fn(),
  unlisten: vi.fn(),
  data: vi.fn(),
  events: vi.fn(),
  navigate: vi.fn(),
  imports: vi.fn(),
  retry: vi.fn(),
  reload: vi.fn(),
  close: null as CloseHandler | null,
}));
const FixtureContext = createContext<
  | (State &
      Pick<
        AppContextType,
        | 'setActivePage'
        | 'discardCurrentSession'
        | 'closeCurrentEventForExit'
        | 'discardInProgressWorkAndClose'
      >)
  | null
>(null);
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const value = useContext(FixtureContext);
    if (!value) throw new Error('全体画面fixtureのContextがありません');
    return value;
  },
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: boundary.attach, destroy: boundary.destroy }),
}));
let hydration: AppDataHydrationState;
let imports: ImportCommitState;
let importOptions: UseImportCommitOptions;
vi.mock('@/app/hooks/useAppDataHydration', () => ({ useAppDataHydration: () => hydration }));
vi.mock('@/features/import/hooks/useImportCommit', () => ({
  useImportCommit: (options: UseImportCommitOptions) => {
    importOptions = options;
    return imports;
  },
}));

// 保存・接続hookと子画面は専用suiteで確認する。このsuiteは全体画面の確認順序・待機・終了操作を検証する。
function DataChild(props: DataProps) {
  boundary.data(props);
  useEffect(
    () => () => {
      props.onBusyChange?.(false);
      props.onUnsavedChange?.(false);
    },
    [props.onBusyChange, props.onUnsavedChange],
  );
  return (
    <section data-testid="data-child">
      {props.page}
      <button type="button" onClick={() => props.onNavigate?.('dataManagement')}>作業の開始画面へ</button>
      <button type="button" onClick={() => props.onUnsavedChange?.(true)}>未保存にする</button>
      <button type="button" onClick={() => props.onUnsavedChange?.(false)}>未保存解除</button>
      <button type="button" onClick={() => props.onBusyChange?.(true)}>応募管理の処理開始</button>
      <button type="button" onClick={() => props.onBusyChange?.(false)}>応募管理の処理終了</button>
    </section>
  );
}
function BusyChild({
  name,
  onBusyChange,
}: {
  name: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  return (
    <section data-testid={name}>
      <button type="button" onClick={() => onBusyChange?.(true)}>{name}の処理開始</button>
      <button type="button" onClick={() => onBusyChange?.(false)}>{name}の処理終了</button>
    </section>
  );
}
vi.mock('@/app/routes/DataManagementPage', () => ({ DataManagementPage: DataChild }));
vi.mock('@/app/routes/InternalManagementPage', () => ({
  InternalManagementPage: (props: { onBusyChange?: (busy: boolean) => void }) => (
    <BusyChild name="内部管理" {...props} />
  ),
}));
vi.mock('@/features/event-management/components/EventManagementPage', () => ({
  EventManagementPage: (props: EventProps) => {
    boundary.events(props);
    return <BusyChild name="イベント管理" {...props} />;
  },
}));
vi.mock('@/features/guide/components/GuidePage', () => ({ GuidePage: () => <p>ガイドfixture</p> }));
let input: State;
let update: (patch?: Partial<State>) => void;
let restoreDom = () => {};
function Harness() {
  const [value, setValue] = useState(input);
  update = (patch = {}) => setValue((previous) => ({ ...previous, ...patch }));
  const navigate = useCallback((page: PageType) => {
    boundary.navigate(page);
    setValue((previous) => ({ ...previous, activePage: page }));
  }, []);
  return (
    <FixtureContext.Provider
      value={{
        ...value,
        setActivePage: navigate,
        discardCurrentSession: boundary.discard,
        closeCurrentEventForExit: boundary.closeEvent,
        discardInProgressWorkAndClose: boundary.discardAndClose,
      }}
    >
      <AppContainer />
    </FixtureContext.Provider>
  );
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function dataClick(label: string) {
  fireEvent.click(within(screen.getByTestId('data-child')).getByRole('button', { name: label }));
}
function dataProps() {
  const last = boundary.data.mock.calls.at(-1);
  if (!last) throw new Error('expected data props');
  return last[0] as DataProps;
}
function eventProps() {
  const last = boundary.events.mock.calls.at(-1);
  if (!last) throw new Error('expected event props');
  return last[0] as EventProps;
}
function requestEventBoundaryChange(
  kind: 'switch' | 'rename',
  action: () => Promise<boolean>,
): Promise<boolean> {
  const handler = eventProps().onRequestEventBoundaryChange;
  if (!handler) throw new Error('expected onRequestEventBoundaryChange');
  return handler(kind, action);
}
function invokeClose(event: { preventDefault: () => void }): Promise<void> {
  if (!boundary.close) throw new Error('expected close listener');
  return boundary.close(event);
}
function deferred<T>() {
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
async function change(patch?: Partial<State>) {
  await act(async () => update(patch));
}
async function mount() {
  const view = render(<Harness />);
  await settle();
  boundary.navigate.mockClear();
  return view;
}
async function requestClose() {
  const event = { preventDefault: vi.fn() };
  await act(async () => {
    await invokeClose(event);
  });
  expect(event.preventDefault).toHaveBeenCalledOnce();
}
beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  restoreDom = installDomInteractionBoundary();
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      media,
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  boundary.close = null;
  boundary.attach.mockImplementation(async (handler: CloseHandler) => {
    boundary.close = handler;
    return boundary.unlisten;
  });
  for (const fn of [
    boundary.discard,
    boundary.closeEvent,
    boundary.discardAndClose,
    boundary.destroy,
  ])
    fn.mockResolvedValue(undefined);
  input = {
    activePage: 'import',
    currentEventName: 'Event A',
    currentSessionTimestamp: 'Session A',
    initializationError: null,
  };
  hydration = {
    isSharedDataLoading: false,
    isSessionDataLoading: false,
    dataLoadError: null,
    retryDataLoad: boundary.retry,
    requestSessionReload: boundary.reload,
  };
  imports = {
    isMutationLoading: false,
    pendingImport: null,
    importUsers: boundary.imports,
    importNewUsers: boundary.imports,
    confirmImportOverwrite: vi.fn(),
    cancelImportOverwrite: vi.fn(),
  };
});
afterEach(async () => {
  cleanup();
  await settle();
  vi.restoreAllMocks();
  restoreDom();
});

describe('全体画面の終了・作業破棄・イベント変更の調停', () => {
  it('取込callbackと再読込callbackを既存のhook契約へ接続する', async () => {
    await mount();
    expect(dataProps()).toMatchObject({
      page: 'import',
      onImportUsers: imports.importUsers,
      onImportNewUsers: imports.importNewUsers,
    });
    expect(importOptions.requestSessionReload).toBe(boundary.reload);
  });
  it.each(['cancel', 'discard'] as const)(
    '作業開始画面への戻りはsession破棄の%s判断を待つ',
    async (action) => {
      await mount();
      dataClick('作業の開始画面へ');
      await settle();
      expect(screen.getByRole('dialog').textContent).toContain(
        expectedMessage('AppContainer.sessionCleanupMessage'),
      );
      expect(boundary.navigate).not.toHaveBeenCalled();
      if (action === 'cancel') click('common.cancel');
      else click('AppContainer.sessionCleanupConfirm');
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      if (action === 'discard') {
        expect(boundary.discard).toHaveBeenCalledOnce();
        expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('dataManagement');
      } else {
        expect(boundary.discard).not.toHaveBeenCalled();
        expect(dataProps().page).toBe('import');
      }
    },
  );
  it('sessionなしでも未保存があれば戻りの確認を出し、破棄時のnative削除は行わない', async () => {
    input.currentSessionTimestamp = null;
    await mount();
    await change({ activePage: 'import' });
    boundary.navigate.mockClear();
    dataClick('未保存にする');
    dataClick('作業の開始画面へ');
    await settle();
    click('AppContainer.sessionCleanupConfirm');
    await settle();
    expect(boundary.discard).not.toHaveBeenCalled();
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('dataManagement');
  });
  it('sessionと未保存がなければ開始画面への戻りに確認を出さない', async () => {
    input.currentSessionTimestamp = null;
    await mount();
    await change({ activePage: 'import' });
    boundary.navigate.mockClear();
    dataClick('作業の開始画面へ');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('dataManagement');
    expect(boundary.discard).not.toHaveBeenCalled();
  });
  it('session破棄失敗は通知へ切り替え、現在の工程を維持して再操作できる', async () => {
    await mount();
    boundary.discard.mockRejectedValueOnce(new Error('session破棄失敗'));
    dataClick('作業の開始画面へ');
    await settle();
    click('AppContainer.sessionCleanupConfirm');
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.sessionCleanupFailed'),
    );
    expect(boundary.navigate).not.toHaveBeenCalled();
    click('common.close');
    dataClick('作業の開始画面へ');
    await settle();
    click('AppContainer.sessionCleanupConfirm');
    await settle();
    expect(boundary.discard).toHaveBeenCalledTimes(2);
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('dataManagement');
  });
  it('session破棄中は取消し・Escape・重複確定を受け付けず完了を待つ', async () => {
    await mount();
    const pending = deferred<void>();
    boundary.discard.mockReturnValueOnce(pending.promise);
    try {
      dataClick('作業の開始画面へ');
      await settle();
      click('AppContainer.sessionCleanupConfirm');
      await settle();
      expect(button('AppContainer.sessionCleanupRunning')).toHaveProperty('disabled', true);
      click('AppContainer.sessionCleanupRunning');
      click('common.cancel');
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await settle();
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(boundary.discard).toHaveBeenCalledOnce();
      expect(boundary.navigate).not.toHaveBeenCalled();
      await act(async () => pending.resolve());
      expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('dataManagement');
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      pending.resolve();
      await settle();
    }
  });
  it('開始画面への遷移前の入力確定が失敗すると確認を出さない', async () => {
    await mount();
    const unregister = registerPendingPageCommit(async () => false);
    try {
      dataClick('作業の開始画面へ');
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(boundary.discard).not.toHaveBeenCalled();
      expect(boundary.navigate).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
  it('session破棄の確定時に入力確定が失敗した場合は破棄を行わず確認を残す', async () => {
    await mount();
    dataClick('作業の開始画面へ');
    await settle();
    const unregister = registerPendingPageCommit(async () => false);
    try {
      click('AppContainer.sessionCleanupConfirm');
      await settle();
      expect(button('AppContainer.sessionCleanupConfirm')).toHaveProperty('disabled', false);
      expect(boundary.discard).not.toHaveBeenCalled();
      expect(boundary.navigate).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
    click('AppContainer.sessionCleanupConfirm');
    await settle();
    expect(boundary.discard).toHaveBeenCalledOnce();
  });
  it.each(['cancel', 'confirm'] as const)(
    'sessionのある終了要求は%s判断に従い、破棄後にwindowを閉じる',
    async (action) => {
      await mount();
      await requestClose();
      expect(screen.getByRole('dialog').textContent).toContain(
        expectedMessage('AppContainer.exitWarningMessage'),
      );
      expect(boundary.destroy).not.toHaveBeenCalled();
      if (action === 'cancel') click('AppContainer.exitWarningCancel');
      else click('AppContainer.exitWarningConfirm');
      await settle();
      if (action === 'confirm') {
        expect(boundary.discardAndClose).toHaveBeenCalledOnce();
        expect(boundary.destroy).toHaveBeenCalledOnce();
        expect(boundary.discardAndClose.mock.invocationCallOrder[0]).toBeLessThan(
          boundary.destroy.mock.invocationCallOrder[0],
        );
      } else {
        expect(boundary.discardAndClose).not.toHaveBeenCalled();
        expect(boundary.destroy).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();
      }
    },
  );
  it('sessionなしの未保存作業も終了時に破棄確認を必要とする', async () => {
    input.currentSessionTimestamp = null;
    await mount();
    dataClick('未保存にする');
    await requestClose();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.exitWarningMessage'),
    );
    expect(boundary.closeEvent).not.toHaveBeenCalled();
    expect(boundary.destroy).not.toHaveBeenCalled();
  });
  it('終了の入力確定が失敗すると破棄・終了確認・window破棄を行わない', async () => {
    await mount();
    const unregister = registerPendingPageCommit(async () => false);
    try {
      await requestClose();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(boundary.discardAndClose).not.toHaveBeenCalled();
      expect(boundary.destroy).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
  it('終了確定時の入力確定が失敗した場合は確認を閉じ、終了を再試行できる', async () => {
    await mount();
    await requestClose();
    const unregister = registerPendingPageCommit(async () => false);
    try {
      click('AppContainer.exitWarningConfirm');
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(boundary.discardAndClose).not.toHaveBeenCalled();
      expect(boundary.destroy).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
    await requestClose();
    expect(button('AppContainer.exitWarningConfirm')).toHaveProperty('disabled', false);
  });
  it.each(['cleanup', 'destroy'] as const)(
    '終了時の%s失敗は通知を出し、終了の再試行を許可する',
    async (stage) => {
      await mount();
      const failed = stage === 'cleanup' ? boundary.discardAndClose : boundary.destroy;
      failed.mockRejectedValueOnce(new Error('終了不能'));
      await requestClose();
      click('AppContainer.exitWarningConfirm');
      await settle();
      expect(screen.getByRole('dialog').textContent).toContain(
        expectedMessage('AppContainer.exitCleanupFailed'),
      );
      if (stage === 'cleanup') expect(boundary.destroy).not.toHaveBeenCalled();
      click('common.close');
      await requestClose();
      click('AppContainer.exitWarningConfirm');
      await settle();
      expect(failed).toHaveBeenCalledTimes(2);
      expect(boundary.destroy).toHaveBeenCalledTimes(stage === 'cleanup' ? 1 : 2);
    },
  );
  it('終了の破棄処理中は取消し・Escape・重複確定を拒否し、windowを先に閉じない', async () => {
    await mount();
    const pending = deferred<void>();
    boundary.discardAndClose.mockReturnValueOnce(pending.promise);
    try {
      await requestClose();
      click('AppContainer.exitWarningConfirm');
      await settle();
      expect(button('AppContainer.exitClosing')).toHaveProperty('disabled', true);
      click('AppContainer.exitClosing');
      click('AppContainer.exitWarningCancel');
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await settle();
      expect(boundary.discardAndClose).toHaveBeenCalledOnce();
      expect(boundary.destroy).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toBeTruthy();
      await act(async () => pending.resolve());
      expect(boundary.destroy).toHaveBeenCalledOnce();
    } finally {
      pending.resolve();
      await settle();
    }
  });
  it.each(['応募管理', 'イベント管理'] as const)(
    '%sの処理中はnative終了要求を保留し、完了後に受け付ける',
    async (owner) => {
      input.activePage = owner === 'イベント管理' ? 'eventManagement' : 'import';
      await mount();
      fireEvent.click(screen.getByRole('button', { name: `${owner}の処理開始` }));
      await requestClose();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(boundary.destroy).not.toHaveBeenCalled();
      expect(screen.getByRole('status').textContent).toContain(
        expectedMessage('AppContainer.dataLoading'),
      );
      fireEvent.click(screen.getByRole('button', { name: `${owner}の処理終了` }));
      await requestClose();
      expect(screen.getByRole('dialog').textContent).toContain(
        expectedMessage('AppContainer.exitWarningMessage'),
      );
    },
  );
  it('終了前の入力確定待機中の重複要求では同じ処理を増やさない', async () => {
    await mount();
    const pending = deferred<boolean>();
    const commit = vi.fn(() => pending.promise);
    const unregister = registerPendingPageCommit(commit);
    let closing: Promise<void> | undefined;
    try {
      act(() => {
        closing = invokeClose({ preventDefault: vi.fn() });
      });
      await settle();
      await requestClose();
      expect(commit).toHaveBeenCalledOnce();
      expect(screen.queryByRole('dialog')).toBeNull();
      await act(async () => {
        pending.resolve(true);
        await closing;
      });
      expect(screen.getByRole('dialog')).toBeTruthy();
    } finally {
      pending.resolve(false);
      await closing;
      unregister();
    }
  });
  it('イベント変更は未保存・session有無に応じて確認を制御し、取消し・失敗・重複要求を調停する', async () => {
    input.activePage = 'eventManagement';
    input.currentSessionTimestamp = null;
    const directView = await mount();
    const directAction = vi.fn(async () => true);
    let directRes: Promise<boolean> | undefined;
    act(() => {
      directRes = requestEventBoundaryChange('switch', directAction);
    });
    await expect(directRes).resolves.toBe(true);
    expect(directAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    directView.unmount();

    input.activePage = 'eventManagement';
    input.currentSessionTimestamp = 'Session A';
    await mount();
    const canceled = vi.fn(async () => true);
    let cancelRes: Promise<boolean> | undefined;
    act(() => {
      cancelRes = requestEventBoundaryChange('switch', canceled);
    });
    await settle();
    await expect(
      requestEventBoundaryChange(
        'switch',
        vi.fn(async () => true),
      ),
    ).resolves.toBe(false);
    click('common.cancel');
    await settle();
    await expect(cancelRes).resolves.toBe(false);
    expect(canceled).not.toHaveBeenCalled();

    const failing = vi.fn(async () => {
      throw new Error('イベント変更不能');
    });
    let failRes: Promise<boolean> | undefined;
    act(() => {
      failRes = requestEventBoundaryChange('switch', failing);
    });
    await settle();
    click('AppContainer.eventChangeUnsavedConfirm');
    await settle();
    await expect(failRes).resolves.toBe(false);
    expect(failing).toHaveBeenCalledOnce();
  });
  it('未保存作業があるイベント改名は確認後に実行する', async () => {
    await mount();
    dataClick('未保存にする');
    click('AppContainer.eventManagement');
    await settle();
    const action = vi.fn(async () => true);
    let response: Promise<boolean> | undefined;
    act(() => {
      response = requestEventBoundaryChange('rename', action);
    });
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.eventChangeUnsavedMessage'),
    );
    expect(action).not.toHaveBeenCalled();
    click('AppContainer.eventChangeUnsavedConfirm');
    await settle();
    await expect(response).resolves.toBe(true);
    expect(action).toHaveBeenCalledOnce();
  });
  it('終了確認をイベント変更確認より優先し、終了取消し後に保留actionの判断へ戻る', async () => {
    input.activePage = 'eventManagement';
    await mount();
    const action = vi.fn(async () => true);
    let response: Promise<boolean> | undefined;
    act(() => {
      response = requestEventBoundaryChange('switch', action);
    });
    await settle();
    await requestClose();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.exitWarningMessage'),
    );
    expect(action).not.toHaveBeenCalled();
    click('AppContainer.exitWarningCancel');
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.eventChangeUnsavedMessage'),
    );
    click('AppContainer.eventChangeUnsavedConfirm');
    await settle();
    await expect(response).resolves.toBe(true);
    expect(action).toHaveBeenCalledOnce();
    expect(boundary.destroy).not.toHaveBeenCalled();
  });
  it.each(['shared', 'session'] as const)(
    '%s読込の失敗は画面操作を無効にし、再読込callbackへ接続する',
    async (scope) => {
      hydration.dataLoadError = scope;
      await mount();
      expect(screen.getByRole('dialog').textContent).toContain(
        expectedMessage(
          scope === 'session'
            ? 'AppContainer.sessionLoadFailed'
            : 'AppContainer.sharedDataLoadFailed',
        ),
      );
      expect(document.getElementById('app-sidebar')?.hasAttribute('inert')).toBe(true);
      click('AppContainer.retryDataLoad');
      expect(boundary.retry).toHaveBeenCalledOnce();
      hydration.dataLoadError = null;
      await change();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.getElementById('app-sidebar')?.hasAttribute('inert')).toBe(false);
    },
  );
  it.each(['confirm', 'cancel'] as const)('取込上書き確認の%sをhookへ渡す', async (action) => {
    imports.pendingImport = { users: [], nextPage: 'lottery' };
    await mount();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.importOverwriteMessage'),
    );
    click(action === 'confirm' ? 'AppContainer.importOverwriteConfirm' : 'common.cancel');
    expect(
      action === 'confirm' ? imports.confirmImportOverwrite : imports.cancelImportOverwrite,
    ).toHaveBeenCalledOnce();
    expect(
      action === 'confirm' ? imports.cancelImportOverwrite : imports.confirmImportOverwrite,
    ).not.toHaveBeenCalled();
  });
  it('順番に要求された読込失敗・通知・取込確認を1つずつ発生順に表示する', async () => {
    hydration.dataLoadError = 'shared';
    await mount();
    act(() => importOptions.onAlert('取込前の通知'));
    await settle();
    imports.pendingImport = { users: [] };
    await change();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.sharedDataLoadFailed'),
    );
    hydration.dataLoadError = null;
    await change();
    expect(screen.getByRole('dialog').textContent).toContain('取込前の通知');
    click('common.close');
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.importOverwriteMessage'),
    );
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });
  it('初期化errorからeffectで要求される通知は先に要求済みの取込確認の後へ並ぶ', async () => {
    imports.pendingImport = { users: [] };
    input.initializationError = '初期化の通知';
    await mount();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('AppContainer.importOverwriteMessage'),
    );
    imports.pendingImport = null;
    await change();
    expect(screen.getByRole('dialog').textContent).toContain('初期化の通知');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });
  it('取込hookの失敗通知callbackは共通dialogへ接続する', async () => {
    await mount();
    act(() => importOptions.onAlert('取込の保存失敗'));
    expect(screen.getByRole('dialog').textContent).toContain('取込の保存失敗');
    click('common.close');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('イベント改名でsessionが継続する間は工程を維持し、session終了時に開始画面へ戻す', async () => {
    await mount();
    await change({ currentEventName: 'Renamed Event' });
    expect(dataProps().page).toBe('import');
    expect(boundary.navigate).not.toHaveBeenCalled();
    await change({ currentSessionTimestamp: null });
    expect(dataProps().page).toBe('dataManagement');
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('dataManagement');
  });
});

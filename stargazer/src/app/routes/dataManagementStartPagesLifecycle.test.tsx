// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMatching } from '@/features/matching/utils/matchingIo';
import type { EventSavedLotteryResultSummary } from '@/lib/db/repositories/lotteryRepository';
import {
  buildMatchingResultSnapshot,
  type EventSavedMatchingResultDetail,
  type EventSavedMatchingResultSummary,
} from '@/lib/db/repositories/matchingRepository';
import { type AppContextType, AppProvider } from '@/stores/AppContext';
import { useAppContext } from '@/stores/useAppContext';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import {
  DataManagementLanding,
  MatchingHistoryPage,
  SavedLotteryStartPage,
} from './DataManagementStartPages';

const boundary = vi.hoisted(() => ({
  event: null as string | null,
  session: null as string | null,
  initialEvent: 'event' as string | null,
  generation: 1,
  lotteryRows: [] as EventSavedLotteryResultSummary[],
  matchingRows: [] as EventSavedMatchingResultSummary[],
  details: {} as Record<number, EventSavedMatchingResultDetail>,
  native: vi.fn(),
  initialize: vi.fn(),
  openEvent: vi.fn(),
  closeEvent: vi.fn(),
  openSession: vi.fn(),
  closeSession: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: boundary.native }));
vi.mock('@/lib/db/initializer', () => ({
  initializeApp: boundary.initialize,
  saveLastLocation: vi.fn(),
  clearSavedLocation: vi.fn(),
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
const opened = vi.fn();
const openingChanged = vi.fn();
const back = vi.fn();
const newImport = vi.fn();
const savedLottery = vi.fn();
const history = vi.fn();
type Mode = 'landing' | 'saved' | 'history';
let state: AppContextType;
// 保存開始は実際のProvider・lifecycle・repositoryを通し、native commandとDB接続を制御する。
function Probe({ mode, visible }: { mode: Mode; visible: boolean }) {
  state = useAppContext();
  if (!visible) return null;
  if (mode === 'saved')
    return (
      <SavedLotteryStartPage
        onOpened={opened}
        onOpeningChange={openingChanged}
        onBackToStart={back}
      />
    );
  if (mode === 'history') return <MatchingHistoryPage onBackToStart={back} />;
  return (
    <DataManagementLanding
      onStartNewImport={newImport}
      onOpenSavedLottery={savedLottery}
      onOpenMatchingHistory={history}
    />
  );
}
function nativeCommand(command: string, args: Record<string, unknown>) {
  if (command === 'list_event_saved_lottery_results')
    return args.eventName === 'other'
      ? [{ ...boundary.lotteryRows[0], savedResultId: 90, label: '別イベントの抽選' }]
      : boundary.lotteryRows;
  if (command === 'list_event_saved_matching_results')
    return args.eventName === 'other'
      ? [{ ...boundary.matchingRows[0], savedResultId: 90, label: '別イベントの履歴' }]
      : boundary.matchingRows;
  if (command === 'get_event_saved_matching_result')
    return boundary.details[args.savedResultId as number];
  if (command === 'create_session_from_saved_lottery_atomic') return 'from-saved';
  throw new Error(`未登録のfixture command: ${command}`);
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
function holdCommand<T>(command: string, pending: ReturnType<typeof deferred<T>>) {
  let held = false;
  boundary.native.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === command && !held) {
      held = true;
      return pending.promise;
    }
    return nativeCommand(name, args);
  });
}
async function settle() {
  await act(async () => {});
}
async function mount(mode: Mode) {
  const view = render(
    <AppProvider>
      <Probe mode={mode} visible={false} />
    </AppProvider>,
  );
  await settle();
  expect(state.isDbReady).toBe(true);
  boundary.native.mockClear();
  view.rerender(
    <AppProvider>
      <Probe mode={mode} visible />
    </AppProvider>,
  );
  await settle();
  return view;
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function resultButton(label = '結果1') {
  return screen.getByRole('button', { name: new RegExp(label) });
}
function alertContains(key: string) {
  expect(screen.getByRole('dialog').textContent).toContain(expectedMessage(key));
}
function calls(command: string) {
  return boundary.native.mock.calls.filter(([name]) => name === command);
}
let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  restoreDom = installDomInteractionBoundary();
  boundary.event = null;
  boundary.session = null;
  boundary.initialEvent = 'event';
  boundary.generation = 1;
  boundary.lotteryRows = [1, 2].map((id) => ({
    savedResultId: id,
    label: `結果${id}`,
    matchingTypeCode: 'M001',
    lotteryCount: 1,
    guaranteedCount: 0,
    winnerCount: 1,
    createdAt: '2026-10-08 12:00',
  }));
  boundary.matchingRows = [1, 2].map((id) => ({
    savedResultId: id,
    label: `結果${id}`,
    matchingTypeCode: 'M001',
    winnerCount: 1,
    createdAt: '2026-10-08 12:00',
  }));
  const winners = [
    {
      id: 1,
      name: 'Alice',
      x_id: 'alice',
      casts: ['保存時のキャスト名'],
      cast_ids: [1],
      preference_mode: 'ranked' as const,
      raw_extra: [],
    },
  ];
  const casts = [{ id: 1, name: '保存時のキャスト名', is_present: true }];
  const computed = runMatching(winners, casts, 'M001', { rotationCount: 1, totalTables: 1 });
  if (!computed.tableSlots || !computed.scoreSummary) throw new Error('expected matching result');
  const snapshot = buildMatchingResultSnapshot(
    winners,
    casts,
    computed.userMap,
    computed.tableSlots,
    computed.scoreSummary,
  );
  boundary.details = Object.fromEntries(
    boundary.matchingRows.map((row) => [
      row.savedResultId,
      { ...row, snapshot: structuredClone(snapshot) },
    ]),
  );
  boundary.initialize.mockImplementation(async () => ({
    events: ['event', 'other'],
    lastUsedEvent: boundary.initialEvent,
    startupSessionCleanupError: null,
  }));
  boundary.native.mockImplementation(async (command: string, args: Record<string, unknown>) =>
    nativeCommand(command, args),
  );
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
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.restoreAllMocks();
});

describe('開始画面と保存済み抽選の開始', () => {
  it('3つの開始カードはそれぞれ対応する遷移を呼び、保存commandを実行しない', async () => {
    await mount('landing');
    for (const key of [
      'DataManagementStart.newImportTitle',
      'DataManagementStart.savedLotteryTitle',
      'DataManagementStart.matchingHistoryTitle',
    ])
      fireEvent.click(screen.getByRole('button', { name: new RegExp(expectedMessage(key)) }));
    expect(newImport).toHaveBeenCalledOnce();
    expect(savedLottery).toHaveBeenCalledOnce();
    expect(history).toHaveBeenCalledOnce();
    expect(boundary.native).not.toHaveBeenCalled();
  });

  it('現在イベントの保存済み抽選を読み込み、1件だけ読取専用セッションへ復元する', async () => {
    await mount('saved');
    expect(calls('list_event_saved_lottery_results')).toEqual([
      ['list_event_saved_lottery_results', { eventName: 'event' }],
    ]);
    const pending = deferred<string>();
    holdCommand('create_session_from_saved_lottery_atomic', pending);
    act(() => {
      fireEvent.click(resultButton());
      fireEvent.click(resultButton());
    });
    await settle();
    expect(calls('create_session_from_saved_lottery_atomic')).toEqual([
      ['create_session_from_saved_lottery_atomic', { eventName: 'event', savedResultId: 1 }],
    ]);
    expect(resultButton('結果2')).toHaveProperty('disabled', true);
    expect(button('DataManagementStart.backToStart')).toHaveProperty('disabled', true);
    expect(opened).not.toHaveBeenCalled();
    expect(openingChanged.mock.calls).toEqual([[true]]);
    await act(async () => {
      pending.resolve('from-saved');
    });
    expect(state.currentSessionTimestamp).toBe('from-saved');
    expect(state.isLotteryInputReadOnly).toBe(true);
    expect(state.hasSavedSessionResult).toBe(false);
    expect(boundary.openSession).toHaveBeenCalledWith('from-saved');
    expect(opened).toHaveBeenCalledOnce();
    expect(openingChanged.mock.calls).toEqual([[true], [false]]);
    expect(button('DataManagementStart.backToStart')).toHaveProperty('disabled', false);
    click('DataManagementStart.backToStart');
    expect(back).toHaveBeenCalledOnce();
  });

  it.each(['empty', 'load-error'] as const)(
    '%sの場合は保存済み抽選を開始せず、空状態または読込失敗を表示する',
    async (kind) => {
      if (kind === 'empty') boundary.lotteryRows = [];
      else boundary.native.mockRejectedValueOnce(new Error('履歴読込不能'));
      await mount('saved');
      expect(screen.queryByRole('button', { name: /結果1/ })).toBeNull();
      expect(calls('create_session_from_saved_lottery_atomic')).toHaveLength(0);
      if (kind === 'load-error') {
        alertContains('DataManagementStart.savedLotteryLoadFailed');
        click('common.close');
        expect(screen.queryByRole('dialog')).toBeNull();
      } else
        expect(
          screen.getByText(expectedMessage('DataManagementStart.noSavedLottery')),
        ).toBeTruthy();
    },
  );

  it('保存済み抽選の復元失敗は接続を保持し、通知後に再操作を許可する', async () => {
    await mount('saved');
    boundary.native.mockRejectedValueOnce(new Error('復元不能'));
    fireEvent.click(resultButton());
    await settle();
    alertContains('DataManagementStart.savedLotteryOpenFailed');
    expect(opened).not.toHaveBeenCalled();
    expect(state.currentEventName).toBe('event');
    expect(state.currentSessionTimestamp).toBeNull();
    expect(state.isLotteryInputReadOnly).toBe(false);
    expect(openingChanged.mock.calls).toEqual([[true], [false]]);
    click('common.close');
    fireEvent.click(resultButton());
    await settle();
    expect(opened).toHaveBeenCalledOnce();
    expect(state.isLotteryInputReadOnly).toBe(true);
  });

  it('保存済み抽選開始中の画面破棄後は完了から画面遷移や通知を行わない', async () => {
    const view = await mount('saved');
    const pending = deferred<string>();
    holdCommand('create_session_from_saved_lottery_atomic', pending);
    fireEvent.click(resultButton());
    await settle();
    view.rerender(
      <AppProvider>
        <Probe mode="saved" visible={false} />
      </AppProvider>,
    );
    expect(openingChanged.mock.calls).toEqual([[true], [false]]);
    await act(async () => {
      pending.resolve('from-saved');
    });
    expect(opened).not.toHaveBeenCalled();
    expect(openingChanged.mock.calls).toEqual([[true], [false]]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('マッチング履歴の一覧・詳細・戻り操作', () => {
  it('履歴の表示は保存時のsnapshotを復元し、現在名簿を変えずに一覧へ戻る', async () => {
    await mount('history');
    expect(calls('list_event_saved_matching_results')).toEqual([
      ['list_event_saved_matching_results', { eventName: 'event' }],
    ]);
    act(() => {
      state.setCasts([{ id: 1, name: '現在の名簿名', is_present: false }]);
    });
    fireEvent.click(resultButton());
    await settle();
    expect(calls('get_event_saved_matching_result')).toEqual([
      ['get_event_saved_matching_result', { eventName: 'event', savedResultId: 1 }],
    ]);
    expect(screen.getByRole('heading', { name: '結果1' })).toBeTruthy();
    expect(screen.getAllByText('保存時のキャスト名').length).toBeGreaterThan(0);
    expect(screen.queryByText('現在の名簿名')).toBeNull();
    expect(state.casts[0].name).toBe('現在の名簿名');
    expect(state.currentSessionTimestamp).toBeNull();
    click('MatchingHistory.backToList');
    await waitFor(() => expect(document.activeElement).toBe(resultButton()));
    expect(resultButton('結果2')).toBeTruthy();
    click('DataManagementStart.backToStart');
    expect(back).toHaveBeenCalledOnce();
  });

  it.each(['empty', 'load-error'] as const)(
    '%sの場合は履歴詳細を開始せず、空状態または読込失敗を表示する',
    async (kind) => {
      if (kind === 'empty') boundary.matchingRows = [];
      else boundary.native.mockRejectedValueOnce(new Error('履歴読込不能'));
      await mount('history');
      expect(screen.queryByRole('button', { name: /結果1/ })).toBeNull();
      expect(calls('get_event_saved_matching_result')).toHaveLength(0);
      if (kind === 'load-error') {
        alertContains('MatchingHistory.loadFailed');
        click('common.close');
        expect(screen.queryByRole('dialog')).toBeNull();
      } else expect(screen.getByText(expectedMessage('MatchingHistory.empty'))).toBeTruthy();
    },
  );

  it('詳細読込中は一覧と戻る操作を抑止し、読込失敗後に再操作を許可する', async () => {
    await mount('history');
    const pending = deferred<EventSavedMatchingResultDetail>();
    holdCommand('get_event_saved_matching_result', pending);
    fireEvent.click(resultButton());
    await settle();
    expect(resultButton('結果2')).toHaveProperty('disabled', true);
    expect(button('DataManagementStart.backToStart')).toHaveProperty('disabled', true);
    fireEvent.click(resultButton('結果2'));
    expect(calls('get_event_saved_matching_result')).toHaveLength(1);
    await act(async () => {
      pending.reject(new Error('詳細読込不能'));
    });
    alertContains('MatchingHistory.detailLoadFailed');
    click('common.close');
    expect(resultButton('結果2')).toHaveProperty('disabled', false);
    fireEvent.click(resultButton('結果2'));
    await settle();
    expect(screen.getByRole('heading', { name: '結果2' })).toBeTruthy();
  });

  it('不正な保存snapshotを通知し、閉じた後は一覧の操作位置へ戻す', async () => {
    await mount('history');
    const detail = boundary.details[1];
    boundary.native.mockResolvedValueOnce({
      ...detail,
      snapshot: { ...detail.snapshot, casts: [] },
    });
    fireEvent.click(resultButton());
    await settle();
    alertContains('MatchingHistory.invalidSnapshot');
    expect(state.currentSessionTimestamp).toBeNull();
    click('MatchingHistory.backToList');
    await waitFor(() => expect(document.activeElement).toBe(resultButton()));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('一覧・詳細読込の世代制御とイベント切替', () => {
  it.each(['saved', 'history'] as const)(
    '%s一覧のイベント切替後・破棄後の旧完了を採用しない',
    async (mode) => {
      const command =
        mode === 'saved' ? 'list_event_saved_lottery_results' : 'list_event_saved_matching_results';
      const pending = deferred<unknown[]>();
      holdCommand(command, pending);
      const view = await mount(mode);
      expect(screen.getByRole('status').textContent).toContain(expectedMessage('common.loading'));
      await act(async () => {
        await state.switchEvent('other');
      });
      expect(resultButton(mode === 'saved' ? '別イベントの抽選' : '別イベントの履歴')).toBeTruthy();
      await act(async () => {
        pending.resolve(mode === 'saved' ? boundary.lotteryRows : boundary.matchingRows);
      });
      expect(screen.queryByRole('button', { name: /結果1/ })).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.currentEventName).toBe('other');
      view.unmount();

      const unmountPending = deferred<unknown[]>();
      holdCommand(command, unmountPending);
      const second = await mount(mode);
      second.unmount();
      await act(async () => {
        unmountPending.reject(new Error('破棄後の一覧読込不能'));
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opened).not.toHaveBeenCalled();
      expect(back).not.toHaveBeenCalled();
    },
  );

  it('同じ描画内の連続選択では最後の要求を採用し、旧詳細の完了で処理中表示を解除しない', async () => {
    await mount('history');
    const previous = deferred<EventSavedMatchingResultDetail>();
    const current = deferred<EventSavedMatchingResultDetail>();
    boundary.native.mockImplementation((command: string, args: Record<string, unknown>) =>
      command === 'get_event_saved_matching_result'
        ? args.savedResultId === 1
          ? previous.promise
          : current.promise
        : Promise.resolve(nativeCommand(command, args)),
    );
    act(() => {
      fireEvent.click(resultButton());
      fireEvent.click(resultButton('結果2'));
    });
    await settle();
    expect(calls('get_event_saved_matching_result')).toHaveLength(2);
    await act(async () => {
      previous.resolve(boundary.details[1]);
    });
    expect(screen.queryByRole('heading', { name: '結果1' })).toBeNull();
    expect(resultButton('結果2')).toHaveProperty('disabled', true);
    await act(async () => {
      current.resolve(boundary.details[2]);
    });
    expect(screen.getByRole('heading', { name: '結果2' })).toBeTruthy();
  });

  it('イベント切替後の旧詳細完了を表示へ反映しない', async () => {
    await mount('history');
    const pending = deferred<EventSavedMatchingResultDetail>();
    holdCommand('get_event_saved_matching_result', pending);
    fireEvent.click(resultButton());
    await settle();
    await act(async () => {
      await state.switchEvent('other');
    });
    await act(async () => {
      pending.resolve(boundary.details[1]);
    });
    expect(screen.queryByRole('heading', { name: '結果1' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

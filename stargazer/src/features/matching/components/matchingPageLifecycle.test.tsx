// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MatchingWorkerMessage,
  MatchingWorkerRequest,
} from '@/features/matching/utils/matching.worker';
import { type MatchingResult, runMatching } from '@/features/matching/utils/matchingIo';
import {
  enqueueEventWrite,
  enqueueSessionWrite,
  getRequiredEventContext,
  getRequiredSessionContext,
  runAsEventRecovery,
  runAsSessionRecovery,
} from '@/lib/db/repositories/commandContext';
import { type AppContextType, AppProvider } from '@/stores/AppContext';
import { useAppContext } from '@/stores/useAppContext';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import {
  DEFAULT_SESSION_WORKFLOW_STATE,
  type SessionWorkflowState,
} from '@/types/sessionWorkflow';
import { MatchingPage } from './MatchingPage';

const boundary = vi.hoisted(() => ({
  event: null as string | null,
  session: null as string | null,
  generation: 1,
  workflow: {} as SessionWorkflowState,
  winners: [] as UserBean[],
  casts: [] as CastBean[],
  native: vi.fn(),
  read: vi.fn(),
  initialize: vi.fn(),
  openEvent: vi.fn(),
  closeEvent: vi.fn(),
  openSession: vi.fn(),
  closeSession: vi.fn(),
}));
const READ_COMMANDS = new Set(['get_session_workflow_row', 'get_lottery_results', 'get_all_casts']);
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) =>
    READ_COMMANDS.has(command) ? boundary.read(command, args) : boundary.native(command, args),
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
  saveLastLocation: vi.fn(),
  clearSavedLocation: vi.fn(),
}));

let state: AppContextType;
let workerFailure: 'constructor' | 'post' | null = null;
const workers: TestWorker[] = [];
// 実際のProvider・hook・repository・queueを接続し、native I/OとWorker転送だけを制御する。
class TestWorker {
  onmessage: ((event: MessageEvent<MatchingWorkerMessage>) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn((request: MatchingWorkerRequest) => {
    if (workerFailure === 'post') throw new Error('Worker送信不能');
    return structuredClone(request);
  });
  constructor() {
    if (workerFailure === 'constructor') throw new Error('Worker生成不能');
    workers.push(this);
  }
  message(message: MatchingWorkerMessage) {
    this.onmessage?.(new MessageEvent('message', { data: structuredClone(message) }));
  }
}
function Probe({
  showPage,
  onBusyChange,
}: {
  showPage: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  state = useAppContext();
  return showPage && <MatchingPage onBusyChange={onBusyChange} />;
}
function makeWinners(): UserBean[] {
  return [
    {
      id: 1,
      name: 'Alice',
      x_id: 'alice',
      casts: ['Alpha'],
      cast_ids: [1],
      preference_mode: 'ranked',
      raw_extra: [],
    },
  ];
}
function makeCasts(): CastBean[] {
  return [{ id: 1, name: 'Alpha', is_present: true }];
}
function workflowRow() {
  const value = boundary.workflow;
  return {
    matching_type_code: value.matchingTypeCode,
    lottery_count: value.lotteryCount,
    rotation_count: value.rotationCount,
    total_tables: value.totalTables,
    users_per_table: value.usersPerTable,
    casts_per_rotation: value.castsPerRotation,
    reserve_same_day_slots: value.reserveSameDaySlots ? 1 : 0,
    same_day_slot_count: value.sameDaySlotCount,
    same_day_slot_unit: value.sameDaySlotUnit,
    condition_revision: 7,
    is_lottery_result_current: 1,
  };
}
function castsPayload() {
  return {
    casts: boundary.casts.map((cast) => ({
      id: cast.id,
      name: cast.name,
      is_attend: cast.is_present ? 1 : 0,
      group_name: cast.group_name ?? null,
      photo_data_url: null,
      memo: null,
    })),
    aliases: [],
    urls: [],
    ng_entries: boundary.casts.flatMap((cast) =>
      (cast.ng_entries ?? []).map((entry) => ({
        cast_id: cast.id,
        username: entry.username ?? null,
        userid: entry.accountId ?? null,
        notes: entry.notes ?? null,
      })),
    ),
  };
}
function readCommand(command: string) {
  if (command === 'get_session_workflow_row') return workflowRow();
  if (command === 'get_lottery_results')
    return boundary.winners.map((user) => ({
      x_id: user.x_id,
      is_guaranteed: user.is_guaranteed ? 1 : 0,
    }));
  if (command === 'get_all_casts') return castsPayload();
  throw new Error(`未登録のfixture read command: ${command}`);
}
function nativeCommand(command: string) {
  if (command === 'create_import_session_atomic') return 'session';
  if (command === 'save_matching_result_atomic') return 31;
  if (command === 'persist_session_workflow_state_atomic') return;
  throw new Error(`未登録のfixture command: ${command}`);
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
function calls(command: string) {
  return boundary.native.mock.calls.filter(([name]) => name === command);
}
function holdCommand<T>(command: string, pending: ReturnType<typeof deferred<T>>) {
  let held = false;
  boundary.native.mockImplementation(async (name: string) => {
    if (name === command && !held) {
      held = true;
      return pending.promise;
    }
    return nativeCommand(name);
  });
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function alertContains(key: string) {
  expect(screen.getByRole('dialog').textContent).toContain(expectedMessage(key));
}
function worker() {
  const current = workers.at(-1);
  if (!current) throw new Error('Workerが開始していません');
  return current;
}
function computed() {
  return runMatching(state.currentWinners, state.casts, state.sessionWorkflow.matchingTypeCode, {
    rotationCount: state.sessionWorkflow.rotationCount,
    totalTables: state.sessionWorkflow.totalTables,
    usersPerTable: state.sessionWorkflow.usersPerTable,
    castsPerRotation: state.sessionWorkflow.castsPerRotation,
  });
}
function complete(result: MatchingResult = computed()) {
  act(() => {
    worker().message({ type: 'complete', result });
  });
}
async function start() {
  click('MatchingPage.runLabel');
  await settle();
}
async function mount({
  locked = false,
  saved = false,
  current = true,
  onBusyChange,
}: {
  locked?: boolean;
  saved?: boolean;
  current?: boolean;
  onBusyChange?: (busy: boolean) => void;
} = {}) {
  const view = render(
    <AppProvider>
      <Probe showPage={false} onBusyChange={onBusyChange} />
    </AppProvider>,
  );
  await settle();
  expect(state.isDbReady).toBe(true);
  expect(state.currentEventName).toBe('event');
  await act(async () => {
    await state.startNewImportSession(structuredClone(boundary.winners));
  });
  act(() => {
    state.setCasts(structuredClone(boundary.casts));
    state.setCurrentWinners(structuredClone(boundary.winners));
    state.hydrateSessionWorkflow({
      state: { ...boundary.workflow },
      isLotteryResultCurrent: current,
    });
  });
  if (locked) {
    const result = computed();
    act(() => {
      state.updateMatchingResult({
        result: result.userMap,
        tableSlots: result.tableSlots,
        scoreSummary: result.scoreSummary ?? null,
        isLocked: true,
        isSaved: saved,
      });
    });
  }
  if (saved)
    act(() => {
      state.markCurrentSessionResultSaved();
    });
  boundary.native.mockClear();
  boundary.read.mockClear();
  view.rerender(
    <AppProvider>
      <Probe showPage onBusyChange={onBusyChange} />
    </AppProvider>,
  );
  await settle();
  return view;
}
let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  boundary.event = null;
  boundary.session = null;
  boundary.generation = 1;
  boundary.winners = makeWinners();
  boundary.casts = makeCasts();
  boundary.workflow = {
    ...DEFAULT_SESSION_WORKFLOW_STATE,
    matchingTypeCode: 'M001',
    rotationCount: 1,
    totalTables: 1,
  };
  workers.length = 0;
  workerFailure = null;
  vi.stubGlobal('Worker', TestWorker);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-08T12:00:00+09:00'));
  restoreDom = installDomInteractionBoundary();
  boundary.initialize.mockResolvedValue({
    events: ['event'],
    lastUsedEvent: 'event',
    startupSessionCleanupError: null,
  });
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
  boundary.native.mockImplementation(async (command: string) => nativeCommand(command));
  boundary.read.mockImplementation(async (command: string) => readCommand(command));
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('マッチング画面の実行・固定・明示保存', () => {
  it('画面の連続実行から1件だけ計算を開始し、結果を固定して再実行を抑止する', async () => {
    await mount();
    act(() => {
      click('MatchingPage.runLabel');
      click('MatchingPage.runLabel');
    });
    await settle();
    expect(workers).toHaveLength(1);
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingPage.computing'),
    );
    expect(worker().postMessage).toHaveBeenCalledWith({
      winners: state.currentWinners,
      casts: state.casts,
      matchingTypeCode: 'M001',
      options: {
        rotationCount: 1,
        totalTables: 1,
        usersPerTable: undefined,
        castsPerRotation: undefined,
      },
    });
    expect(boundary.read.mock.calls).toHaveLength(3);
    complete();
    expect(state.matchingResultState.isLocked).toBe(true);
    expect(state.matchingResultCasts).toBe(state.casts);
    expect(worker().terminate).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', true);
    expect(button('MatchingPage.saveResult')).toHaveProperty('disabled', false);
    click('MatchingPage.runLabel');
    expect(workers).toHaveLength(1);
    click('MatchingPage.unlockAndRerun');
    expect(state.matchingResultState.result).toBeNull();
    expect(state.matchingResultCasts).toBeNull();
    expect(
      screen.queryByRole('button', { name: expectedMessage('MatchingPage.saveResult') }),
    ).toBeNull();
    await start();
    expect(workers).toHaveLength(2);
  });

  it('保存成功で1セッション1保存を固定し、実際のcommandへ表示結果のsnapshotを渡す', async () => {
    const busy = vi.fn();
    await mount({ locked: true, onBusyChange: busy });
    const result = state.matchingResultState.result;
    act(() => {
      click('MatchingPage.saveResult');
      click('MatchingPage.saveResult');
    });
    await settle();
    expect(calls('save_matching_result_atomic')).toHaveLength(1);
    expect(calls('save_matching_result_atomic')[0][1]).toMatchObject({
      eventName: 'event',
      timestamp: 'session',
      matchingTypeCode: 'M001',
      winnerCount: 1,
      label: expectedMessage('MatchingPage.savedResultLabel', {
        dateTime: '2026/10/08 12:00',
        winnerCount: 1,
      }),
      snapshot: {
        casts: [{ id: 1, name: 'Alpha', isPresent: true, ngEntries: [] }],
        applicants: [
          {
            user: { name: 'Alice', xId: 'alice' },
            matches: [{ castId: 1, rotationIndex: 0, isNgWarning: false, ngReason: null }],
          },
        ],
        tableSlots: [{ tableIndex: 1, user: { name: 'Alice', xId: 'alice' } }],
      },
    });
    expect(state.hasSavedSessionResult).toBe(true);
    expect(state.matchingResultState.isSaved).toBe(true);
    expect(state.matchingResultState.result).toBe(result);
    alertContains('MatchingPage.savedSuccessfully');
    click('common.close');
    expect(button('MatchingPage.resultSaved')).toHaveProperty('disabled', true);
    expect(
      screen.queryByRole('button', { name: expectedMessage('MatchingPage.unlockAndRerun') }),
    ).toBeNull();
    expect(busy.mock.calls).toEqual([[false], [true], [false]]);
  });

  it('条件の戻り操作は抽選画面を選択し、固定済み結果では操作を抑止する', async () => {
    await mount();
    click('MatchingConditionPanel.returnToLottery');
    expect(state.activePage).toBe('lottery');
    await start();
    complete();
    expect(button('MatchingConditionPanel.returnToLottery')).toHaveProperty('disabled', true);
    act(() => {
      state.setActivePage('matching');
    });
    click('MatchingConditionPanel.returnToLottery');
    expect(state.activePage).toBe('matching');
  });

  it.each(['stale', 'saved', 'no-casts'] as const)(
    '%s状態では条件を通知し、計算を開始しない',
    async (kind) => {
      if (kind === 'no-casts') boundary.casts[0].is_present = false;
      await mount({ current: kind !== 'stale', locked: kind === 'saved', saved: kind === 'saved' });
      expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', true);
      click('MatchingPage.runLabel');
      await settle();
      expect(workers).toHaveLength(0);
      expect(boundary.read).not.toHaveBeenCalled();
      if (kind === 'stale' || kind === 'saved')
        expect(document.body.textContent).toContain(
          expectedMessage(
            kind === 'stale'
              ? 'MatchingPage.staleLotteryResult'
              : 'MatchingPage.savedMatchingReadOnly',
          ),
        );
      if (kind === 'saved')
        expect(button('MatchingPage.resultSaved')).toHaveProperty('disabled', true);
    },
  );

  it.each(['error', 'cancel', 'unmount'] as const)(
    '%sで計算を停止し、その後に到着した旧結果を採用しない',
    async (kind) => {
      const view = await mount();
      await start();
      const running = worker();
      const result = computed();
      if (kind === 'error')
        act(() => {
          running.onerror?.();
        });
      else if (kind === 'cancel') click('common.cancel');
      else view.unmount();
      expect(running.terminate).toHaveBeenCalledOnce();
      act(() => {
        running.message({ type: 'complete', result });
        running.onerror?.();
      });
      expect(state.matchingResultState.result).toBeNull();
      if (kind !== 'unmount') {
        alertContains(
          kind === 'error' ? 'MatchingPage.unexpectedMatchingError' : 'MatchingPage.cancelled',
        );
        click('common.close');
        expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', false);
      }
    },
  );

  it('Worker送信失敗を画面へ通知して再操作を許可する', async () => {
    await mount();
    workerFailure = 'post';
    await start();
    alertContains('MatchingPage.unexpectedMatchingError');
    expect(state.matchingResultState.isLocked).toBe(false);
    click('common.close');
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', false);
    expect(worker().terminate).toHaveBeenCalledOnce();
    workerFailure = null;
    await start();
    complete();
    expect(state.matchingResultState.isLocked).toBe(true);
  });

  it('計算の期限到達でWorkerを停止し、結果を保存可能な状態へ固定しない', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await mount();
    await start();
    const result = computed();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(worker().terminate).toHaveBeenCalledOnce();
    expect(state.matchingResultState.result).toBeNull();
    expect(screen.getByRole('dialog').textContent).not.toContain(
      expectedMessage('MatchingPage.computing'),
    );
    act(() => {
      worker().message({ type: 'complete', result });
    });
    expect(state.matchingResultState.isLocked).toBe(false);
    click('common.close');
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', false);
  });
});

describe('実行前の保存待機・DB照合・復元競合', () => {
  it.each(['workflow', 'cast', 'read'] as const)(
    '%sが不整合なら計算を開始せず、画面へ原因を通知する',
    async (kind) => {
      await mount();
      if (kind === 'workflow') boundary.workflow.rotationCount = 2;
      if (kind === 'cast') boundary.casts[0].ng_entries = [{ accountId: 'alice' }];
      if (kind === 'read') boundary.read.mockRejectedValueOnce(new Error('snapshot読込不能'));
      await start();
      expect(workers).toHaveLength(0);
      expect(state.matchingResultState.isLocked).toBe(false);
      alertContains(
        kind === 'read' ? 'MatchingPage.preflightFailed' : 'MatchingPage.lotterySaveNotSettled',
      );
      click('common.close');
      expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', false);
    },
  );

  it.each(['event', 'session'] as const)(
    '%sの復元処理中はDB照合と計算を開始しない',
    async (kind) => {
      await mount();
      const pending = deferred();
      const recovery =
        kind === 'event'
          ? runAsEventRecovery(getRequiredEventContext(), () => pending.promise)
          : runAsSessionRecovery(getRequiredSessionContext(), () => pending.promise);
      await start();
      expect(workers).toHaveLength(0);
      expect(boundary.read).not.toHaveBeenCalled();
      alertContains('MatchingPage.recoveryInProgress');
      await act(async () => {
        pending.resolve();
        await recovery;
      });
    },
  );

  it.each(['event', 'session'] as const)(
    '先行%s書込みの完了まで計算を待ち、完了後にDBを照合する',
    async (kind) => {
      await mount();
      const pending = deferred();
      const writing =
        kind === 'event'
          ? enqueueEventWrite('event', () => pending.promise)
          : enqueueSessionWrite(getRequiredSessionContext(), () => pending.promise);
      await start();
      expect(workers).toHaveLength(0);
      expect(boundary.read).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog').textContent).toContain(
        expectedMessage('MatchingPage.computing'),
      );
      await act(async () => {
        pending.resolve();
        await writing;
      });
      expect(workers).toHaveLength(1);
      expect(boundary.read).toHaveBeenCalledTimes(3);
      complete();
      expect(state.matchingResultState.isLocked).toBe(true);
    },
  );

  it('先行するセッション保存が失敗した場合は、画面入力だけで計算を開始しない', async () => {
    await mount();
    const pending = deferred();
    const writing = enqueueSessionWrite(getRequiredSessionContext(), () => pending.promise);
    void writing.catch(() => undefined);
    await start();
    await act(async () => {
      pending.reject(new Error('先行保存不能'));
      await writing.catch(() => undefined);
    });
    expect(workers).toHaveLength(0);
    alertContains('MatchingPage.preflightFailed');
    expect(boundary.read).not.toHaveBeenCalled();
  });

  it('snapshot読込中の書込み後は古い読込を破棄し、再照合した結果から計算する', async () => {
    await mount();
    const reading = deferred<ReturnType<typeof castsPayload>>();
    let held = false;
    boundary.read.mockImplementation((command: string) => {
      if (command === 'get_all_casts' && !held) {
        held = true;
        return reading.promise;
      }
      return Promise.resolve(readCommand(command));
    });
    await start();
    expect(workers).toHaveLength(0);
    await enqueueEventWrite('event', async () => undefined);
    await act(async () => {
      reading.resolve({
        casts: [
          {
            id: 1,
            name: '破棄する旧名',
            is_attend: 1,
            group_name: null,
            photo_data_url: null,
            memo: null,
          },
        ],
        aliases: [],
        urls: [],
        ng_entries: [],
      });
    });
    expect(
      boundary.read.mock.calls.filter(([command]) => command === 'get_session_workflow_row'),
    ).toHaveLength(2);
    expect(workers).toHaveLength(1);
    expect(worker().postMessage.mock.calls[0][0].casts[0].name).toBe('Alpha');
    complete();
    expect(state.matchingResultState.isLocked).toBe(true);
  });

  it.each(['connection', 'input'] as const)(
    'snapshot読込中の%s変更後は旧入力の計算を開始しない',
    async (kind) => {
      await mount();
      const reading = deferred<ReturnType<typeof workflowRow>>();
      boundary.read.mockImplementationOnce(() => reading.promise);
      await start();
      if (kind === 'connection') boundary.generation++;
      else
        act(() => {
          state.setCurrentWinners([{ ...state.currentWinners[0], name: '変更後の氏名' }]);
        });
      await act(async () => {
        reading.resolve(workflowRow());
      });
      expect(workers).toHaveLength(0);
      expect(state.matchingResultState.result).toBeNull();
      if (kind === 'input') {
        alertContains('MatchingPage.changedDuringPreflight');
        click('common.close');
      } else expect(screen.queryByRole('dialog')).toBeNull();
      expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', false);
    },
  );
});

describe('計算中の入力世代変更と結果の検証・破棄', () => {
  it.each(['connection', 'winner', 'event-write', 'recovery'] as const)(
    '計算中の%s変更後は旧Workerの結果を採用せず操作を復帰する',
    async (kind) => {
      await mount();
      await start();
      const result = computed();
      const pending = deferred();
      let recovery: Promise<void> | undefined;
      if (kind === 'connection') boundary.generation++;
      else if (kind === 'event-write') await enqueueEventWrite('event', async () => undefined);
      else if (kind === 'recovery')
        recovery = runAsSessionRecovery(getRequiredSessionContext(), () => pending.promise);
      else
        act(() => {
          state.setCurrentWinners([{ ...state.currentWinners[0], name: '変更後の氏名' }]);
        });
      act(() => {
        worker().message({ type: 'complete', result });
      });
      expect(worker().terminate).toHaveBeenCalledOnce();
      expect(state.matchingResultState.result).toBeNull();
      expect(state.matchingResultState.isLocked).toBe(false);
      alertContains('MatchingPage.changedDuringMatching');
      click('common.close');
      expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', false);
      if (recovery !== undefined)
        await act(async () => {
          pending.resolve();
          await recovery;
        });
    },
  );

  it('抽選結果の失効時は実行中Workerを停止し、後着の計算結果を固定しない', async () => {
    await mount();
    await start();
    const result = computed();
    act(() => {
      state.setIsLotteryResultCurrent(false);
    });
    expect(worker().terminate).toHaveBeenCalledOnce();
    act(() => {
      worker().message({ type: 'complete', result });
    });
    expect(state.matchingResultState.result).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', true);
    expect(document.body.textContent).toContain(expectedMessage('MatchingPage.staleLotteryResult'));
  });

  it('取消後に再実行した場合は、旧Workerの成功と失敗を新しい実行へ反映しない', async () => {
    await mount();
    await start();
    const previous = worker();
    const result = computed();
    click('common.cancel');
    click('common.close');
    await start();
    const current = worker();
    act(() => {
      previous.message({ type: 'complete', result });
      previous.onerror?.();
    });
    expect(current.terminate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingPage.computing'),
    );
    expect(state.matchingResultState.result).toBeNull();
    complete();
    expect(state.matchingResultState.isLocked).toBe(true);
  });

  it('欠損結果は固定せず、計算失敗として画面へ通知する', async () => {
    await mount();
    await start();
    const result = computed();
    complete({ ...result, tableSlots: undefined });
    expect(state.matchingResultState.result).toBeNull();
    alertContains('MatchingPage.unexpectedMatchingError');
    expect(
      screen.queryByRole('button', { name: expectedMessage('MatchingPage.saveResult') }),
    ).toBeNull();
  });

  it('全ての割当先がNGに該当する場合は、実際の計算失敗を画面へ通知する', async () => {
    boundary.casts[0].ng_entries = [{ accountId: 'alice' }];
    await mount();
    await start();
    const ngResult = computed();
    expect(ngResult.ngConflict).toBe(true);
    complete(ngResult);
    expect(state.matchingResultState.result).toBeNull();
    expect(state.matchingResultState.error).toBe(
      expectedMessage('matchingResultView.ngConflictFailure'),
    );
    alertContains('matchingResultView.ngConflictFailure');
  });
});

describe('明示保存の入力確認・待機・失敗復帰', () => {
  it('セッション復元中は保存を開始せず、復元終了後に再操作を許可する', async () => {
    await mount({ locked: true });
    const pending = deferred();
    const recovery = runAsSessionRecovery(getRequiredSessionContext(), () => pending.promise);
    click('MatchingPage.saveResult');
    alertContains('MatchingPage.recoveryInProgress');
    expect(boundary.read).not.toHaveBeenCalled();
    expect(calls('save_matching_result_atomic')).toHaveLength(0);
    await act(async () => {
      pending.resolve();
      await recovery;
    });
    click('common.close');
    click('MatchingPage.saveResult');
    await settle();
    alertContains('MatchingPage.savedSuccessfully');
  });

  it('先行書込みとキャスト読込の完了まで保存を待ち、完了後に保存する', async () => {
    const busy = vi.fn();
    await mount({ locked: true, onBusyChange: busy });
    const pending = deferred();
    const writing = enqueueSessionWrite(getRequiredSessionContext(), () => pending.promise);
    click('MatchingPage.saveResult');
    await settle();
    expect(button('common.saving')).toHaveProperty('disabled', true);
    expect(button('MatchingPage.unlockAndRerun')).toHaveProperty('disabled', true);
    expect(boundary.read).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve();
      await writing;
    });
    expect(boundary.read).toHaveBeenCalledTimes(1);
    expect(calls('save_matching_result_atomic')).toHaveLength(1);
    expect(busy.mock.calls).toEqual([[false], [true], [false]]);
  });

  it('先行書込みの待機中に結果が変わった場合や先行保存失敗時は保存しない', async () => {
    await mount({ locked: true });
    const pendingChange = deferred();
    const writingChange = enqueueSessionWrite(
      getRequiredSessionContext(),
      () => pendingChange.promise,
    );
    click('MatchingPage.saveResult');
    await settle();
    act(() => {
      state.setCurrentWinners([...state.currentWinners]);
    });
    await act(async () => {
      pendingChange.resolve();
      await writingChange;
    });
    expect(calls('save_matching_result_atomic')).toHaveLength(0);
    expect(state.hasSavedSessionResult).toBe(false);
    alertContains('MatchingPage.changedBeforeSave');
    click('common.close');

    const failWrite = deferred();
    const writingFail = enqueueSessionWrite(getRequiredSessionContext(), () => failWrite.promise);
    void writingFail.catch(() => undefined);
    click('MatchingPage.saveResult');
    await settle();
    await act(async () => {
      failWrite.reject(new Error('先行保存不能'));
      await writingFail.catch(() => undefined);
    });
    alertContains('MatchingPage.saveFailed');
    expect(calls('save_matching_result_atomic')).toHaveLength(0);
  });

  it('保存時のDB名簿不整合や読込中書込みでは結果の保存を拒否する', async () => {
    await mount({ locked: true });
    boundary.casts[0].ng_entries = [{ accountId: 'alice' }];
    click('MatchingPage.saveResult');
    await settle();
    expect(calls('save_matching_result_atomic')).toHaveLength(0);
    alertContains('MatchingPage.changedBeforeSave');
    click('common.close');

    boundary.casts[0].ng_entries = [];
    const reading = deferred<ReturnType<typeof castsPayload>>();
    boundary.read.mockImplementationOnce(() => reading.promise);
    click('MatchingPage.saveResult');
    await settle();
    await enqueueEventWrite('event', async () => undefined);
    await act(async () => {
      reading.resolve(castsPayload());
    });
    expect(calls('save_matching_result_atomic')).toHaveLength(0);
    alertContains('MatchingPage.changedBeforeSave');
  });

  it.each(['read', 'write'] as const)(
    '%s失敗を通知し、未保存状態と元の表示結果を保持して再操作を許可する',
    async (kind) => {
      const busy = vi.fn();
      await mount({ locked: true, onBusyChange: busy });
      const result = state.matchingResultState.result;
      if (kind === 'read') boundary.read.mockRejectedValueOnce(new Error('名簿読込不能'));
      else boundary.native.mockRejectedValueOnce(new Error('結果保存不能'));
      click('MatchingPage.saveResult');
      await settle();
      alertContains('MatchingPage.saveFailed');
      expect(state.hasSavedSessionResult).toBe(false);
      expect(state.matchingResultState.result).toBe(result);
      expect(busy.mock.calls).toEqual([[false], [true], [false]]);
      click('common.close');
      click('MatchingPage.saveResult');
      await settle();
      expect(state.hasSavedSessionResult).toBe(true);
      alertContains('MatchingPage.savedSuccessfully');
    },
  );

  it('native保存中の再操作を抑止し、発行後の画面変更時は発行済みsnapshotの結果を固定する', async () => {
    const busy = vi.fn();
    await mount({ locked: true, onBusyChange: busy });
    const captured = state.matchingResultState;
    const capturedCasts = state.casts;
    const pending = deferred<number>();
    holdCommand('save_matching_result_atomic', pending);
    click('MatchingPage.saveResult');
    await settle();
    expect(calls('save_matching_result_atomic')).toHaveLength(1);
    expect(button('common.saving')).toHaveProperty('disabled', true);
    click('MatchingPage.unlockAndRerun');
    expect(state.matchingResultState.isLocked).toBe(true);
    act(() => {
      state.updateMatchingResult({ isLocked: false });
    });
    await act(async () => {
      pending.resolve(31);
    });
    expect(state.matchingResultState).toMatchObject({
      result: captured.result,
      tableSlots: captured.tableSlots,
      scoreSummary: captured.scoreSummary,
      isLocked: true,
      isSaved: true,
    });
    expect(state.matchingResultCasts).toBe(capturedCasts);
    expect(state.hasSavedSessionResult).toBe(true);
    alertContains('MatchingPage.savedAfterViewChanged');
    expect(busy.mock.calls).toEqual([[false], [true], [false]]);
  });

  it.each(['queue-wait', 'cast-read', 'native-write'] as const)(
    '保存の%s中の接続変更では旧結果を保存済み扱いにしない',
    async (stage) => {
      const busy = vi.fn();
      const view = await mount({ locked: true, onBusyChange: busy });
      const pending = deferred<number>();
      const reading = deferred<ReturnType<typeof castsPayload>>();
      let writing: Promise<number> | undefined;
      if (stage === 'queue-wait') {
        writing = enqueueSessionWrite(getRequiredSessionContext(), () => pending.promise);
        void writing.catch(() => undefined);
      } else if (stage === 'cast-read')
        boundary.read.mockImplementationOnce(() => reading.promise);
      else holdCommand('save_matching_result_atomic', pending);
      click('MatchingPage.saveResult');
      await settle();
      boundary.generation++;
      await act(async () => {
        if (stage === 'cast-read') reading.resolve(castsPayload());
        else {
          pending.resolve(31);
          if (writing !== undefined) await writing.catch(() => undefined);
        }
      });
      expect(calls('save_matching_result_atomic')).toHaveLength(stage === 'native-write' ? 1 : 0);
      expect(state.hasSavedSessionResult).toBe(false);
      expect(state.matchingResultState.isSaved).toBe(false);
      view.unmount();
      expect(busy.mock.calls.at(-1)).toEqual([false]);
    },
  );
});

describe('グループ方式の画面条件と実行payload', () => {
  it('当日枠ありの条件を要約し、物理テーブル設定をWorkerへ渡す', async () => {
    boundary.workflow = {
      ...boundary.workflow,
      matchingTypeCode: 'M003',
      lotteryCount: 1,
      totalTables: 2,
      usersPerTable: 2,
      reserveSameDaySlots: true,
      sameDaySlotCount: 1,
      sameDaySlotUnit: 'person',
    };
    boundary.casts.push({ id: 2, name: 'Beta', is_present: true });
    await mount();
    expect(document.body.textContent).toContain(
      expectedMessage('MatchingConditionPanel.seatCount', { count: 3 }),
    );
    expect(document.body.textContent).toContain(
      expectedMessage('MatchingConditionPanel.reservedPersonCount', { count: 1 }),
    );
    await start();
    expect(worker().postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        matchingTypeCode: 'M003',
        options: { rotationCount: 1, totalTables: 2, usersPerTable: 2, castsPerRotation: 1 },
      }),
    );
    complete();
    expect(state.matchingResultState.isLocked).toBe(true);
    expect(state.matchingResultState.tableSlots).toHaveLength(4);
  });

  it('当日枠なしの空席残存では計算を抑止する', async () => {
    boundary.workflow = {
      ...boundary.workflow,
      matchingTypeCode: 'M003',
      totalTables: 2,
      usersPerTable: 2,
    };
    boundary.casts.push({ id: 2, name: 'Beta', is_present: true });
    await mount();
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', true);
    expect(document.body.textContent).toContain(
      expectedMessage('lotteryValidation.emptySeatsDisallowed', { emptySeatCount: 3 }),
    );
  });

  it('当日枠を除いた席数不足の条件では計算を抑止する', async () => {
    boundary.workflow = {
      ...boundary.workflow,
      matchingTypeCode: 'M003',
      totalTables: 1,
      usersPerTable: 1,
      reserveSameDaySlots: true,
      sameDaySlotCount: 1,
      sameDaySlotUnit: 'person',
    };
    await mount();
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', true);
    expect(document.body.textContent).toContain(
      expectedMessage('lotteryValidation.insufficientGroupSeats', {
        lotterySeatCount: 0,
        totalWinners: 1,
      }),
    );
    expect(workers).toHaveLength(0);
  });
});

describe('実際のProviderによる結果の有効性と固定snapshot', () => {
  it('未保存結果のキャスト改名は安定IDで反映し、非制約項目は保持、NG変更では結果を解除する', async () => {
    await mount({ locked: true });
    act(() => {
      state.updateMatchingCastName(1, '改名後');
    });
    const afterRename = state.matchingResultState.result;
    expect(state.matchingResultCasts?.[0]?.name).toBe('改名後');
    expect(afterRename?.get('alice')?.[0]?.cast.name).toBe('改名後');
    expect(state.matchingResultState.isLocked).toBe(true);
    act(() => {
      state.setCasts([
        {
          ...state.casts[0],
          memo: '共有memo',
          contact_urls: ['https://example.com'],
          ng_entries: [{ username: '表示名だけのNG' }],
        },
      ]);
    });
    expect(state.matchingResultState.result).toBe(afterRename);
    act(() => {
      state.setCasts([{ ...state.casts[0], ng_entries: [{ accountId: 'alice' }] }]);
    });
    expect(state.matchingResultState).toMatchObject({
      result: null,
      tableSlots: undefined,
      scoreSummary: null,
      isLocked: false,
      isSaved: false,
    });
    expect(state.matchingResultCasts).toBeNull();
  });

  it('当選者を空にすると現行性が失効し、固定された未保存結果も解除する', async () => {
    await mount({ locked: true });
    act(() => {
      state.setCurrentWinners([]);
    });
    expect(state.isLotteryResultCurrent).toBe(false);
    expect(state.matchingResultState.result).toBeNull();
    expect(button('MatchingPage.runLabel')).toHaveProperty('disabled', true);
  });

  it('保存済み結果は名簿の改名・NG・出欠変更によって書き換わらず、保存時のsnapshotを表示する', async () => {
    await mount({ locked: true, saved: true });
    const result = state.matchingResultState;
    const casts = state.matchingResultCasts;
    act(() => {
      state.updateMatchingCastName(1, '変更しない名前');
      state.setCasts([
        {
          ...state.casts[0],
          name: '新しい名簿名',
          is_present: false,
          ng_entries: [{ accountId: 'alice' }],
        },
      ]);
    });
    expect(state.matchingResultState).toBe(result);
    expect(state.matchingResultCasts).toBe(casts);
    expect(state.matchingResultCasts?.[0]?.name).toBe('Alpha');
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0);
    expect(screen.queryByText('新しい名簿名')).toBeNull();
    expect(button('MatchingPage.resultSaved')).toHaveProperty('disabled', true);
  });
});

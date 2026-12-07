// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enqueueEventWrite,
  getRequiredSessionContext,
  runAsSessionRecovery,
} from '@/lib/db/repositories/commandContext';
import type { AppContextType } from '@/stores/AppContext';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { UserBean } from '@/types/entities';
import type { SessionWorkflowState } from '@/types/sessionWorkflow';
import { useImportCommit } from './useImportCommit';

// 保存前後の条件とcache初期化を、本体の既定objectから独立して照合する。
const expectedWorkflow = {
  matchingTypeCode: 'M001',
  lotteryCount: 1,
  rotationCount: 2,
  totalTables: 15,
  usersPerTable: 1,
  castsPerRotation: 1,
  reserveSameDaySlots: false,
  sameDaySlotCount: 0,
  sameDaySlotUnit: 'table',
} satisfies SessionWorkflowState;

const boundary = vi.hoisted(() => ({
  event: 'event' as string | null,
  timestamp: '20261008120000' as string | null,
  eventGeneration: 1,
  sessionGeneration: 1,
  persist: vi.fn(),
  applicants: vi.fn(),
  workflow: vi.fn(),
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentSessionTimestamp: () => boundary.timestamp,
  getCurrentEventConnectionGeneration: () => boundary.eventGeneration,
  getCurrentConnectionGeneration: () => boundary.sessionGeneration,
}));
vi.mock('@/lib/db/repositories/applicantRepository', () => ({
  persistApplicants: boundary.persist,
  loadApplicants: boundary.applicants,
}));
vi.mock('@/lib/db/repositories/sessionWorkflowRepository', () => ({
  getSessionWorkflowSnapshot: boundary.workflow,
}));
vi.mock('@/stores/useAppContext', () => ({ useAppContext: () => state }));
type State = Pick<
  AppContextType,
  | 'casts'
  | 'applicants'
  | 'currentWinners'
  | 'setActivePage'
  | 'setApplicants'
  | 'setCurrentWinners'
  | 'hydrateSessionWorkflow'
  | 'ensureWritableSession'
  | 'startNewImportSession'
  | 'isLotteryInputReadOnly'
  | 'hasSavedSessionResult'
  | 'resetMatching'
  | 'beginSessionUiMutation'
  | 'isCurrentSessionUiMutation'
>;
let state: State;
let uiGeneration = 1;
function users(xId = 'alice'): UserBean[] {
  return [
    {
      name: '応募者',
      x_id: xId,
      casts: ['正式名', '不明'],
      preference_mode: 'ranked',
      raw_extra: [{ key: '質問', value: '回答' }],
    },
  ];
}
beforeEach(() => {
  vi.resetAllMocks();
  boundary.event = 'event';
  boundary.timestamp = '20261008120000';
  boundary.eventGeneration = 1;
  boundary.sessionGeneration = 1;
  uiGeneration = 1;
  state = {
    casts: [{ id: 4, name: '正式名', aliases: ['別名'], is_present: true }],
    applicants: [],
    currentWinners: [],
    setActivePage: vi.fn(),
    setApplicants: vi.fn(),
    setCurrentWinners: vi.fn(),
    hydrateSessionWorkflow: vi.fn(),
    ensureWritableSession: vi.fn().mockResolvedValue(undefined),
    startNewImportSession: vi.fn().mockResolvedValue(undefined),
    isLotteryInputReadOnly: false,
    hasSavedSessionResult: false,
    resetMatching: vi.fn(),
    beginSessionUiMutation: vi.fn(() => ++uiGeneration),
    isCurrentSessionUiMutation: vi.fn((generation: number) => generation === uiGeneration),
  };
  boundary.persist.mockResolvedValue(undefined);
  boundary.applicants.mockResolvedValue([
    { ...users()[0], id: 9, casts: ['正式名', '不明'], cast_ids: [4, null] },
  ]);
  boundary.workflow.mockResolvedValue({
    state: { ...expectedWorkflow, lotteryCount: 3 },
    isLotteryResultCurrent: true,
    conditionRevision: 5,
  });
});
afterEach(cleanup);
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
function renderCommit() {
  const onAlert = vi.fn();
  const requestSessionReload = vi.fn();
  return {
    ...renderHook(() => useImportCommit({ onAlert, requestSessionReload })),
    onAlert,
    requestSessionReload,
  };
}

describe('取り込みの上書き確認・保存・画面再同期', () => {
  it('希望名を名簿の正式名とIDへ接続し、保存後の再取得値を画面へ反映する', async () => {
    const { result, onAlert, requestSessionReload } = renderCommit();
    act(() => {
      result.current.importUsers(users(), 'lottery');
    });
    await settle();
    expect(boundary.persist).toHaveBeenCalledExactlyOnceWith(
      [{ ...users()[0], casts: ['正式名', '不明'], cast_ids: [4, null] }],
      { eventName: 'event', timestamp: '20261008120000', generation: 1 },
    );
    expect(state.setApplicants).toHaveBeenCalledExactlyOnceWith([
      { ...users()[0], id: 9, casts: ['正式名', '不明'], cast_ids: [4, null] },
    ]);
    expect(state.setCurrentWinners).toHaveBeenCalledExactlyOnceWith([]);
    expect(state.hydrateSessionWorkflow).toHaveBeenCalledExactlyOnceWith({
      state: { ...expectedWorkflow, lotteryCount: 3 },
      isLotteryResultCurrent: false,
      conditionRevision: 5,
    });
    expect(state.resetMatching).toHaveBeenCalledTimes(1);
    expect(state.setActivePage).toHaveBeenCalledExactlyOnceWith('lottery');
    expect(onAlert).not.toHaveBeenCalled();
    expect(requestSessionReload).not.toHaveBeenCalled();
    expect(result.current.isMutationLoading).toBe(false);
  });

  it('React更新前の連続呼出しも保存一件に制限し、完了までbusy状態を保持する', async () => {
    const pending = deferred<void>();
    boundary.persist.mockReturnValueOnce(pending.promise);
    const { result } = renderCommit();
    act(() => {
      result.current.importUsers(users());
      result.current.importUsers(users('second'));
    });
    await settle();
    expect(boundary.persist).toHaveBeenCalledTimes(1);
    expect(result.current.isMutationLoading).toBe(true);
    expect(state.setApplicants).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve();
    });
    expect(result.current.isMutationLoading).toBe(false);
    expect(state.setActivePage).toHaveBeenCalledWith('import');
  });

  it.each(['applicants', 'winners'] as const)(
    '既存%sがある場合は確認待ちへ移り、取消しでは保存しない',
    async (existing) => {
      if (existing === 'applicants') state.applicants = users('existing');
      else state.currentWinners = users('winner');
      const { result } = renderCommit();
      act(() => {
        result.current.importUsers(users(), 'matching');
      });
      expect(result.current.pendingImport).toEqual({ users: users(), nextPage: 'matching' });
      expect(boundary.persist).not.toHaveBeenCalled();
      act(() => {
        result.current.cancelImportOverwrite();
      });
      act(() => {
        result.current.confirmImportOverwrite();
      });
      await settle();
      expect(result.current.pendingImport).toBeNull();
      expect(boundary.persist).not.toHaveBeenCalled();
      expect(state.setApplicants).not.toHaveBeenCalled();
    },
  );

  it('上書き確認の確定は予約した入力だけを保存し、二重確定を開始しない', async () => {
    state.applicants = users('existing');
    const { result } = renderCommit();
    act(() => {
      result.current.importUsers(users(), 'lottery');
    });
    act(() => {
      result.current.confirmImportOverwrite();
      result.current.confirmImportOverwrite();
    });
    await settle();
    expect(result.current.pendingImport).toBeNull();
    expect(boundary.persist).toHaveBeenCalledTimes(1);
    expect(state.setActivePage).toHaveBeenCalledWith('lottery');
  });

  it.each(['isLotteryInputReadOnly', 'hasSavedSessionResult'] as const)(
    '%sのセッションでは上書きを拒否し、既存状態を変更しない',
    async (flag) => {
      state[flag] = true;
      const { result, onAlert } = renderCommit();
      act(() => {
        result.current.importUsers(users());
      });
      await settle();
      expect(onAlert).toHaveBeenCalledExactlyOnceWith(
        expectedMessage('AppContainer.sessionReadOnly'),
      );
      expect(result.current.pendingImport).toBeNull();
      expect(state.ensureWritableSession).not.toHaveBeenCalled();
      expect(boundary.persist).not.toHaveBeenCalled();
    },
  );

  it.each([[''], ['@Alice', 'ALICE']])(
    '本人識別に問題がある入力%sは保存しても抽選画面へ進めない',
    async (...xIds) => {
      const input = xIds.flatMap((xId) => users(xId));
      const { result } = renderCommit();
      act(() => {
        result.current.importUsers(input, 'lottery');
      });
      await settle();
      expect(boundary.persist).toHaveBeenCalledTimes(1);
      expect(state.setActivePage).toHaveBeenCalledExactlyOnceWith('import');
    },
  );

  it('新規取り込みは旧セッションの上書き処理を呼ばず、本人識別問題があれば修正画面へ戻す', async () => {
    state.hasSavedSessionResult = true;
    const { result } = renderCommit();
    act(() => {
      result.current.importNewUsers(users(), 'matching');
    });
    await settle();
    expect(state.startNewImportSession).toHaveBeenCalledExactlyOnceWith([
      { ...users()[0], casts: ['正式名', '不明'], cast_ids: [4, null] },
    ]);
    expect(state.ensureWritableSession).not.toHaveBeenCalled();
    expect(boundary.persist).not.toHaveBeenCalled();
    expect(state.setCurrentWinners).toHaveBeenCalledWith([]);
    expect(state.resetMatching).toHaveBeenCalledTimes(1);
    expect(state.setActivePage).toHaveBeenCalledWith('matching');

    act(() => {
      result.current.importNewUsers(users('invalid/id'), 'lottery');
    });
    await settle();
    expect(state.setActivePage).toHaveBeenLastCalledWith('import');
  });

  it('別名義は検索用であり、希望判定で正式名へ自動変換しない', async () => {
    const input = [{ ...users()[0], casts: ['別名'] }];
    const { result } = renderCommit();
    act(() => {
      result.current.importUsers(input);
    });
    await settle();
    expect(boundary.persist).toHaveBeenCalledExactlyOnceWith([{ ...input[0], cast_ids: [null] }], {
      eventName: 'event',
      timestamp: '20261008120000',
      generation: 1,
    });
  });

  it.each(['write', 'new-session'] as const)(
    '%sの失敗は既存画面状態を維持し、再試行可能な通知を残す',
    async (stage) => {
      if (stage === 'write') boundary.persist.mockRejectedValueOnce(new Error('保存不能'));
      else vi.mocked(state.startNewImportSession).mockRejectedValueOnce(new Error('新規不能'));
      const { result, onAlert } = renderCommit();
      act(() => {
        if (stage === 'new-session') result.current.importNewUsers(users());
        else result.current.importUsers(users());
      });
      await settle();
      expect(onAlert).toHaveBeenCalledExactlyOnceWith(expectedMessage('AppContainer.importFailed'));
      expect(state.setApplicants).not.toHaveBeenCalled();
      expect(state.setCurrentWinners).not.toHaveBeenCalled();
      expect(state.resetMatching).not.toHaveBeenCalled();
      expect(state.setActivePage).not.toHaveBeenCalled();
      expect(result.current.isMutationLoading).toBe(false);
      act(() => {
        if (stage === 'new-session') result.current.importNewUsers(users());
        else result.current.importUsers(users());
      });
      await settle();
      expect(state.setActivePage).toHaveBeenCalledWith('import');
    },
  );

  it('保存後の再読込失敗は旧cacheを無効にし、保存失敗と異なる通知を返す', async () => {
    boundary.applicants.mockRejectedValueOnce(new Error('再読込不能'));
    const { result, onAlert, requestSessionReload } = renderCommit();
    act(() => {
      result.current.importUsers(users());
    });
    await settle();
    expect(boundary.persist).toHaveBeenCalledTimes(1);
    expect(state.setApplicants).toHaveBeenCalledExactlyOnceWith([]);
    expect(state.setCurrentWinners).toHaveBeenCalledWith([]);
    expect(state.resetMatching).toHaveBeenCalledTimes(1);
    expect(state.hydrateSessionWorkflow).toHaveBeenCalledExactlyOnceWith({
      state: { ...expectedWorkflow },
      isLotteryResultCurrent: false,
    });
    expect(requestSessionReload).toHaveBeenCalledTimes(1);
    expect(onAlert).toHaveBeenCalledExactlyOnceWith(
      expectedMessage('AppContainer.savedButRefreshFailed'),
    );
    expect(state.setActivePage).not.toHaveBeenCalled();
  });

  it('失敗回復中のセッションは新規保存を始めず、回復待ちを通知する', async () => {
    const pending = deferred<void>();
    const recovery = runAsSessionRecovery(getRequiredSessionContext(), () => pending.promise);
    const { result, onAlert } = renderCommit();
    act(() => {
      result.current.importUsers(users());
    });
    await settle();
    expect(boundary.persist).not.toHaveBeenCalled();
    expect(onAlert).toHaveBeenCalledExactlyOnceWith(
      expectedMessage('AppContainer.saveStatePending'),
    );
    expect(result.current.isMutationLoading).toBe(false);
    await act(async () => {
      pending.resolve();
      await recovery;
    });
  });

  it.each(['connection', 'event-write'] as const)(
    '保存後および再取得中の%s変更では古い再読込を採用せず必要時に再読込を要求する',
    async (change) => {
      const pending = deferred<void>();
      boundary.persist.mockReturnValueOnce(pending.promise);
      const { result, requestSessionReload, unmount } = renderCommit();
      act(() => {
        result.current.importUsers(users());
      });
      await settle();
      const otherWrite = deferred<void>();
      let queued = Promise.resolve();
      if (change === 'connection') boundary.sessionGeneration += 1;
      else {
        queued = enqueueEventWrite('event', () => otherWrite.promise);
        await settle();
      }
      await act(async () => {
        pending.resolve();
      });
      expect(boundary.applicants).not.toHaveBeenCalled();
      expect(state.setApplicants).not.toHaveBeenCalled();
      expect(requestSessionReload).toHaveBeenCalledTimes(change === 'connection' ? 0 : 1);
      await act(async () => {
        otherWrite.resolve();
        await queued;
      });
      unmount();

      const readPending = deferred<UserBean[]>();
      boundary.applicants.mockReturnValueOnce(readPending.promise);
      const second = renderCommit();
      act(() => {
        second.result.current.importUsers(users());
      });
      await settle();
      if (change === 'connection') boundary.sessionGeneration += 1;
      else
        await act(async () => {
          await enqueueEventWrite('event', async () => {});
        });
      await act(async () => {
        readPending.resolve(users('stale'));
      });
      expect(state.setApplicants).not.toHaveBeenCalled();
      expect(second.requestSessionReload).toHaveBeenCalledTimes(change === 'connection' ? 0 : 1);
    },
  );
});

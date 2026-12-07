// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { persistSessionWorkflowState } from '@/lib/db/repositories/sessionWorkflowRepository';
import type { UserBean } from '@/types/entities';
import type { SessionWorkflowState } from '@/types/sessionWorkflow';
import { useApplicantDisplayColumns } from './useApplicantDisplayColumns';
import { useMatchingContextState } from './useMatchingContextState';
import { useSessionWorkflowState } from './useSessionWorkflowState';

// 条件の既定値を本体objectから独立して固定し、初期化とresetの誤変更を検知する。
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

vi.mock('@/lib/db/repositories/sessionWorkflowRepository', () => ({
  persistSessionWorkflowState: vi.fn(),
}));
beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  vi.mocked(persistSessionWorkflowState).mockResolvedValue(undefined);
});
afterEach(cleanup);
function deferred() {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function options() {
  return { setCurrentWinners: vi.fn(), setIsLotteryResultCurrent: vi.fn(), resetMatching: vi.fn() };
}

describe('共有Contextの状態hook', () => {
  it('結果patchとキャスト改名は同じIDだけを更新し、resetは端末設定を維持する', async () => {
    const { result } = renderHook(useMatchingContextState);
    act(() => {
      result.current.setMatchingSettings({ caution: { candidateThreshold: 4, cautionUsers: [] } });
    });
    const cast = { id: 1, name: '旧名', is_present: true };
    const map = new Map([
      [
        'user',
        [{ cast, rank: 1, rotationIndex: 0, score: 50, isNGWarning: false, ngReason: null }],
      ],
    ]);
    act(() => {
      result.current.updateMatchingResult({ result: map, isLocked: true, isSaved: true });
      result.current.updateMatchingCastName(1, '新名');
    });
    expect(result.current.matchingResultState.result?.get('user')?.[0].cast.name).toBe('新名');
    expect(map.get('user')?.[0].cast.name).toBe('旧名');
    act(() => {
      result.current.resetMatching();
    });
    expect(result.current.matchingResultState).toEqual({
      result: null,
      tableSlots: undefined,
      error: null,
      isLocked: false,
      scoreSummary: null,
      isSaved: false,
    });
    expect(result.current.matchingSettings.caution.candidateThreshold).toBe(4);
    act(() => {
      result.current.setMatchingSettings((state) => ({
        ...state,
        caution: { ...state.caution, candidateThreshold: 5 },
      }));
      result.current.updateMatchingCastName(999, '対象外');
    });
    expect(result.current.matchingSettings.caution.candidateThreshold).toBe(5);
    expect(result.current.matchingResultState.result).toBeNull();
  });

  it('workflowの同値更新は保存せず、成功した変更だけが抽選とマッチングを無効にする', async () => {
    const input = options();
    const { result } = renderHook(() => useSessionWorkflowState(input));
    expect(result.current.sessionWorkflow).toEqual(expectedWorkflow);
    await act(async () => {
      await result.current.updateSessionWorkflow({ ...expectedWorkflow });
    });
    expect(persistSessionWorkflowState).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.updateSessionWorkflow({ rotationCount: 3 });
    });
    expect(result.current.sessionWorkflow.rotationCount).toBe(3);
    expect(persistSessionWorkflowState).toHaveBeenCalledWith({
      ...expectedWorkflow,
      rotationCount: 3,
    });
    expect(input.setIsLotteryResultCurrent).toHaveBeenCalledWith(false);
    expect(input.resetMatching).toHaveBeenCalledTimes(1);
    let generation = 0;
    act(() => {
      generation = result.current.beginSessionUiMutation();
    });
    expect(result.current.getSessionUiMutationGeneration()).toBe(generation);
    expect(result.current.isCurrentSessionUiMutation(generation)).toBe(true);
    act(() => {
      result.current.beginSessionUiMutation();
      result.current.clearSessionWorkflowState();
    });
    expect(result.current.isCurrentSessionUiMutation(generation)).toBe(false);
    expect(result.current.sessionWorkflow).toEqual(expectedWorkflow);
    expect(input.setCurrentWinners).toHaveBeenCalledWith([]);
  });

  it('保存失敗は最後の成功値へ戻し、同期例外でも下書きを残さない', async () => {
    const input = options();
    const { result } = renderHook(() => useSessionWorkflowState(input));
    await act(async () => {
      await result.current.updateSessionWorkflow({ rotationCount: 3 });
    });
    vi.mocked(persistSessionWorkflowState).mockRejectedValueOnce(new Error('保存失敗'));
    await act(async () => {
      await expect(result.current.updateSessionWorkflow({ rotationCount: 4 })).rejects.toThrow(
        '保存失敗',
      );
    });
    expect(result.current.sessionWorkflow.rotationCount).toBe(3);
    vi.mocked(persistSessionWorkflowState).mockImplementationOnce(() => {
      throw new Error('同期失敗');
    });
    await act(async () => {
      await expect(result.current.updateSessionWorkflow({ rotationCount: 5 })).rejects.toThrow(
        '同期失敗',
      );
    });
    expect(result.current.sessionWorkflow.rotationCount).toBe(3);
    expect(input.resetMatching).toHaveBeenCalledTimes(1);
  });

  it('古い失敗は新しい編集を上書きせず、再読込後の完了は旧条件を採用しない', async () => {
    const first = deferred();
    const second = deferred();
    vi.mocked(persistSessionWorkflowState)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const input = options();
    const { result } = renderHook(() => useSessionWorkflowState(input));
    let old = Promise.resolve();
    let latest = Promise.resolve();
    act(() => {
      old = result.current.updateSessionWorkflow({ rotationCount: 3 });
      latest = result.current.updateSessionWorkflow({ rotationCount: 4 });
    });
    await act(async () => {
      first.reject(new Error('旧保存失敗'));
      await expect(old).rejects.toThrow('旧保存失敗');
    });
    expect(result.current.sessionWorkflow.rotationCount).toBe(4);
    act(() => {
      result.current.hydrateSessionWorkflow({
        state: { ...expectedWorkflow, rotationCount: 7 },
        isLotteryResultCurrent: true,
      });
    });
    await act(async () => {
      second.resolve();
      await latest;
    });
    expect(result.current.sessionWorkflow.rotationCount).toBe(7);
    expect(input.setIsLotteryResultCurrent).toHaveBeenCalledTimes(1);
    expect(input.setIsLotteryResultCurrent).toHaveBeenCalledWith(true);
    expect(input.resetMatching).not.toHaveBeenCalled();
  });

  it('表示列はschemaごとに選択を保存し、異なるschemaや空一覧へ誤適用しない', async () => {
    const applicant: UserBean = {
      name: '応募者',
      x_id: 'alice',
      casts: [],
      preference_mode: 'ranked',
      raw_extra: [{ key: '補足', value: 'A' }],
    };
    const { result, rerender } = renderHook(({ users }) => useApplicantDisplayColumns(users), {
      initialProps: { users: [applicant] },
    });
    await act(async () => {
      expect(
        await result.current.setSelectedApplicantDisplayColumnIds([
          'raw_extra:0',
          'missing',
          'raw_extra:0',
        ]),
      ).toBe(true);
    });
    expect(result.current.selectedApplicantDisplayColumnIds).toEqual(['raw_extra:0']);
    expect(result.current.selectedApplicantDisplayColumns.map((column) => column.id)).toEqual([
      'raw_extra:0',
    ]);
    rerender({ users: [{ ...applicant, raw_extra: [{ key: '別項目', value: 'B' }] }] });
    expect(result.current.selectedApplicantDisplayColumnIds).toEqual([]);
    rerender({ users: [applicant] });
    expect(result.current.selectedApplicantDisplayColumnIds).toEqual(['raw_extra:0']);
    rerender({ users: [] });
    await act(async () => {
      expect(await result.current.setSelectedApplicantDisplayColumnIds(['raw_extra:0'])).toBe(
        false,
      );
    });
    expect(result.current.selectedApplicantDisplayColumns).toEqual([]);
  });
});

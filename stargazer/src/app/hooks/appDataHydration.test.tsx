// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadApplicants } from '@/lib/db/repositories/applicantRepository';
import { getAllCasts } from '@/lib/db/repositories/castRepository';
import { getAllCautionUsers } from '@/lib/db/repositories/cautionUserRepository';
import * as context from '@/lib/db/repositories/commandContext';
import { getLotteryResults } from '@/lib/db/repositories/lotteryRepository';
import { getSessionWorkflowSnapshot } from '@/lib/db/repositories/sessionWorkflowRepository';
import { getEventCautionThreshold } from '@/lib/matchingSettingsStorage';
import type { AppContextType } from '@/stores/AppContext';
import { useAppContext } from '@/stores/useAppContext';
import type { SessionWorkflowState } from '@/types/sessionWorkflow';
import { useAppDataHydration } from './useAppDataHydration';

// 保存前後の条件とcache初期化を、本体の既定objectから独立して照合する。
const expectedWorkflow = { matchingTypeCode: 'M001', lotteryCount: 1, rotationCount: 2, totalTables: 15, usersPerTable: 1, castsPerRotation: 1, reserveSameDaySlots: false, sameDaySlotCount: 0, sameDaySlotUnit: 'table' } satisfies SessionWorkflowState;

vi.mock('@/stores/useAppContext', () => ({ useAppContext: vi.fn() }));
vi.mock('@/lib/db/repositories/castRepository', () => ({ getAllCasts: vi.fn() }));
vi.mock('@/lib/db/repositories/cautionUserRepository', () => ({ getAllCautionUsers: vi.fn() }));
vi.mock('@/lib/db/repositories/lotteryRepository', () => ({ getLotteryResults: vi.fn() }));
vi.mock('@/lib/db/repositories/sessionWorkflowRepository', () => ({ getSessionWorkflowSnapshot: vi.fn() }));
vi.mock('@/lib/db/repositories/applicantRepository', () => ({ loadApplicants: vi.fn() }));
vi.mock('@/lib/matchingSettingsStorage', () => ({ DEFAULT_CAUTION_THRESHOLD: 2, getEventCautionThreshold: vi.fn() }));
vi.mock('@/lib/db/repositories/commandContext', () => ({ captureSessionWriteActivity: vi.fn(), getRequiredEventContext: vi.fn(), getRequiredSessionContext: vi.fn(), isCurrentEventContext: vi.fn(), isCurrentSessionContext: vi.fn(), isSessionWriteActivityUnchanged: vi.fn(), waitForEventWritesToSettle: vi.fn(), waitForSessionWritesToSettle: vi.fn() }));
type State = Pick<AppContextType, 'setCasts' | 'setApplicants' | 'setCurrentWinners' | 'hydrateSessionWorkflow' | 'isDbReady' | 'currentEventName' | 'currentSessionTimestamp' | 'sessionReloadGeneration' | 'setMatchingSettings' | 'getSessionUiMutationGeneration' | 'isCurrentSessionUiMutation'>;
let state: State;
const applicants = [{ id: 1, name: '応募者', x_id: 'alice', casts: [], preference_mode: 'ranked' as const, raw_extra: [] }];
beforeEach(() => {
  vi.resetAllMocks();
  state = { setCasts: vi.fn(), setApplicants: vi.fn(), setCurrentWinners: vi.fn(), hydrateSessionWorkflow: vi.fn(), isDbReady: true, currentEventName: 'event', currentSessionTimestamp: 'session', sessionReloadGeneration: 0, setMatchingSettings: vi.fn(), getSessionUiMutationGeneration: vi.fn().mockReturnValue(1), isCurrentSessionUiMutation: vi.fn().mockReturnValue(true) };
  vi.mocked(useAppContext).mockImplementation(() => state as AppContextType);
  vi.mocked(context.getRequiredEventContext).mockReturnValue({ eventName: 'event', generation: 1 });
  vi.mocked(context.getRequiredSessionContext).mockReturnValue({ eventName: 'event', timestamp: 'session', generation: 1 });
  vi.mocked(context.isCurrentEventContext).mockReturnValue(true);
  vi.mocked(context.isCurrentSessionContext).mockReturnValue(true);
  vi.mocked(context.isSessionWriteActivityUnchanged).mockReturnValue(true);
  vi.mocked(context.captureSessionWriteActivity).mockReturnValue({ eventVersion: 0, sessionVersion: 0 });
  vi.mocked(context.waitForEventWritesToSettle).mockResolvedValue(undefined);
  vi.mocked(context.waitForSessionWritesToSettle).mockResolvedValue(undefined);
  vi.mocked(getAllCasts).mockResolvedValue([{ id: 1, name: 'A', is_present: true }]);
  vi.mocked(getAllCautionUsers).mockResolvedValue([{ username: '要注意', accountId: 'bob', notes: 'メモ' }]);
  vi.mocked(getEventCautionThreshold).mockResolvedValue(4);
  vi.mocked(loadApplicants).mockResolvedValue(applicants);
  vi.mocked(getLotteryResults).mockResolvedValue([{ x_id: 'alice', is_guaranteed: 1 }]);
  vi.mocked(getSessionWorkflowSnapshot).mockResolvedValue({ state: { ...expectedWorkflow, rotationCount: 3 }, isLotteryResultCurrent: true, conditionRevision: 1 });
});
afterEach(cleanup);

describe('useAppDataHydration', () => {
  it('DB接続前には読まず、イベントとセッションがない場合は古い表示cacheを消す', async () => {
    state.isDbReady = false;
    const { result, rerender } = renderHook(useAppDataHydration);
    expect(result.current).toMatchObject({ isSharedDataLoading: true, isSessionDataLoading: true, dataLoadError: null });
    expect(getAllCasts).not.toHaveBeenCalled();
    state = { ...state, isDbReady: true, currentEventName: null, currentSessionTimestamp: null };
    rerender();
    expect(result.current).toMatchObject({ isSharedDataLoading: false, isSessionDataLoading: false, dataLoadError: null });
    expect(state.setCasts).toHaveBeenCalledWith([]);
    expect(state.setApplicants).toHaveBeenCalledWith([]);
    expect(state.setCurrentWinners).toHaveBeenCalledWith([]);
    expect(state.hydrateSessionWorkflow).toHaveBeenCalledWith({ state: expectedWorkflow, isLotteryResultCurrent: false });
    const update = vi.mocked(state.setMatchingSettings).mock.calls[0][0];
    if (typeof update !== 'function') throw new Error('設定の更新関数がありません');
    expect(update({ caution: { candidateThreshold: 9, cautionUsers: [] } }).caution).toEqual({ candidateThreshold: 2, cautionUsers: [] });
  });

  it('先行書込みを待ち、当選順と確定枠を復元して実際のsnapshotを渡す', async () => {
    const { result } = renderHook(useAppDataHydration);
    await waitFor(() => { expect(result.current.isSessionDataLoading).toBe(false); });
    expect(result.current.isSharedDataLoading).toBe(false);
    expect(state.setCasts).toHaveBeenCalledWith([{ id: 1, name: 'A', is_present: true }]);
    expect(state.setApplicants).toHaveBeenCalledWith(applicants);
    expect(state.setCurrentWinners).toHaveBeenCalledWith([{ ...applicants[0], is_guaranteed: true }]);
    expect(state.hydrateSessionWorkflow).toHaveBeenCalledWith({ state: { ...expectedWorkflow, rotationCount: 3 }, isLotteryResultCurrent: true, conditionRevision: 1 });
    const update = vi.mocked(state.setMatchingSettings).mock.calls[0][0];
    if (typeof update !== 'function') throw new Error('設定の更新関数がありません');
    expect(update({ caution: { candidateThreshold: 2, cautionUsers: [] } }).caution).toEqual({ candidateThreshold: 4, cautionUsers: [{ username: '要注意', accountId: 'bob', notes: 'メモ' }] });
    act(() => { result.current.requestSessionReload(); });
    await waitFor(() => { expect(loadApplicants).toHaveBeenCalledTimes(2); });
  });

  it.each(['shared', 'session'] as const)('%sの取得失敗を区別し、retryで取得し直す', async (scope) => {
    if (scope === 'shared') vi.mocked(getAllCasts).mockRejectedValueOnce(new Error('読込失敗'));
    else vi.mocked(loadApplicants).mockRejectedValueOnce(new Error('読込失敗'));
    const { result } = renderHook(useAppDataHydration);
    await waitFor(() => { expect(result.current.dataLoadError).toBe(scope); });
    act(() => { result.current.retryDataLoad(); });
    await waitFor(() => { expect(result.current.isSessionDataLoading).toBe(false); });
    await waitFor(() => { expect(result.current.isSharedDataLoading).toBe(false); });
    expect(result.current.dataLoadError).toBeNull();
    expect(getAllCasts).toHaveBeenCalledTimes(2);
    expect(loadApplicants).toHaveBeenCalledTimes(2);
  });

  it('両方のcontextが未接続ならsessionエラーを優先し、repositoryへ不正な要求を出さない', () => {
    vi.mocked(context.getRequiredEventContext).mockImplementation(() => { throw new Error('未接続'); });
    vi.mocked(context.getRequiredSessionContext).mockImplementation(() => { throw new Error('未接続'); });
    const { result } = renderHook(useAppDataHydration);
    expect(result.current.dataLoadError).toBe('session');
    expect(getAllCasts).not.toHaveBeenCalled();
    expect(loadApplicants).not.toHaveBeenCalled();
  });

  it('UI世代と書込み世代が変わった場合は読込をやり直し、確定前のsnapshotを採用しない', async () => {
    vi.mocked(state.isCurrentSessionUiMutation).mockReturnValueOnce(false).mockReturnValue(true);
    vi.mocked(context.isSessionWriteActivityUnchanged).mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValueOnce(false).mockReturnValue(true);
    const { result } = renderHook(useAppDataHydration);
    await waitFor(() => { expect(result.current.isSessionDataLoading).toBe(false); });
    expect(loadApplicants).toHaveBeenCalledTimes(2);
    expect(state.setApplicants).toHaveBeenCalledTimes(1);
    expect(state.setCurrentWinners).toHaveBeenCalledTimes(1);
  });

  it('unmount後に完了した共有・セッション読込を画面へ適用しない', async () => {
    let finish: () => void = () => {};
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(context.waitForEventWritesToSettle).mockReturnValue(pending);
    const { unmount } = renderHook(useAppDataHydration);
    unmount();
    await act(async () => { finish(); await pending; });
    expect(getAllCasts).not.toHaveBeenCalled();
    expect(loadApplicants).not.toHaveBeenCalled();
    expect(state.setApplicants).not.toHaveBeenCalled();
  });
});

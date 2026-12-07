// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createContext, useContext, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/config/constants';
import {
  enqueueEventWrite,
  enqueueSessionWrite,
  getRequiredSessionContext,
  isSessionRecoveryActive,
  runAsSessionRecovery,
} from '@/lib/db/repositories/commandContext';
import type { AppContextType } from '@/stores/AppContext';
import { useApplicantDisplayColumns } from '@/stores/useApplicantDisplayColumns';
import { useSessionWorkflowState } from '@/stores/useSessionWorkflowState';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import {
  DEFAULT_SESSION_WORKFLOW_STATE,
  type SessionWorkflowState,
} from '@/types/sessionWorkflow';
import { LotteryPage } from './LotteryPage';

const boundary = vi.hoisted(() => ({
  event: 'event' as string | null,
  session: 'session' as string | null,
  generation: 1,
  readOnly: false,
  saved: false,
  current: false,
  winners: [] as UserBean[],
  applicants: [] as UserBean[],
  initialWorkflow: {} as SessionWorkflowState,
  native: vi.fn(),
  read: vi.fn(),
  reset: vi.fn(),
  markSaved: vi.fn(),
}));
const READ_COMMANDS = new Set(['load_applicants', 'get_lottery_results', 'get_session_workflow_row']);
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) =>
    READ_COMMANDS.has(command) ? boundary.read(command, args) : boundary.native(command, args),
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentEventConnectionGeneration: () => boundary.generation,
  getCurrentSessionTimestamp: () => boundary.session,
  getCurrentConnectionGeneration: () => boundary.generation,
}));
type LotteryFixtureState = Pick<
  AppContextType,
  | 'applicants'
  | 'setApplicants'
  | 'casts'
  | 'currentWinners'
  | 'setCurrentWinners'
  | 'isLotteryResultCurrent'
  | 'setIsLotteryResultCurrent'
  | 'resetMatching'
  | 'sessionWorkflow'
  | 'updateSessionWorkflow'
  | 'hydrateSessionWorkflow'
  | 'currentSessionTimestamp'
  | 'isLotteryInputReadOnly'
  | 'hasSavedSessionResult'
  | 'markCurrentSessionResultSaved'
  | 'beginSessionUiMutation'
  | 'getSessionUiMutationGeneration'
  | 'isCurrentSessionUiMutation'
  | 'applicantDisplayColumns'
  | 'selectedApplicantDisplayColumnIds'
  | 'selectedApplicantDisplayColumns'
  | 'setSelectedApplicantDisplayColumnIds'
>;
const FixtureContext = createContext<LotteryFixtureState | null>(null);
let state: LotteryFixtureState;
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const context = useContext(FixtureContext);
    if (context === null) throw new Error('抽選fixtureのContextがありません');
    return context;
  },
}));
function makeApplicants(): UserBean[] {
  return [
    {
      id: 1,
      name: 'Alice',
      x_id: 'alice',
      casts: ['Alpha'],
      cast_ids: [1],
      preference_mode: 'ranked',
      is_guaranteed: true,
      raw_extra: [{ key: '追加情報', value: '共有する値' }],
    },
    {
      id: 2,
      name: 'Bob',
      x_id: 'bob',
      casts: [],
      cast_ids: [],
      preference_mode: 'flat',
      raw_extra: [{ key: '追加情報', value: '' }],
    },
    {
      id: 3,
      name: 'Carol',
      x_id: 'carol',
      casts: ['Beta'],
      cast_ids: [2],
      preference_mode: 'ranked',
      raw_extra: [{ key: '追加情報', value: '別の値' }],
    },
  ];
}
function makeCasts(): CastBean[] {
  return [
    { id: 1, name: 'Alpha', is_present: true, ng_entries: [{ accountId: 'alice' }] },
    { id: 2, name: 'Beta', is_present: true, ng_entries: [{ accountId: 'alice' }] },
  ];
}
function workflowRow() {
  return {
    matching_type_code: boundary.initialWorkflow.matchingTypeCode,
    lottery_count: boundary.initialWorkflow.lotteryCount,
    rotation_count: boundary.initialWorkflow.rotationCount,
    total_tables: boundary.initialWorkflow.totalTables,
    users_per_table: boundary.initialWorkflow.usersPerTable,
    casts_per_rotation: boundary.initialWorkflow.castsPerRotation,
    reserve_same_day_slots: boundary.initialWorkflow.reserveSameDaySlots ? 1 : 0,
    same_day_slot_count: boundary.initialWorkflow.sameDaySlotCount,
    same_day_slot_unit: boundary.initialWorkflow.sameDaySlotUnit,
    condition_revision: 7,
    is_lottery_result_current: 1,
  };
}
function applicantsPayload() {
  return {
    shared_casts: makeCasts().map(({ id, name }) => ({ id, name })),
    applicants: makeApplicants().map((user) => ({
      id: user.id,
      name: user.name,
      x_id: user.x_id,
      preference_mode: user.preference_mode,
      is_guaranteed: user.is_guaranteed ? 1 : 0,
      vrc_url: null,
    })),
    cast_prefs: [{ applicant_id: 1, preference_order: 0, cast_name: 'Alpha', cast_id: 1 }],
    extras: [{ applicant_id: 1, field_key: '追加情報', field_value: '保存された追加値' }],
  };
}
function readCommand(command: string) {
  if (command === 'get_session_workflow_row') return workflowRow();
  if (command === 'get_lottery_results') return [{ x_id: 'alice', is_guaranteed: 1 }];
  if (command === 'load_applicants') return applicantsPayload();
  throw new Error(`未登録のfixture read command: ${command}`);
}
// 実際のworkflow・表示列hook、repository、書込みqueueを共有し、native I/Oだけを置き換える。
function Harness({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [applicants, setApplicants] = useState(() => structuredClone(boundary.applicants));
  const [currentWinners, setCurrentWinners] = useState(() => structuredClone(boundary.winners));
  const [isLotteryResultCurrent, setIsLotteryResultCurrent] = useState(boundary.current);
  const [hasSavedSessionResult, setSaved] = useState(boundary.saved);
  const workflow = useSessionWorkflowState({
    setCurrentWinners,
    setIsLotteryResultCurrent,
    resetMatching: boundary.reset,
  });
  const columns = useApplicantDisplayColumns(applicants);
  useEffect(() => {
    workflow.hydrateSessionWorkflow({
      state: boundary.initialWorkflow,
      isLotteryResultCurrent: boundary.current,
    });
  }, []);
  state = {
    applicants,
    setApplicants,
    casts: makeCasts(),
    currentWinners,
    setCurrentWinners,
    isLotteryResultCurrent,
    setIsLotteryResultCurrent,
    resetMatching: boundary.reset,
    ...workflow,
    ...columns,
    currentSessionTimestamp: boundary.session,
    isLotteryInputReadOnly: boundary.readOnly,
    hasSavedSessionResult,
    markCurrentSessionResultSaved: () => {
      boundary.markSaved();
      setSaved(true);
    },
  };
  return (
    <FixtureContext.Provider value={state}>
      <LotteryPage onBusyChange={onBusyChange} />
    </FixtureContext.Provider>
  );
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
function holdCommand<T>(name: string, pending: ReturnType<typeof deferred<T>>) {
  let held = false;
  boundary.native.mockImplementation((command: string) => {
    if (command === name && !held) {
      held = true;
      return pending.promise;
    }
    return Promise.resolve(command === 'save_lottery_result_atomic' ? 31 : undefined);
  });
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function run() {
  click('LotteryValidationPanel.defaultRunLabel');
}
function save() {
  click('LotteryPage.saveResult');
}
function openGuarantees() {
  click(
    state.applicants.some((user) => user.is_guaranteed)
      ? 'LotteryPage.reviewGuaranteedWinners'
      : 'LotteryPage.selectGuaranteedWinners',
  );
}
function winnerRow(name: string) {
  return screen.getByRole('row', { name: new RegExp(name) });
}
let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  boundary.event = 'event';
  boundary.session = 'session';
  boundary.generation = 1;
  boundary.readOnly = false;
  boundary.saved = false;
  boundary.current = false;
  boundary.winners = [];
  boundary.applicants = makeApplicants();
  boundary.initialWorkflow = {
    ...DEFAULT_SESSION_WORKFLOW_STATE,
    matchingTypeCode: 'M000',
    rotationCount: 1,
    totalTables: 2,
  };
  boundary.native.mockImplementation(async (command: string) =>
    command === 'save_lottery_result_atomic' ? 31 : undefined,
  );
  boundary.read.mockImplementation(async (command: string) => readCommand(command));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-08T12:00:00+09:00'));
  restoreDom = installDomInteractionBoundary();
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('抽選画面の操作・現行条件保存・明示保存', () => {
  it('確定当選者カードは人数だけを表示し、氏名とX IDは選択ダイアログへ限定する', async () => {
    render(<Harness />);
    expect(
      screen.getByText(
        expectedMessage('LotteryPage.guaranteedWinnerRegisteredCount', { count: 1 }),
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Alice')).toBeNull();
    expect(button('LotteryPage.saveResult')).toHaveProperty('disabled', true);
    openGuarantees();
    expect(screen.getByRole('dialog').textContent).toContain('Alice');
    expect(screen.getByRole('dialog').textContent).toContain('@alice');
    click('common.close');
    expect(screen.queryByRole('dialog')).toBeNull();
    await settle();
  });

  it('確定者を含む結果を先行表示し、条件revisionと実際のcommand payloadを一致させる', async () => {
    const pending = deferred();
    holdCommand('replace_lottery_results_atomic', pending);
    render(<Harness />);
    run();
    await settle();
    expect(state.currentWinners).toHaveLength(2);
    expect(state.currentWinners[0]).toMatchObject({ x_id: 'alice', is_guaranteed: true });
    expect(new Set(state.currentWinners.map((user) => user.x_id)).size).toBe(2);
    expect(state.isLotteryResultCurrent).toBe(false);
    expect(button('LotteryPage.saveResult')).toHaveProperty('disabled', true);
    const payload = calls('replace_lottery_results_atomic')[0][1];
    expect(payload).toMatchObject({
      eventName: 'event',
      timestamp: 'session',
      expectedConditionRevision: 7,
    });
    expect(payload.rows).toEqual([
      { x_id: 'alice', is_guaranteed: true },
      { x_id: expect.stringMatching(/^(bob|carol)$/), is_guaranteed: false },
    ]);
    await act(async () => {
      pending.resolve();
    });
    expect(state.isLotteryResultCurrent).toBe(true);
    expect(button('LotteryPage.saveResult')).toHaveProperty('disabled', false);
    expect(boundary.reset).toHaveBeenCalledTimes(2);
    expect(winnerRow('Alice').textContent).toContain(
      expectedMessage('LotteryPage.guaranteedWinnerType'),
    );
    expect(
      screen.getByRole('note', {
        name: expectedMessage('NgCastResultCell.castNamesAriaLabel', {
          names: `Alpha${expectedMessage('NgCastResultCell.nameSeparator')}Beta`,
        }),
      }),
    ).toBeTruthy();
  });

  it('抽選済みの結果は上書き確認を経て再抽選し、取消しでは結果を維持する', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    render(<Harness />);
    run();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('LotteryPage.replaceResultTitle'),
    );
    click('common.cancel');
    expect(calls('replace_lottery_results_atomic')).toHaveLength(0);
    expect(state.currentWinners).toHaveLength(1);
    run();
    click('LotteryPage.replaceResultConfirm');
    await settle();
    expect(calls('replace_lottery_results_atomic')).toHaveLength(1);
    expect(state.currentWinners).toHaveLength(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['read-only', 'saved', 'no-session'] as const)(
    '%sでは抽選commandと明示保存commandを呼ばない',
    async (kind) => {
      boundary.readOnly = kind === 'read-only';
      boundary.saved = kind === 'saved';
      if (kind === 'no-session') boundary.session = null;
      render(<Harness />);
      run();
      await settle();
      expect(calls('replace_lottery_results_atomic')).toHaveLength(0);
      expect(calls('save_lottery_result_atomic')).toHaveLength(0);
      expect(state.currentWinners).toEqual([]);
    },
  );

  it('候補人数不足のvalidationは実行ボタンを無効化し、抽選を開始しない', async () => {
    boundary.initialWorkflow.lotteryCount = 5;
    render(<Harness />);
    expect(button('LotteryValidationPanel.defaultRunLabel')).toHaveProperty('disabled', true);
    run();
    await settle();
    expect(boundary.native).not.toHaveBeenCalled();
  });

  it('方式別の条件・当日枠の最低値・計数単位を、実際のworkflow保存payloadへ接続する', async () => {
    render(<Harness />);
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('matchingTypeCodes.groupMatching') }),
    );
    await settle();
    for (const key of [
      'LotteryPage.rotationCount',
      'LotteryPage.totalTables',
      'LotteryPage.guestsPerTable',
      'LotteryPage.castsPerRotation',
    ])
      fireEvent.keyDown(screen.getByRole('spinbutton', { name: expectedMessage(key) }), {
        key: 'ArrowUp',
      });
    await settle();
    fireEvent.click(
      screen.getByRole('switch', { name: expectedMessage('LotteryPage.reserveSameDaySlots') }),
    );
    await settle();
    expect(state.sessionWorkflow.sameDaySlotCount).toBe(1);
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('LotteryPage.sameDaySlotUnitPerson') }),
    );
    fireEvent.keyDown(
      screen.getByRole('spinbutton', { name: expectedMessage('LotteryPage.sameDayPersonCount') }),
      { key: 'ArrowUp' },
    );
    await settle();
    expect(state.sessionWorkflow).toMatchObject({
      matchingTypeCode: 'M003',
      rotationCount: 2,
      totalTables: 3,
      usersPerTable: 2,
      castsPerRotation: 2,
      reserveSameDaySlots: true,
      sameDaySlotCount: 2,
      sameDaySlotUnit: 'person',
    });
    const persisted = calls('persist_session_workflow_state_atomic');
    expect(persisted.at(-1)?.[1].state).toMatchObject({
      matching_type_code: 'M003',
      users_per_table: 2,
      reserve_same_day_slots: true,
      same_day_slot_count: 2,
      same_day_slot_unit: 'person',
    });
    fireEvent.click(screen.getByRole('switch'));
    await settle();
    expect(state.sessionWorkflow.reserveSameDaySlots).toBe(false);
    expect(state.sessionWorkflow.sameDaySlotCount).toBe(2);
  });

  it('確定者の選択切替を保存し、旧結果と後続matchingを失効させる', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    render(<Harness />);
    openGuarantees();
    const alice = screen.getByRole('button', { name: /Alice.*@alice/ });
    expect(alice.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(alice);
    await settle();
    expect(calls('replace_applicant_guarantees_atomic')[0][1]).toEqual({
      eventName: 'event',
      timestamp: 'session',
      guaranteedXIds: [],
    });
    expect(state.applicants[0].is_guaranteed).toBe(false);
    expect(state.isLotteryResultCurrent).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Bob.*@bob/ }));
    await settle();
    expect(calls('replace_applicant_guarantees_atomic')[1][1].guaranteedXIds).toEqual(['bob']);
    click('common.close');
    expect(screen.getByText(expectedMessage('LotteryPage.staleResultNotice'))).toBeTruthy();
  });

  it('明示保存はqueue完了後に日時付きlabelを渡し、成功後の編集と二重保存を拒否する', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    const busy = vi.fn();
    render(<Harness onBusyChange={busy} />);
    const pending = deferred<number>();
    holdCommand('save_lottery_result_atomic', pending);
    save();
    await settle();
    expect(button('common.saving')).toHaveProperty('disabled', true);
    expect(busy).toHaveBeenLastCalledWith(true);
    expect(calls('save_lottery_result_atomic')).toHaveLength(1);
    expect(calls('save_lottery_result_atomic')[0][1]).toEqual({
      eventName: 'event',
      timestamp: 'session',
      label: expectedMessage('lotteryDraw.savedResultLabel', {
        dateTime: '2026/10/08 12:00',
        winnerCount: 1,
      }),
    });
    await act(async () => {
      pending.resolve(31);
    });
    expect(boundary.markSaved).toHaveBeenCalledTimes(1);
    expect(state.hasSavedSessionResult).toBe(true);
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('LotteryPage.savedSuccessfully'),
    );
    click('common.close');
    expect(button('LotteryPage.saveResult')).toHaveProperty('disabled', true);
    expect(button('LotteryPage.reviewGuaranteedWinners')).toHaveProperty('disabled', true);
    save();
    expect(calls('save_lottery_result_atomic')).toHaveLength(1);
    expect(busy).toHaveBeenLastCalledWith(false);
  });

  it('任意表示列を実際のstorageへ保存し、結果一覧へ列と空値表示を反映する', async () => {
    boundary.winners = [makeApplicants()[0], makeApplicants()[1]];
    boundary.current = true;
    render(<Harness />);
    click('ApplicantDisplayColumns.addButton');
    fireEvent.click(screen.getByRole('checkbox', { name: '追加情報' }));
    click('ApplicantDisplayColumns.applySelection');
    await settle();
    await settle();
    expect(screen.getByRole('columnheader', { name: '追加情報' })).toBeTruthy();
    expect(winnerRow('Alice').textContent).toContain('共有する値');
    expect(winnerRow('Bob').textContent).toContain(expectedMessage('common.emptyMarker'));
    expect(localStorage.getItem(STORAGE_KEYS.APPLICANT_DISPLAY_COLUMNS)).toContain('raw_extra:0');
    click('ApplicantDisplayColumns.changeButton');
    click('common.close');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

type LotteryMutation = 'run' | 'workflow' | 'guarantee';
function mutationCommand(kind: LotteryMutation) {
  return kind === 'run'
    ? 'replace_lottery_results_atomic'
    : kind === 'workflow'
      ? 'persist_session_workflow_state_atomic'
      : 'replace_applicant_guarantees_atomic';
}
function mutate(kind: LotteryMutation) {
  if (kind === 'run') run();
  else if (kind === 'workflow')
    fireEvent.keyDown(
      screen.getByRole('spinbutton', { name: expectedMessage('LotteryPage.lotteryCount') }),
      { key: 'ArrowUp' },
    );
  else {
    openGuarantees();
    fireEvent.click(screen.getByRole('button', { name: /Alice.*@alice/ }));
  }
}
function resultDialog() {
  return screen.getByRole('dialog', { name: expectedMessage('LotteryPage.resultDialogTitle') });
}
function mutationFailure(kind: LotteryMutation, restored: boolean) {
  const prefix =
    kind === 'run'
      ? 'runSaveFailed'
      : kind === 'workflow'
        ? 'workflowSaveFailed'
        : 'guaranteedSaveFailed';
  return expectedMessage(`LotteryPage.${prefix}${restored ? 'Restored' : 'ReloadRequired'}`);
}

describe('抽選の保存失敗・復元・操作世代の整合', () => {
  it.each(['run', 'workflow', 'guarantee'] as const)(
    '%sの保存失敗は応募者・当選結果・条件を実際のrepositoryで再読込する',
    async (kind) => {
      const pending = deferred();
      holdCommand(mutationCommand(kind), pending);
      render(<Harness />);
      mutate(kind);
      await settle();
      await act(async () => {
        pending.reject(new Error('保存不能'));
      });
      expect(state.currentWinners.map((user) => user.x_id)).toEqual(['alice']);
      expect(state.currentWinners[0].is_guaranteed).toBe(true);
      expect(state.applicants[0].raw_extra).toEqual([
        { key: '追加情報', value: '保存された追加値' },
      ]);
      expect(state.sessionWorkflow).toEqual(boundary.initialWorkflow);
      expect(state.isLotteryResultCurrent).toBe(true);
      expect(resultDialog().textContent).toContain(mutationFailure(kind, true));
      expect(isSessionRecoveryActive(getRequiredSessionContext())).toBe(false);
      fireEvent.click(
        within(resultDialog()).getByRole('button', { name: expectedMessage('common.close') }),
      );
    },
  );

  it('保存後の復元にも失敗した場合は再読込が必要な通知へ変え、recoveryを解除する', async () => {
    const pending = deferred();
    holdCommand('replace_lottery_results_atomic', pending);
    boundary.read.mockImplementation(async (command: string) => {
      if (command === 'load_applicants') throw new Error('応募者読込不能');
      return readCommand(command);
    });
    render(<Harness />);
    run();
    await settle();
    await act(async () => {
      pending.reject(new Error('保存不能'));
    });
    expect(resultDialog().textContent).toContain(mutationFailure('run', false));
    expect(isSessionRecoveryActive(getRequiredSessionContext())).toBe(false);
  });

  it.each(['ui-generation', 'connection'] as const)(
    '保存失敗の遅延到達時に%sが変わっていれば旧通知を出さず整合を保つ',
    async (change) => {
      const pending = deferred();
      holdCommand('replace_lottery_results_atomic', pending);
      const view = render(<Harness />);
      run();
      await settle();
      const reads = boundary.read.mock.calls.length;
      if (change === 'ui-generation')
        act(() => {
          state.beginSessionUiMutation();
        });
      else {
        boundary.session = 'other';
        boundary.generation += 1;
        view.rerender(<Harness />);
      }
      await act(async () => {
        pending.reject(new Error('旧操作失敗'));
      });
      if (change === 'connection') expect(boundary.read).toHaveBeenCalledTimes(reads);
      else expect(isSessionRecoveryActive(getRequiredSessionContext())).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(['ui-generation', 'event-write'] as const)(
    '復元中の%s変更では取得中の古い値を捨てて再読込する',
    async (kind) => {
      const failure = deferred();
      holdCommand('replace_lottery_results_atomic', failure);
      const reading = deferred<ReturnType<typeof applicantsPayload>>();
      let held = false;
      boundary.read.mockImplementation((command: string) => {
        if (command === 'load_applicants' && !held) {
          held = true;
          return reading.promise;
        }
        return Promise.resolve(readCommand(command));
      });
      render(<Harness />);
      run();
      await settle();
      await act(async () => {
        failure.reject(new Error('保存不能'));
      });
      expect(isSessionRecoveryActive(getRequiredSessionContext())).toBe(true);
      if (kind === 'ui-generation')
        act(() => {
          state.beginSessionUiMutation();
        });
      else await enqueueEventWrite('event', async () => undefined);
      await act(async () => {
        const stale = applicantsPayload();
        reading.resolve({
          ...stale,
          applicants: [{ ...stale.applicants[0], name: '破棄する旧名' }],
        });
      });
      expect(
        boundary.read.mock.calls.filter(([command]) => command === 'load_applicants'),
      ).toHaveLength(2);
      expect(state.applicants[0].name).toBe('Alice');
      expect(state.currentWinners[0].name).toBe('Alice');
      expect(isSessionRecoveryActive(getRequiredSessionContext())).toBe(false);
    },
  );

  it('復元読込中のセッション切替では取得済みの旧結果を採用しない', async () => {
    const failure = deferred();
    holdCommand('replace_lottery_results_atomic', failure);
    const reading = deferred<ReturnType<typeof applicantsPayload>>();
    let held = false;
    boundary.read.mockImplementation((command: string) => {
      if (command === 'load_applicants' && !held) {
        held = true;
        return reading.promise;
      }
      return Promise.resolve(readCommand(command));
    });
    const view = render(<Harness />);
    run();
    await settle();
    await act(async () => {
      failure.reject(new Error('保存不能'));
    });
    const optimistic = state.currentWinners;
    boundary.session = 'other';
    boundary.generation += 1;
    view.rerender(<Harness />);
    await act(async () => {
      reading.resolve(applicantsPayload());
    });
    expect(state.currentWinners).toBe(optimistic);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('recoveryが進行中なら抽選・条件変更・確定者変更・明示保存を拒否する', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    render(<Harness />);
    const pending = deferred();
    const context = getRequiredSessionContext();
    const recovery = runAsSessionRecovery(context, () => pending.promise);
    save();
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.recoveryInProgress'));
    click('common.close');
    fireEvent.keyDown(
      screen.getByRole('spinbutton', { name: expectedMessage('LotteryPage.lotteryCount') }),
      { key: 'ArrowUp' },
    );
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.recoveryInProgress'));
    click('common.close');
    run();
    click('LotteryPage.replaceResultConfirm');
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.recoveryInProgress'));
    click('common.close');
    click('common.cancel');
    openGuarantees();
    fireEvent.click(screen.getByRole('button', { name: /Alice.*@alice/ }));
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.recoveryInProgress'));
    expect(boundary.native).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve();
      await recovery;
    });
  });

  it('警告だけの条件は抽選を許可し、確定枠と候補の重複による人数不足では部分結果を保存しない', async () => {
    boundary.applicants = makeApplicants().map((user) => ({ ...user, is_guaranteed: false }));
    boundary.initialWorkflow.matchingTypeCode = 'M002';
    const warnView = render(<Harness />);
    expect(
      screen.getByText(expectedMessage('LotteryValidationPanel.warningBadge'), {
        selector: 'span',
      }),
    ).toBeTruthy();
    expect(button('LotteryValidationPanel.defaultRunLabel')).toHaveProperty('disabled', false);
    run();
    await settle();
    expect(calls('replace_lottery_results_atomic')).toHaveLength(1);
    warnView.unmount();

    boundary.native.mockClear();
    boundary.initialWorkflow.matchingTypeCode = 'M000';
    boundary.applicants = [makeApplicants()[0], { ...makeApplicants()[1], x_id: 'alice' }];
    render(<Harness />);
    run();
    expect(resultDialog().textContent).toContain(
      expectedMessage('LotteryPage.insufficientCandidates'),
    );
    expect(boundary.native).not.toHaveBeenCalled();
    expect(state.currentWinners).toEqual([]);
  });

  it.each([
    ['workflow-wait', 'ui-generation'],
    ['snapshot-read', 'connection'],
    ['result-write', 'connection'],
  ] as const)(
    '抽選の%s中に%sが変わった場合は古い結果を現行結果として確定しない',
    async (stage, change) => {
      const writing = deferred();
      const reading = deferred<ReturnType<typeof workflowRow>>();
      if (stage === 'workflow-wait') holdCommand('persist_session_workflow_state_atomic', writing);
      else if (stage === 'result-write') holdCommand('replace_lottery_results_atomic', writing);
      else boundary.read.mockImplementationOnce(() => reading.promise);
      const view = render(<Harness />);
      if (stage === 'workflow-wait') {
        fireEvent.keyDown(
          screen.getByRole('spinbutton', { name: expectedMessage('LotteryPage.lotteryCount') }),
          { key: 'ArrowUp' },
        );
        await settle();
      }
      run();
      await settle();
      if (change === 'connection') {
        boundary.session = 'other';
        boundary.generation += 1;
        view.rerender(<Harness />);
      } else
        act(() => {
          state.beginSessionUiMutation();
        });
      await act(async () => {
        if (stage === 'snapshot-read') reading.resolve(workflowRow());
        else writing.resolve();
      });
      expect(calls('replace_lottery_results_atomic')).toHaveLength(
        stage === 'result-write' ? 1 : 0,
      );
      expect(state.isLotteryResultCurrent).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );
});

describe('明示保存の待機・再操作・完了状態', () => {
  it('先行書込の待機中に結果・接続が変わった場合は保存commandを呼ばない', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    const view = render(<Harness />);
    const pending = deferred();
    const writing = enqueueSessionWrite(getRequiredSessionContext(), () => pending.promise);
    save();
    await settle();
    act(() => {
      state.beginSessionUiMutation();
    });
    await act(async () => {
      pending.resolve();
      await writing;
    });
    expect(calls('save_lottery_result_atomic')).toHaveLength(0);
    expect(boundary.markSaved).not.toHaveBeenCalled();
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.changedBeforeSave'));
    view.unmount();

    const busy = vi.fn();
    const connView = render(<Harness onBusyChange={busy} />);
    const pendingConn = deferred();
    const writingConn = enqueueSessionWrite(getRequiredSessionContext(), () => pendingConn.promise);
    save();
    await settle();
    boundary.session = 'other';
    boundary.generation += 1;
    connView.rerender(<Harness onBusyChange={busy} />);
    await act(async () => {
      pendingConn.resolve();
      await writingConn;
    });
    expect(calls('save_lottery_result_atomic')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(busy).toHaveBeenLastCalledWith(false);
  });

  it('先行書込が失敗した場合は保存失敗を通知し、再試行後にだけ保存済みへ変える', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    render(<Harness />);
    const pending = deferred();
    const writing = enqueueSessionWrite(getRequiredSessionContext(), () => pending.promise);
    void writing.catch(() => undefined);
    save();
    await settle();
    await act(async () => {
      pending.reject(new Error('先行保存不能'));
    });
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.saveFailed'));
    expect(state.hasSavedSessionResult).toBe(false);
    expect(calls('save_lottery_result_atomic')).toHaveLength(0);
    click('common.close');
    save();
    await settle();
    expect(calls('save_lottery_result_atomic')).toHaveLength(1);
    expect(state.hasSavedSessionResult).toBe(true);
  });

  it('保存中の連打を同期的に拒否し、native保存失敗では編集可能な状態を維持する', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    const pending = deferred<number>();
    holdCommand('save_lottery_result_atomic', pending);
    render(<Harness />);
    const saving = button('LotteryPage.saveResult');
    act(() => {
      fireEvent.click(saving);
      fireEvent.click(saving);
    });
    await settle();
    expect(calls('save_lottery_result_atomic')).toHaveLength(1);
    await act(async () => {
      pending.reject(new Error('明示保存不能'));
    });
    expect(resultDialog().textContent).toContain(expectedMessage('LotteryPage.saveFailed'));
    expect(state.hasSavedSessionResult).toBe(false);
    expect(boundary.markSaved).not.toHaveBeenCalled();
    click('common.close');
    expect(button('LotteryPage.reviewGuaranteedWinners')).toHaveProperty('disabled', false);
    save();
    await settle();
    expect(calls('save_lottery_result_atomic')).toHaveLength(2);
    expect(boundary.markSaved).toHaveBeenCalledTimes(1);
  });

  it('保存受付後の画面変更では読取専用へ変え、旧接続の完了は新接続を保存済み扱いにしない', async () => {
    boundary.winners = [makeApplicants()[0]];
    boundary.current = true;
    const pending = deferred<number>();
    holdCommand('save_lottery_result_atomic', pending);
    const view = render(<Harness />);
    save();
    await settle();
    act(() => {
      state.beginSessionUiMutation();
    });
    await act(async () => {
      pending.resolve(31);
    });
    expect(boundary.markSaved).toHaveBeenCalledTimes(1);
    expect(state.hasSavedSessionResult).toBe(true);
    expect(resultDialog().textContent).toContain(
      expectedMessage('LotteryPage.savedAfterViewChanged'),
    );
    view.unmount();

    boundary.markSaved.mockClear();
    const stalePending = deferred<number>();
    holdCommand('save_lottery_result_atomic', stalePending);
    const second = render(<Harness />);
    save();
    await settle();
    boundary.session = 'other';
    boundary.generation += 1;
    second.rerender(<Harness />);
    await act(async () => {
      stalePending.resolve(31);
    });
    expect(boundary.markSaved).not.toHaveBeenCalled();
    expect(state.hasSavedSessionResult).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['stale', 'read-only', 'saved'] as const)(
    '%sの表示結果は保存ボタンを無効にし、nativeへ渡さない',
    async (kind) => {
      boundary.winners = [makeApplicants()[0]];
      boundary.current = kind !== 'stale';
      boundary.readOnly = kind === 'read-only';
      boundary.saved = kind === 'saved';
      render(<Harness />);
      expect(button('LotteryPage.saveResult')).toHaveProperty('disabled', true);
      save();
      await settle();
      expect(calls('save_lottery_result_atomic')).toHaveLength(0);
      expect(boundary.markSaved).not.toHaveBeenCalled();
    },
  );

  it('セッション切替は開いていた選択ダイアログを閉じ、unmountでbusy通知を解除する', async () => {
    const busy = vi.fn();
    const view = render(<Harness onBusyChange={busy} />);
    openGuarantees();
    boundary.session = 'other';
    boundary.generation += 1;
    view.rerender(<Harness onBusyChange={busy} />);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    view.unmount();
    expect(busy).toHaveBeenLastCalledWith(false);
  });
});

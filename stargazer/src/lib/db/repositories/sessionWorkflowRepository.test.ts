import { beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceApplicantGuarantees } from './applicantRepository';
import {
  getLotteryResults,
  replaceLotteryResults,
  saveLotteryResult,
} from './lotteryRepository';
import {
  DEFAULT_SESSION_WORKFLOW_STATE,
  flushSessionWorkflowWrites,
  getSessionWorkflowSnapshot,
  persistSessionWorkflowState,
} from './sessionWorkflowRepository';

const mockState = vi.hoisted(() => ({
  row: null as unknown,
  invoke: vi.fn(async (_command: string, _payload?: unknown): Promise<unknown> => undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mockState.invoke }));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => 'Sample Event',
  getCurrentSessionTimestamp: () => '20260725120000',
  getCurrentConnectionGeneration: () => 1,
  getCurrentEventConnectionGeneration: () => 1,
}));
vi.mock('./commandContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./commandContext')>();
  return {
    ...actual,
    getRequiredSessionContext: () => ({
      eventName: 'Sample Event',
      timestamp: '20260725120000',
      generation: 1,
    }),
  };
});

const SESSION_CONTEXT = { eventName: 'Sample Event', timestamp: '20260725120000', generation: 1 };
const VALID_WORKFLOW_ROW = {
  matching_type_code: 'M002',
  lottery_count: 5,
  rotation_count: 2,
  total_tables: 5,
  users_per_table: 1,
  casts_per_rotation: 1,
  reserve_same_day_slots: 0,
  same_day_slot_count: 0,
  same_day_slot_unit: 'table',
  condition_revision: 3,
  is_lottery_result_current: 0,
};

beforeEach(async () => {
  await flushSessionWorkflowWrites(SESSION_CONTEXT);
  mockState.row = null;
  mockState.invoke.mockReset();
  mockState.invoke.mockImplementation(async (command: string) => {
    if (command === 'get_session_workflow_row') return mockState.row;
    return undefined;
  });
});

describe('getSessionWorkflowSnapshot の保存値検証', () => {
  it('現行schemaの必須行がない場合は明示的に拒否する', async () => {
    await expect(getSessionWorkflowSnapshot()).rejects.toThrow(
      'セッション条件が保存されていません。',
    );
  });

  it('M003を含む有効な条件と抽選結果の鮮度を復元する', async () => {
    mockState.row = {
      matching_type_code: 'M003',
      lottery_count: 12,
      rotation_count: 3,
      total_tables: 8,
      users_per_table: 2,
      casts_per_rotation: 2,
      reserve_same_day_slots: 1,
      same_day_slot_count: 4,
      same_day_slot_unit: 'person',
      condition_revision: 7,
      is_lottery_result_current: 1,
    };

    await expect(getSessionWorkflowSnapshot()).resolves.toEqual({
      state: {
        matchingTypeCode: 'M003',
        lotteryCount: 12,
        rotationCount: 3,
        totalTables: 8,
        usersPerTable: 2,
        castsPerRotation: 2,
        reserveSameDaySlots: true,
        sameDaySlotCount: 4,
        sameDaySlotUnit: 'person',
      },
      isLotteryResultCurrent: true,
      conditionRevision: 7,
    });
  });

  it.each([
    ['matching_type_code', 'M999', 'セッション条件「マッチング方式」が不正です。'],
    ['lottery_count', 0, 'セッション条件「抽選人数」が不正です。'],
    ['reserve_same_day_slots', 2, 'セッション条件「当日枠の確保」が不正です。'],
    ['same_day_slot_count', -1, 'セッション条件「当日枠」が不正です。'],
    ['same_day_slot_unit', 'invalid', 'セッション条件「当日枠の計数単位」が不正です。'],
    ['condition_revision', -1, 'セッション条件「条件revision」が不正です。'],
    ['is_lottery_result_current', 2, '抽選結果の状態が不正です。'],
  ])('%s の不正値を既定値へ読み替えず明示的に拒否する', async (field, value, message) => {
    mockState.row = { ...VALID_WORKFLOW_ROW, [field]: value };
    await expect(getSessionWorkflowSnapshot()).rejects.toThrow(message);
  });
});

describe('セッションDB書込みの直列化', () => {
  it('異なるrepository間・接続再オープン後も同じセッションDBの書込みを呼出順に直列化する', async () => {
    let completeFirst: (() => void) | undefined;
    mockState.invoke
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            completeFirst = resolve;
          }),
      )
      .mockResolvedValue(undefined);

    const guaranteeWrite = replaceApplicantGuarantees(['@guaranteed'], SESSION_CONTEXT);
    await vi.waitFor(() => expect(mockState.invoke).toHaveBeenCalledTimes(1));
    const workflowWrite = persistSessionWorkflowState(
      { ...DEFAULT_SESSION_WORKFLOW_STATE, lotteryCount: 2 },
      { ...SESSION_CONTEXT, generation: 2 },
    );
    const lotteryWrite = replaceLotteryResults(
      [{ x_id: '@guaranteed', is_guaranteed: true }],
      1,
      SESSION_CONTEXT,
    );
    const savedWrite = saveLotteryResult('保存ラベル', SESSION_CONTEXT);
    await Promise.resolve();
    expect(mockState.invoke).toHaveBeenCalledTimes(1);

    completeFirst?.();
    await Promise.all([guaranteeWrite, workflowWrite, lotteryWrite, savedWrite]);
    expect(mockState.invoke.mock.calls.map(([command]) => command)).toEqual([
      'replace_applicant_guarantees_atomic',
      'persist_session_workflow_state_atomic',
      'replace_lottery_results_atomic',
      'save_lottery_result_atomic',
    ]);
  });

  it('getLotteryResults は正規化可能な X ID から @ を除き、形式不正値は自動補正せず前後空白だけを除く', async () => {
    mockState.invoke.mockResolvedValueOnce([
      { is_guaranteed: 1, x_id: ' @Valid_User ' },
      { is_guaranteed: 0, x_id: '  invalid x id!  ' },
    ]);

    await expect(getLotteryResults()).resolves.toEqual([
      { is_guaranteed: 1, x_id: 'Valid_User' },
      { is_guaranteed: 0, x_id: 'invalid x id!' },
    ]);
  });
});

// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportPage } from '@/features/import/components/ImportPage';
import { runMatching } from '@/features/matching/utils/matchingIo';
import { getRequiredSessionContext, runAsSessionRecovery } from '@/lib/db/repositories/commandContext';
import { type AppContextType, AppProvider } from '@/stores/AppContext';
import { useAppContext } from '@/stores/useAppContext';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import { DEFAULT_SESSION_WORKFLOW_STATE } from '@/types/sessionWorkflow';
import { ApplicantDataPage } from './ApplicantDataPage';

const boundary = vi.hoisted(() => ({
  event: null as string | null,
  session: null as string | null,
  generation: 1,
  applicants: [] as UserBean[],
  casts: [] as CastBean[],
  native: vi.fn(),
  read: vi.fn(),
  initialize: vi.fn(),
  openEvent: vi.fn(),
  closeEvent: vi.fn(),
  openSession: vi.fn(),
  closeSession: vi.fn(),
  external: vi.fn(),
  clipboard: vi.fn(),
}));
const READ_COMMANDS = new Set(['load_applicants', 'get_lottery_results', 'get_session_workflow_row']);
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) =>
    READ_COMMANDS.has(command) ? boundary.read(command, args) : boundary.native(command, args),
}));
vi.mock('@/lib/tauri', () => ({ openExternalUrl: boundary.external }));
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
const onImport = vi.fn();
const onBusy = vi.fn();
const onDraft = vi.fn();
let state: AppContextType;
// Provider・画面・mutation hook・repository・queueを接続し、native I/O・URL起動・clipboardを制御する。
function Probe({ visible }: { visible: boolean }) {
  state = useAppContext();
  const [draft, setDraft] = useState(false);
  const draftChanged = useCallback((value: boolean) => {
    setDraft(value);
    onDraft(value);
  }, []);
  return (
    visible && (
      <ApplicantDataPage
        onImportUsers={onImport}
        onBusyChange={onBusy}
        onDraftChange={draftChanged}
        hasUnsavedImportDraft={draft}
        renderImportForm={(importProps) => <ImportPage {...importProps} />}
      />
    )
  );
}
function makeApplicants(): UserBean[] {
  return [
    {
      id: 1,
      name: 'Alice',
      x_id: 'alice',
      casts: ['Missing', 'Beta', ''],
      cast_ids: [99, 2, null],
      preference_mode: 'ranked',
      is_guaranteed: true,
      vrc_url: 'https://example.com/alice',
      raw_extra: [{ key: '備考', value: 'Aliceの追加情報' }],
    },
    {
      id: 2,
      name: 'Bob',
      x_id: 'bob',
      casts: ['Alpha', 'Beta'],
      cast_ids: [1, 2],
      preference_mode: 'flat',
      raw_extra: [{ key: '備考', value: '' }],
    },
    {
      id: 3,
      name: 'Carol',
      x_id: 'carol',
      casts: ['Alpha', '', ''],
      cast_ids: [1, null, null],
      preference_mode: 'ranked',
      raw_extra: [{ key: '備考', value: 'Carolの追加情報' }],
    },
  ];
}
function makeCasts(): CastBean[] {
  return [
    { id: 1, name: 'Alpha', is_present: true, ng_entries: [{ accountId: 'bob' }] },
    { id: 2, name: 'Beta', is_present: true, ng_entries: [{ accountId: 'bob' }] },
    { id: 3, name: 'Gamma', is_present: true },
  ];
}
function readCommand(command: string) {
  if (command === 'load_applicants') {
    return {
      shared_casts: boundary.casts.map(({ id, name }) => ({ id, name })),
      applicants: boundary.applicants.map((user) => ({
        id: user.id,
        name: user.name,
        x_id: user.x_id,
        vrc_url: user.vrc_url ?? null,
        preference_mode: user.preference_mode,
        is_guaranteed: user.is_guaranteed ? 1 : 0,
      })),
      cast_prefs: boundary.applicants.flatMap((user) =>
        user.casts.map((name, index) => ({
          applicant_id: user.id,
          preference_order: index,
          cast_name: name,
          cast_id: user.cast_ids?.[index] ?? null,
        })),
      ),
      extras: boundary.applicants.flatMap((user) =>
        user.raw_extra.map((extra) => ({
          applicant_id: user.id,
          field_key: extra.key,
          field_value: extra.value,
        })),
      ),
    };
  }
  if (command === 'get_lottery_results') return [{ x_id: 'alice', is_guaranteed: 1 }];
  if (command === 'get_session_workflow_row')
    return {
      matching_type_code: 'M001',
      lottery_count: 1,
      rotation_count: 1,
      total_tables: 3,
      users_per_table: 1,
      casts_per_rotation: 1,
      reserve_same_day_slots: 0,
      same_day_slot_count: 0,
      same_day_slot_unit: 'table',
      condition_revision: 7,
      is_lottery_result_current: 1,
    };
  throw new Error(`未登録のfixture read command: ${command}`);
}
function nativeCommand(command: string) {
  if (
    command === 'create_import_session_atomic' ||
    command === 'create_session_from_saved_lottery_atomic'
  )
    return 'session';
  if (
    [
      'delete_applicant_atomic',
      'update_applicant_cast_preferences_atomic',
      'persist_applicants_atomic',
      'discard_session',
    ].includes(command)
  )
    return;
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
async function settle() {
  await act(async () => {});
}
async function mount({
  saved = false,
  locked = false,
  restored = false,
}: {
  saved?: boolean;
  locked?: boolean;
  restored?: boolean;
} = {}) {
  const view = render(
    <AppProvider>
      <Probe visible={false} />
    </AppProvider>,
  );
  await settle();
  await act(async () => {
    if (restored) {
      await state.activateSavedLotteryResult({ savedResultId: 1 });
      state.setApplicants(structuredClone(boundary.applicants));
    } else await state.startNewImportSession(structuredClone(boundary.applicants));
  });
  act(() => {
    state.setCasts(structuredClone(boundary.casts));
    state.setCurrentWinners(
      boundary.applicants.length ? [structuredClone(boundary.applicants[0])] : [],
    );
    state.hydrateSessionWorkflow({
      state: { ...DEFAULT_SESSION_WORKFLOW_STATE, rotationCount: 1, totalTables: 3 },
      isLotteryResultCurrent: boundary.applicants.length > 0,
    });
  });
  if (locked) {
    const result = runMatching(state.currentWinners, state.casts, 'M001', {
      rotationCount: 1,
      totalTables: 1,
    });
    act(() => {
      state.updateMatchingResult({
        result: result.userMap,
        tableSlots: result.tableSlots,
        scoreSummary: result.scoreSummary ?? null,
        isLocked: true,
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
      <Probe visible />
    </AppProvider>,
  );
  await settle();
  return view;
}
function button(key: string, params?: Record<string, string | number>) {
  return screen.getByRole('button', { name: expectedMessage(key, params) });
}
function click(key: string, params?: Record<string, string | number>) {
  fireEvent.click(button(key, params));
}
function details(name = 'Alice') {
  click('ApplicantDataPage.openDetailsAriaLabel', { label: name });
  return screen.getByRole('dialog');
}
function row(name: string) {
  const tr = button('ApplicantDataPage.openDetailsAriaLabel', { label: name }).closest('tr');
  if (!tr) throw new Error(`expected row for ${name}`);
  return tr;
}
function calls(command: string) {
  return boundary.native.mock.calls.filter(([name]) => name === command);
}
function alertContains(key: string) {
  expect(
    screen
      .getAllByRole('dialog')
      .some((dialog) => dialog.textContent?.includes(expectedMessage(key))),
  ).toBe(true);
}
async function choose(label: string, option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
  await settle();
}
let restoreDom = () => {};
let restoreClipboard = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  restoreDom = installDomInteractionBoundary();
  boundary.event = null;
  boundary.session = null;
  boundary.generation = 1;
  boundary.applicants = makeApplicants();
  boundary.casts = makeCasts();
  boundary.external.mockResolvedValue(undefined);
  boundary.clipboard.mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: boundary.clipboard },
  });
  restoreClipboard = () => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  };
  boundary.initialize.mockResolvedValue({
    events: ['event'],
    lastUsedEvent: 'event',
    startupSessionCleanupError: null,
  });
  boundary.native.mockImplementation(async (command: string) => nativeCommand(command));
  boundary.read.mockImplementation(async (command: string) => readCommand(command));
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
  restoreClipboard();
  restoreDom();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('応募者一覧の表示・警告・絞り込み', () => {
  it('混在する希望形式を一覧で表示し、NG件数と未解決キャストを別々に絞り込む', async () => {
    await mount();
    expect(
      screen.getByText(expectedMessage('ApplicantDataPage.applicantCount', { count: 3 })),
    ).toBeTruthy();
    expect(
      screen.getByRole('columnheader', {
        name: expectedMessage('ApplicantDataPage.preferredCasts'),
      }),
    ).toBeTruthy();
    expect(row('Bob').textContent).toContain(
      expectedMessage('ApplicantDataPage.ngCastSummary', { count: 2 }),
    );
    click('ApplicantDataPage.cautionCount', { count: 1 });
    expect(row('Bob')).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: expectedMessage('ApplicantDataPage.openDetailsAriaLabel', { label: 'Alice' }),
      }),
    ).toBeNull();
    click('ApplicantDataPage.castIssueFilter', { count: 1 });
    expect(row('Alice')).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: expectedMessage('ApplicantDataPage.openDetailsAriaLabel', { label: 'Bob' }),
      }),
    ).toBeNull();
    click('ApplicantDataPage.allFilter', { count: 3 });
    expect(row('Carol')).toBeTruthy();
  });

  it('氏名・X ID・希望が空の場合は匿名表示を使い、プロフィール起動を出さない', async () => {
    boundary.applicants = [
      {
        id: 1,
        name: '',
        x_id: '',
        casts: [],
        cast_ids: [],
        preference_mode: 'ranked',
        raw_extra: [],
      },
    ];
    await mount();
    const label = expectedMessage('common.unnamed');
    expect(button('ApplicantDataPage.openDetailsAriaLabel', { label })).toBeTruthy();
    const dialog = details(label);
    expect(within(dialog).getByText(expectedMessage('ApplicantDataPage.xIdMissing'))).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: expectedMessage('ApplicantDataPage.savePreferences') }),
    ).toBeNull();
    expect(boundary.external).not.toHaveBeenCalled();
    click('common.close');
  });

  it('警告filterの対象がなくなった場合は空状態を表示し、全件filterで一覧へ戻る', async () => {
    await mount();
    click('ApplicantDataPage.cautionFilter', { count: 1 });
    act(() => {
      state.setCasts(state.casts.map((cast) => ({ ...cast, ng_entries: [] })));
    });
    expect(screen.getByText(expectedMessage('ApplicantDataPage.noMatchingData'))).toBeTruthy();
    click('ApplicantDataPage.allFilter', { count: 3 });
    expect(row('Alice')).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: expectedMessage('ApplicantDataPage.cautionCount', { count: 1 }),
      }),
    ).toBeNull();
  });

  it.each([false, true])(
    '応募者なし・saved=%sでは取込画面または読取専用の案内を表示する',
    async (saved) => {
      boundary.applicants = [];
      const view = await mount({ saved });
      expect(
        screen.getByRole('heading', { name: expectedMessage('ApplicantDataPage.pageTitle') }),
      ).toBeTruthy();
      if (saved) {
        expect(
          screen.getByText(expectedMessage('ApplicantDataPage.savedResultReadOnly')),
        ).toBeTruthy();
        expect(
          screen.queryByRole('button', { name: expectedMessage('ImportPage.selectTsv') }),
        ).toBeNull();
      } else expect(button('ImportPage.selectTsv')).toBeTruthy();
      expect(onImport).not.toHaveBeenCalled();
      view.unmount();
      expect(onBusy.mock.calls.at(-1)).toEqual([false]);
    },
  );
});

describe('追加表示列の選択と保存', () => {
  it('表示列はdialog内のdraftで選び、適用時に利用可能な列順で一覧へ表示する', async () => {
    await mount();
    click('ApplicantDisplayColumns.addButton');
    fireEvent.click(screen.getByRole('checkbox', { name: '備考' }));
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: expectedMessage('ApplicantDisplayColumns.vrchatUrlHeader'),
      }),
    );
    expect(state.selectedApplicantDisplayColumns).toEqual([]);
    click('ApplicantDisplayColumns.applySelection');
    expect(state.selectedApplicantDisplayColumnIds).toEqual(['raw_extra:0', 'vrc_url']);
    expect(row('Alice').textContent).toContain('Aliceの追加情報');
    expect(row('Alice').textContent).toContain('https://example.com/alice');
    expect(row('Bob').textContent).toContain(expectedMessage('common.emptyMarker'));
    click('ApplicantDisplayColumns.changeButton');
    fireEvent.click(screen.getByRole('checkbox', { name: '備考' }));
    click('common.close');
    expect(state.selectedApplicantDisplayColumnIds).toEqual(['raw_extra:0', 'vrc_url']);
    await settle();
  });

  it('表示列のStorage保存が失敗した場合は画面への適用と端末保存の失敗を区別して通知する', async () => {
    await mount();
    click('ApplicantDisplayColumns.addButton');
    fireEvent.click(screen.getByRole('checkbox', { name: '備考' }));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('列保存拒否');
    });
    click('ApplicantDisplayColumns.applySelection');
    await settle();
    alertContains('ApplicantDisplayColumns.saveFailed');
    expect(state.selectedApplicantDisplayColumnIds).toEqual(['raw_extra:0']);
    click('common.close');
    expect(row('Alice').textContent).toContain('Aliceの追加情報');
    expect(screen.queryByRole('dialog')).toBeNull();
    await settle();
  });
});

describe('希望キャスト修正の詳細dialogと保存', () => {
  it('未解決希望は選択と重複の解消後にだけ保存でき、安定IDのpayloadで結果を解除する', async () => {
    await mount({ locked: true });
    const winners = state.currentWinners;
    const dialog = details();
    const label = expectedMessage('ApplicantDataPage.currentInvalidPreference', {
      name: 'Missing',
    });
    expect(
      within(dialog).getByText(expectedMessage('ApplicantDataPage.castCorrectionRequired')),
    ).toBeTruthy();
    expect(button('ApplicantDataPage.savePreferences')).toHaveProperty('disabled', true);
    await choose(label, 'Beta');
    expect(screen.getByText(expectedMessage('ApplicantDataPage.duplicatePreference'))).toBeTruthy();
    expect(button('ApplicantDataPage.savePreferences')).toHaveProperty('disabled', true);
    await choose(label, 'Alpha');
    click('ApplicantDataPage.savePreferences');
    await settle();
    expect(calls('update_applicant_cast_preferences_atomic')).toEqual([
      [
        'update_applicant_cast_preferences_atomic',
        {
          eventName: 'event',
          timestamp: 'session',
          applicantId: 1,
          preferences: { cast_ids: [1, 2, null] },
        },
      ],
    ]);
    expect(state.applicants[0]).toMatchObject({
      casts: ['Alpha', 'Beta', ''],
      cast_ids: [1, 2, null],
      is_guaranteed: true,
    });
    expect(state.currentWinners[0].casts).toEqual(['Alpha', 'Beta', '']);
    expect(state.currentWinners[0].id).toBe(winners[0].id);
    expect(state.isLotteryResultCurrent).toBe(true);
    expect(state.matchingResultState.result).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onBusy.mock.calls).toEqual([[false], [true], [false]]);
  });

  it.each(['ranked', 'flat'] as const)(
    '%sの未解決希望の削除は順位の空欄または一覧の圧縮として保存する',
    async (mode) => {
      boundary.applicants[0].preference_mode = mode;
      await mount();
      fireEvent.click(
        within(row('Alice')).getByRole('button', {
          name: expectedMessage('ApplicantDataPage.correctPreferenceAriaLabel', {
            name: 'Missing',
          }),
        }),
      );
      await choose(
        expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
        expectedMessage('ApplicantDataPage.removePreference'),
      );
      click('ApplicantDataPage.savePreferences');
      await settle();
      expect(state.applicants[0].cast_ids).toEqual(mode === 'ranked' ? [null, 2, null] : [2]);
      expect(state.applicants[0].casts).toEqual(mode === 'ranked' ? ['', 'Beta', ''] : ['Beta']);
      expect(calls('update_applicant_cast_preferences_atomic')[0][1]).toMatchObject({
        applicantId: 1,
        preferences: { cast_ids: mode === 'ranked' ? [null, 2, null] : [2] },
      });
    },
  );

  it('希望保存中は修正前の希望と詳細とbusyを維持し、保存成功後に修正内容を表示する', async () => {
    await mount();
    details();
    await choose(
      expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      'Alpha',
    );
    const pending = deferred();
    holdCommand('update_applicant_cast_preferences_atomic', pending);
    click('ApplicantDataPage.savePreferences');
    await settle();
    try {
      expect(button('ApplicantDataPage.savingPreferences')).toHaveProperty('disabled', true);
      expect(screen.getByRole('combobox')).toHaveProperty('disabled', true);
      expect(state.applicants[0].cast_ids).toEqual([99, 2, null]);
      expect(onBusy.mock.calls).toEqual([[false], [true]]);
      click('common.close');
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await settle();
      expect(screen.getByRole('dialog')).toBeTruthy();
    } finally {
      await act(async () => {
        pending.resolve();
      });
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls('update_applicant_cast_preferences_atomic')).toHaveLength(1);
    expect(onBusy.mock.calls).toEqual([[false], [true], [false]]);
  });

  it('希望保存の失敗は実際のrepositoryから応募者・抽選結果を復元し、詳細を残して再操作を許可する', async () => {
    await mount({ locked: true });
    details();
    await choose(
      expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      'Alpha',
    );
    boundary.native.mockRejectedValueOnce(new Error('希望保存不能'));
    click('ApplicantDataPage.savePreferences');
    await settle();
    alertContains('ApplicantDataPage.preferenceSaveFailed');
    expect(boundary.read).toHaveBeenCalledTimes(3);
    expect(state.applicants[0].cast_ids).toEqual([99, 2, null]);
    expect(state.currentWinners[0].cast_ids).toEqual([99, 2, null]);
    expect(state.isLotteryResultCurrent).toBe(true);
    expect(state.matchingResultState.result).toBeNull();
    click('common.close');
    expect(button('ApplicantDataPage.savePreferences')).toHaveProperty('disabled', false);
    click('ApplicantDataPage.savePreferences');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.applicants[0].cast_ids).toEqual([1, 2, null]);
  });

  it('保存と再読込みが失敗した場合は修正前の表示を保持し、状態未確認の案内と再操作を許可する', async () => {
    await mount({ locked: true });
    details();
    await choose(
      expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      'Alpha',
    );
    boundary.native.mockRejectedValueOnce(new Error('希望保存不能'));
    boundary.read.mockRejectedValueOnce(new Error('復元読込不能'));
    click('ApplicantDataPage.savePreferences');
    await settle();
    expect(state.applicants[0].cast_ids).toEqual([99, 2, null]);
    expect(state.currentWinners[0]).toMatchObject({ cast_ids: [99, 2, null], is_guaranteed: true });
    expect(state.isLotteryResultCurrent).toBe(true);
    expect(boundary.applicants[0].cast_ids).toEqual([99, 2, null]);
    alertContains('ApplicantDataPage.preferenceRecoveryFailed');
    expect(onBusy.mock.calls).toEqual([[false], [true], [false]]);
    click('common.close');
    expect(
      within(screen.getByRole('dialog')).getByText(
        expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      ),
    ).toBeTruthy();
    expect(button('ApplicantDataPage.savePreferences')).toHaveProperty('disabled', false);
    click('ApplicantDataPage.savePreferences');
    await settle();
    expect(calls('update_applicant_cast_preferences_atomic')).toHaveLength(2);
    expect(state.applicants[0].cast_ids).toEqual([1, 2, null]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('保存応答が失敗しても永続値が更新されていた場合は、その値を表示し旧値に戻したと案内しない', async () => {
    await mount();
    details();
    await choose(
      expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      'Alpha',
    );
    boundary.native.mockImplementationOnce(async () => {
      boundary.applicants[0] = {
        ...boundary.applicants[0],
        casts: ['Alpha', 'Beta', ''],
        cast_ids: [1, 2, null],
      };
      throw new Error('保存応答を取得できません');
    });
    click('ApplicantDataPage.savePreferences');
    await settle();
    expect(state.applicants[0].cast_ids).toEqual([1, 2, null]);
    expect(
      screen
        .getAllByRole('dialog')
        .some((dialog) => dialog.textContent?.includes('保存済みの内容を再表示しています。')),
    ).toBe(true);
    expect(
      screen
        .getAllByRole('dialog')
        .some((dialog) => dialog.textContent?.includes('保存前の内容へ戻しました。')),
    ).toBe(false);
  });

  it('希望修正をキャンセルした場合は保存せず、一覧の未解決希望を保持する', async () => {
    await mount();
    details();
    await choose(
      expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      'Alpha',
    );
    click('common.cancel');
    expect(state.applicants[0].cast_ids).toEqual([99, 2, null]);
    expect(calls('update_applicant_cast_preferences_atomic')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['saved', 'restored'] as const)(
    '%sの読取専用入力では削除・再取込・希望修正を抑止し、詳細確認だけを許可する',
    async (kind) => {
      await mount({ saved: kind === 'saved', restored: kind === 'restored' });
      expect(button('ApplicantDataPage.deleteAllButton')).toHaveProperty('disabled', true);
      expect(
        button('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Alice' }),
      ).toHaveProperty('disabled', true);
      expect(
        screen.queryByRole('button', { name: expectedMessage('ApplicantDataPage.reimport') }),
      ).toBeNull();
      expect(
        screen.queryByRole('button', {
          name: expectedMessage('ApplicantDataPage.correctPreferenceAriaLabel', {
            name: 'Missing',
          }),
        }),
      ).toBeNull();
      details();
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(
        screen.queryByRole('button', {
          name: expectedMessage('ApplicantDataPage.savePreferences'),
        }),
      ).toBeNull();
      click('common.close');
      expect(boundary.native).not.toHaveBeenCalled();
    },
  );

  it('セッション復元中は希望を保存せず、詳細を保持したまま復元終了後の操作を許可する', async () => {
    await mount();
    details();
    await choose(
      expectedMessage('ApplicantDataPage.currentInvalidPreference', { name: 'Missing' }),
      'Alpha',
    );
    const pending = deferred();
    const recovery = runAsSessionRecovery(getRequiredSessionContext(), () => pending.promise);
    click('ApplicantDataPage.savePreferences');
    await settle();
    alertContains('ApplicantDataPage.recoveryInProgress');
    expect(calls('update_applicant_cast_preferences_atomic')).toHaveLength(0);
    await act(async () => {
      pending.resolve();
      await recovery;
    });
    click('common.close');
    click('ApplicantDataPage.savePreferences');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('応募者の削除確認と全件削除', () => {
  it('削除の取消しは保存せず、確定後は安定IDの1件だけを削除して依存結果を解除する', async () => {
    await mount({ locked: true });
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
    click('common.cancel');
    expect(boundary.native).not.toHaveBeenCalled();
    expect(state.applicants).toHaveLength(3);
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
    click('common.delete');
    await settle();
    expect(calls('delete_applicant_atomic')).toEqual([
      ['delete_applicant_atomic', { eventName: 'event', timestamp: 'session', applicantId: 2 }],
    ]);
    expect(state.applicants.map((user) => user.id)).toEqual([1, 3]);
    expect(state.currentWinners).toEqual([]);
    expect(state.isLotteryResultCurrent).toBe(false);
    expect(state.matchingResultState.result).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('全件削除は確認を取り、確定後に空配列を保存して取込画面を表示する', async () => {
    await mount({ locked: true });
    click('ApplicantDataPage.deleteAllButton');
    click('common.cancel');
    expect(boundary.native).not.toHaveBeenCalled();
    click('ApplicantDataPage.deleteAllButton');
    click('ApplicantDataPage.deleteAll');
    await settle();
    expect(calls('persist_applicants_atomic')).toEqual([
      ['persist_applicants_atomic', { eventName: 'event', timestamp: 'session', users: [] }],
    ]);
    expect(state.applicants).toEqual([]);
    expect(state.currentWinners).toEqual([]);
    expect(state.matchingResultState.result).toBeNull();
    expect(button('ImportPage.selectTsv')).toBeTruthy();
  });

  it.each(['remove', 'clear'] as const)(
    '%s失敗は実際のrepositoryから一覧と抽選結果を復元して通知する',
    async (kind) => {
      await mount({ locked: true });
      if (kind === 'remove') click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
      else click('ApplicantDataPage.deleteAllButton');
      boundary.native.mockRejectedValueOnce(new Error('削除不能'));
      click(kind === 'remove' ? 'common.delete' : 'ApplicantDataPage.deleteAll');
      await settle();
      alertContains(
        kind === 'remove' ? 'ApplicantDataPage.deleteFailed' : 'ApplicantDataPage.deleteAllFailed',
      );
      expect(state.applicants.map((user) => user.id)).toEqual([1, 2, 3]);
      expect(state.currentWinners[0]).toMatchObject({ id: 1, is_guaranteed: true });
      expect(state.isLotteryResultCurrent).toBe(true);
      expect(state.matchingResultState.result).toBeNull();
      click('common.close');
      expect(row('Bob')).toBeTruthy();
      expect(onBusy.mock.calls.at(-1)).toEqual([false]);
    },
  );

  it.each(['remove', 'clear'] as const)(
    '%sの保存と再読込みが両方失敗した場合は一覧と抽選を保持し、削除をやり直せる',
    async (kind) => {
      await mount({ locked: true });
      const original = structuredClone(state.applicants);
      const winners = structuredClone(state.currentWinners);
      if (kind === 'remove') click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
      else click('ApplicantDataPage.deleteAllButton');
      boundary.native.mockRejectedValueOnce(new Error('削除不能'));
      boundary.read.mockRejectedValueOnce(new Error('復元読込不能'));
      click(kind === 'remove' ? 'common.delete' : 'ApplicantDataPage.deleteAll');
      await settle();
      expect(state.applicants).toEqual(original);
      expect(state.currentWinners).toEqual(winners);
      expect(state.isLotteryResultCurrent).toBe(true);
      alertContains(
        kind === 'remove'
          ? 'ApplicantDataPage.deleteRecoveryFailed'
          : 'ApplicantDataPage.deleteAllRecoveryFailed',
      );
      expect(onBusy.mock.calls.at(-1)).toEqual([false]);
      click('common.close');
      expect(row('Bob')).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: expectedMessage('ImportPage.selectTsv') }),
      ).toBeNull();
      if (kind === 'remove') click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
      else click('ApplicantDataPage.deleteAllButton');
      click(kind === 'remove' ? 'common.delete' : 'ApplicantDataPage.deleteAll');
      await settle();
      expect(
        calls(kind === 'remove' ? 'delete_applicant_atomic' : 'persist_applicants_atomic'),
      ).toHaveLength(2);
      expect(state.applicants.map((user) => user.id)).toEqual(kind === 'remove' ? [1, 3] : []);
    },
  );
});

describe('プロフィールの確認と外部起動・clipboard', () => {
  it('X ID操作は確認を取り、取消しでは起動せず、確定時に正規URLを1件だけ渡す', async () => {
    await mount();
    click('ApplicantDataPage.openXProfileAriaLabel', { id: '@alice' });
    click('common.cancel');
    expect(boundary.external).not.toHaveBeenCalled();
    click('ApplicantDataPage.openXProfileAriaLabel', { id: '@alice' });
    click('common.openLink');
    await settle();
    expect(boundary.external).toHaveBeenCalledExactlyOnceWith('https://x.com/alice');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('外部起動の待機中は次の確認を開かず、失敗時は一覧を保持して再操作を許可する', async () => {
    await mount();
    const pending = deferred();
    boundary.external
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('URL起動不能'));
    click('ApplicantDataPage.openXProfileAriaLabel', { id: '@alice' });
    click('common.openLink');
    await settle();
    click('ApplicantDataPage.openXProfileAriaLabel', { id: '@bob' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(boundary.external).toHaveBeenCalledOnce();
    await act(async () => {
      pending.resolve();
    });
    click('ApplicantDataPage.openXProfileAriaLabel', { id: '@bob' });
    click('common.openLink');
    await settle();
    alertContains('ApplicantDataPage.openXProfileFailed');
    expect(state.applicants).toHaveLength(3);
    click('common.close');
  });

  it('詳細dialogのclipboardコピー・失敗通知・空値非表示と要注意人物表示を接続する', async () => {
    await mount();
    details();
    const label = expectedMessage('ApplicantDataPage.vrcUrlLabel');
    click('ApplicantDataPage.copyValueAriaLabel', { label });
    await settle();
    expect(boundary.clipboard).toHaveBeenLastCalledWith('https://example.com/alice');
    boundary.clipboard.mockRejectedValueOnce(new Error('clipboard拒否'));
    click('ApplicantDataPage.copyValueAriaLabel', { label: '備考' });
    await settle();
    alertContains('ApplicantDataPage.copyFailed');
    click('common.close');
    expect(screen.getByRole('dialog').textContent).toContain('Aliceの追加情報');
    click('common.close');

    act(() => {
      state.setMatchingSettings({
        caution: {
          candidateThreshold: 2,
          cautionUsers: [{ username: 'Carol', accountId: 'carol' }],
        },
      });
    });
    const carol = details('Carol');
    expect(within(carol).getByText(expectedMessage('ApplicantDataPage.cautionUser'))).toBeTruthy();
    click('common.close');
    const bob = details('Bob');
    expect(within(bob).getByText('Alpha、Beta')).toBeTruthy();
    expect(
      within(bob).getByText(
        expectedMessage('ApplicantDataPage.ngReason', { names: 'Alpha、Beta' }),
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: expectedMessage('ApplicantDataPage.copyValueAriaLabel', { label: '備考' }),
      }),
    ).toBeNull();
    click('common.close');
  });
});

describe('再取込のdraftと読み込み・session変更', () => {
  it('再取込formは未編集なら閉じられ、draftがある場合は破棄確認を取る', async () => {
    await mount();
    click('ApplicantDataPage.reimport');
    expect(button('ImportPage.selectTsv')).toBeTruthy();
    click('ApplicantDataPage.closeImport');
    expect(
      screen.queryByRole('button', { name: expectedMessage('ImportPage.selectTsv') }),
    ).toBeNull();
    click('ApplicantDataPage.reimport');
    const selected = new File([], 'replacement.tsv');
    Object.defineProperty(selected, 'text', {
      value: async () => '名前\tX ID\n再取込の応募者\treplacement',
    });
    const fileInput = document.querySelector('input[type="file"]');
    if (!fileInput) throw new Error('expected file input');
    fireEvent.change(fileInput, {
      target: { files: [selected] },
    });
    await settle();
    click('ApplicantDataPage.closeImport');
    alertContains('DataManagementPage.discardImportDraftMessage');
    click('common.cancel');
    expect(button('ImportPage.reselectTsv')).toBeTruthy();
    click('ApplicantDataPage.closeImport');
    click('DataManagementPage.discardImportDraftConfirm');
    expect(
      screen.queryByRole('button', { name: expectedMessage('ImportPage.reselectTsv') }),
    ).toBeNull();
    expect(onDraft.mock.calls.at(-1)).toEqual([false]);
    expect(onImport).not.toHaveBeenCalled();
  });

  it('再取込の読込み中は親busyを維持し、解析後の値を取込callbackへ渡す', async () => {
    await mount();
    click('ApplicantDataPage.reimport');
    const pending = deferred<string>();
    const selected = new File([], 'replacement.tsv');
    Object.defineProperty(selected, 'text', { value: () => pending.promise });
    const fileInput = document.querySelector('input[type="file"]');
    if (!fileInput) throw new Error('expected file input');
    fireEvent.change(fileInput, {
      target: { files: [selected] },
    });
    await settle();
    expect(onBusy.mock.calls).toEqual([[false], [true]]);
    await act(async () => {
      pending.resolve('名前\tX ID\n再取込の応募者\treplacement');
    });
    click('ImportPage.importCount', { count: 1 });
    await settle();
    expect(onImport).toHaveBeenCalledOnce();
    expect(onImport.mock.calls[0][0][0]).toMatchObject({
      name: '再取込の応募者',
      x_id: 'replacement',
    });
    expect(state.applicants).toHaveLength(3);
    expect(onBusy.mock.calls).toEqual([[false], [true], [false], [true], [false]]);
  });

  it('session変更で詳細・filter・表示列dialogを解除し、新しい一覧を表示する', async () => {
    await mount();
    click('ApplicantDataPage.cautionCount', { count: 1 });
    details('Bob');
    click('common.close');
    click('ApplicantDisplayColumns.addButton');
    await act(async () => {
      await state.discardCurrentSession();
    });
    await act(async () => {
      await state.startNewImportSession([makeApplicants()[2]]);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row('Carol')).toBeTruthy();
    expect(screen.queryByText(expectedMessage('ApplicantDataPage.noMatchingData'))).toBeNull();
  });
});

describe('並行する削除と旧接続の完了', () => {
  it('並行する2件の削除と再読込みが両方失敗しても、保存されていない削除を一覧へ残さない', async () => {
    await mount({ locked: true });
    const original = structuredClone(state.applicants);
    const winners = structuredClone(state.currentWinners);
    const first = deferred();
    const second = deferred();
    boundary.native.mockImplementation((command: string, args: Record<string, unknown>) =>
      command === 'delete_applicant_atomic'
        ? args.applicantId === 2
          ? first.promise
          : second.promise
        : Promise.resolve(nativeCommand(command)),
    );
    boundary.read.mockRejectedValue(new Error('保存状態の読取り不能'));
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
    click('common.delete');
    await settle();
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Carol' });
    click('common.delete');
    await settle();
    await act(async () => {
      first.reject(new Error('Bob削除不能'));
    });
    await act(async () => {
      second.reject(new Error('Carol削除不能'));
    });
    await settle();
    expect(state.applicants).toEqual(original);
    expect(state.currentWinners).toEqual(winners);
    expect(state.isLotteryResultCurrent).toBe(true);
    alertContains('ApplicantDataPage.deleteRecoveryFailed');
    expect(onBusy.mock.calls.at(-1)).toEqual([false]);
    click('common.close');
    expect(row('Bob')).toBeTruthy();
    expect(row('Carol')).toBeTruthy();
  });

  it('2件の削除は実際のqueueで直列化し、最後の保存が終わるまでbusyを解除しない', async () => {
    await mount();
    const first = deferred();
    const second = deferred();
    boundary.native.mockImplementation((command: string, args: Record<string, unknown>) =>
      command === 'delete_applicant_atomic'
        ? args.applicantId === 2
          ? first.promise
          : second.promise
        : Promise.resolve(nativeCommand(command)),
    );
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
    click('common.delete');
    await settle();
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Carol' });
    click('common.delete');
    await settle();
    expect(calls('delete_applicant_atomic')).toHaveLength(1);
    expect(state.applicants.map((user) => user.id)).toEqual([1, 2, 3]);
    await act(async () => {
      first.resolve();
    });
    expect(calls('delete_applicant_atomic').map(([, args]) => args.applicantId)).toEqual([2, 3]);
    expect(state.applicants.map((user) => user.id)).toEqual([1, 3]);
    expect(onBusy.mock.calls).toEqual([[false], [true]]);
    await act(async () => {
      second.resolve();
    });
    expect(state.applicants.map((user) => user.id)).toEqual([1]);
    expect(onBusy.mock.calls).toEqual([[false], [true], [false]]);
  });

  it.each(['resolve', 'reject'] as const)(
    '削除中の接続世代変更後は%s完了から旧通知やDB再読込を行わない',
    async (completion) => {
      await mount();
      const pending = deferred();
      holdCommand('delete_applicant_atomic', pending);
      click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
      click('common.delete');
      await settle();
      boundary.generation++;
      act(() => {
        state.setApplicants([makeApplicants()[2]]);
      });
      await act(async () => {
        if (completion === 'resolve') pending.resolve();
        else pending.reject(new Error('旧削除不能'));
      });
      expect(boundary.read).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.applicants.map((user) => user.id)).toEqual([3]);
      expect(onBusy.mock.calls).toEqual([[false], [true], [false]]);
    },
  );

  it('安定IDのない削除対象は保存せず、一覧を保持して対象未確定を通知する', async () => {
    boundary.applicants[1].id = undefined;
    await mount();
    click('ApplicantDataPage.deleteApplicantAriaLabel', { label: 'Bob' });
    click('common.delete');
    await settle();
    alertContains('ApplicantDataPage.targetUnavailable');
    expect(calls('delete_applicant_atomic')).toHaveLength(0);
    expect(state.applicants).toHaveLength(3);
    click('common.close');
    expect(row('Bob')).toBeTruthy();
  });
});

// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { type ComponentProps, createContext, useCallback, useContext, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyColumnMapping } from '@/features/import/utils/importFormat';
import type { AppContextType } from '@/stores/AppContext';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import { DEFAULT_SESSION_WORKFLOW_STATE } from '@/types/sessionWorkflow';
import type { PageType } from './appNavigation';
import { DataManagementPage } from './DataManagementPage';

type ContextState = Pick<
  AppContextType,
  | 'activePage'
  | 'applicants'
  | 'casts'
  | 'currentWinners'
  | 'matchingResultState'
  | 'isLotteryResultCurrent'
  | 'sessionWorkflow'
  | 'isLotteryInputReadOnly'
  | 'hasSavedSessionResult'
>;
type Props = ComponentProps<typeof DataManagementPage>;
type ChildProps = {
  onImportUsers?: Props['onImportUsers'];
  onDraftChange?: (draft: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onOpeningChange?: (busy: boolean) => void;
  onOpened?: () => void;
  onBackToStart?: () => void;
};
const boundary = vi.hoisted(() => ({ child: vi.fn(), navigate: vi.fn(), importUsers: vi.fn() }));
const FixtureContext = createContext<(ContextState & Pick<AppContextType, 'setActivePage'>) | null>(
  null,
);
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const context = useContext(FixtureContext);
    if (!context) throw new Error('応募管理fixtureのContextがありません');
    return context;
  },
}));

function Child({ name, props }: { name: string; props: ChildProps }) {
  boundary.child(name, props);
  return (
    <section data-testid="child">
      {name}
      <button type="button" onClick={() => (props.onBusyChange ?? props.onOpeningChange)?.(true)}>
        子の処理開始
      </button>
      <button type="button" onClick={() => (props.onBusyChange ?? props.onOpeningChange)?.(false)}>
        子の処理終了
      </button>
      <button type="button" onClick={() => props.onDraftChange?.(true)}>下書き作成</button>
      <button type="button" onClick={() => props.onDraftChange?.(false)}>下書き解除</button>
      <button type="button" onClick={() => props.onImportUsers?.(users(), 'lottery')}>取込確定</button>
      <button type="button" onClick={() => props.onOpened?.()}>保存結果開始</button>
      <button type="button" onClick={() => props.onBackToStart?.()}>子の開始画面へ</button>
    </section>
  );
}
vi.mock('@/features/applicants/components/ApplicantDataPage', () => ({
  ApplicantDataPage: (props: ChildProps) => <Child name="import" props={props} />,
}));
vi.mock('@/features/import/components/ImportPage', () => ({
  ImportPage: (props: ChildProps) => <Child name="importNew" props={props} />,
}));
vi.mock('@/features/lottery/components/LotteryPage', () => ({
  LotteryPage: (props: ChildProps) => <Child name="lottery" props={props} />,
}));
vi.mock('@/features/matching/components/MatchingPage', () => ({
  MatchingPage: (props: ChildProps) => <Child name="matching" props={props} />,
}));
vi.mock('./DataManagementStartPages', async (original) => {
  const actual =
    await original<typeof import('./DataManagementStartPages')>();
  return {
    ...actual,
    SavedLotteryStartPage: (props: ChildProps) => <Child name="savedLottery" props={props} />,
    MatchingHistoryPage: (props: ChildProps) => <Child name="matchingHistory" props={props} />,
  };
});

let input: ContextState;
let update: (patch: Partial<ContextState>) => void;
let restoreDom = () => {};
function users(): UserBean[] {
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
function casts(): CastBean[] {
  return [{ id: 1, name: 'Alpha', is_present: true }];
}
function Harness(props: Partial<Props>) {
  const [value, setValue] = useState(input);
  update = (patch) => setValue((current) => ({ ...current, ...patch }));
  const navigate = useCallback((page: PageType) => {
    boundary.navigate(page);
    setValue((current) => ({ ...current, activePage: page }));
  }, []);
  return (
    <FixtureContext.Provider value={{ ...value, setActivePage: navigate }}>
      <DataManagementPage onImportUsers={boundary.importUsers} {...props} />
    </FixtureContext.Provider>
  );
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function childClick(label: string) {
  fireEvent.click(within(screen.getByTestId('child')).getByRole('button', { name: label }));
}
async function settle() {
  await act(async () => {});
}
async function change(patch: Partial<ContextState>) {
  await act(async () => update(patch));
}
function childProps(name: string) {
  const calls = boundary.child.mock.calls.filter((call) => call[0] === name);
  const last = calls.at(-1);
  if (!last) throw new Error(`expected child call for ${name}`);
  return last[1] as ChildProps;
}

beforeEach(() => {
  vi.clearAllMocks();
  input = {
    activePage: 'import',
    applicants: users(),
    casts: casts(),
    currentWinners: [],
    matchingResultState: {
      result: null,
      tableSlots: undefined,
      isLocked: false,
      isSaved: false,
      error: null,
      scoreSummary: null,
    },
    isLotteryResultCurrent: false,
    sessionWorkflow: { ...DEFAULT_SESSION_WORKFLOW_STATE },
    isLotteryInputReadOnly: false,
    hasSavedSessionResult: false,
  };
  restoreDom = installDomInteractionBoundary();
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
});

describe('応募管理の親画面の工程遷移・未保存・処理中制御', () => {
  it('工程routing・戻る操作・外部navigate・新規取込専用callbackを接続する', () => {
    input.activePage = 'eventManagement';
    const { unmount } = render(<Harness />);
    expect(screen.queryByTestId('child')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    unmount();

    input.activePage = 'dataManagement';
    input.currentWinners = [];
    input.isLotteryResultCurrent = false;
    const extNavigate = vi.fn();
    const view = render(<Harness page="import" onNavigate={extNavigate} />);
    expect(screen.getByTestId('child').textContent).toContain('import');
    click('DataManagementStart.openLottery');
    expect(extNavigate).toHaveBeenCalledExactlyOnceWith('lottery');
    expect(boundary.navigate).not.toHaveBeenCalled();
    view.unmount();

    const onImportNewUsers = vi.fn();
    input.activePage = 'importNew';
    const newView = render(<Harness onImportNewUsers={onImportNewUsers} />);
    childClick('取込確定');
    expect(onImportNewUsers).toHaveBeenCalledExactlyOnceWith(users(), 'lottery');
    expect(boundary.importUsers).not.toHaveBeenCalled();
    click('DataManagementStart.backToStart');
    expect(boundary.navigate).toHaveBeenLastCalledWith('dataManagement');
    newView.unmount();

    input.activePage = 'savedLottery';
    render(<Harness />);
    childClick('保存結果開始');
    expect(boundary.navigate).toHaveBeenLastCalledWith('lottery');
    click('DataManagementStart.backToApplicantData');
    expect(boundary.navigate).toHaveBeenLastCalledWith('import');
  });

  it('取込callback・初期データ・下書き状態を子へ渡し、処理中はnavigationをロックして破棄時にbusyを解除する', () => {
    const initialImportData = {
      headers: ['氏名'],
      sourceRows: [],
      fileName: 'applicants.tsv',
      mapping: createEmptyColumnMapping(),
    };
    const busy = vi.fn();
    const unsaved = vi.fn();
    const view = render(
      <Harness
        initialImportData={initialImportData}
        onBusyChange={busy}
        onUnsavedChange={unsaved}
      />,
    );
    expect(childProps('import')).toMatchObject({ initialImportData, hasUnsavedImportDraft: false });
    childClick('取込確定');
    expect(boundary.importUsers).toHaveBeenCalledExactlyOnceWith(users(), 'lottery');
    childClick('下書き作成');
    expect(childProps('import')).toMatchObject({ hasUnsavedImportDraft: true });
    expect(unsaved).toHaveBeenLastCalledWith(true);

    childClick('子の処理開始');
    expect(busy.mock.calls).toEqual([[false], [true]]);
    for (const control of within(screen.getByRole('navigation')).getAllByRole('button')) {
      expect(control).toHaveProperty('disabled', true);
      fireEvent.click(control);
    }
    expect(boundary.navigate).not.toHaveBeenCalled();
    view.unmount();
    expect(busy).toHaveBeenLastCalledWith(false);
    expect(unsaved).toHaveBeenLastCalledWith(false);
  });

  it('抽選・マッチングの未保存状態と保存完了による解除を親へ通知する', async () => {
    input.currentWinners = users();
    input.isLotteryResultCurrent = true;
    const unsaved = vi.fn();
    render(<Harness onUnsavedChange={unsaved} />);
    expect(unsaved).toHaveBeenLastCalledWith(true);
    await change({ isLotteryInputReadOnly: true });
    expect(unsaved).toHaveBeenLastCalledWith(false);
    await change({
      isLotteryInputReadOnly: false,
      matchingResultState: {
        ...input.matchingResultState,
        result: new Map([['alice', []]]),
        isLocked: true,
        isSaved: false,
      },
    });
    expect(unsaved).toHaveBeenLastCalledWith(true);
    await change({ hasSavedSessionResult: true });
    expect(unsaved).toHaveBeenLastCalledWith(false);
  });

  it.each(['lottery', 'matching'] as const)(
    '本人確認に問題がある場合は%sを生成せず取込画面へ戻す',
    async (page) => {
      input.activePage = page;
      input.applicants = [{ ...users()[0], x_id: '' }];
      input.currentWinners = users();
      input.isLotteryResultCurrent = true;
      render(<Harness />);
      await settle();
      expect(boundary.child.mock.calls.some((call) => call[0] === page)).toBe(false);
      expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('import');
      expect(screen.getByRole('alert').textContent).toContain(
        expectedMessage('DataManagementPage.identityIssueRows', { rows: '1' }),
      );
      expect(button('DataManagementStart.openLottery')).toHaveProperty('disabled', true);
    },
  );

  it('前提を満たさないmatching直接入場・M000・応募者なし・保存済みsessionを適切に制御する', async () => {
    input.applicants = [];
    const emptyView = render(<Harness />);
    expect(button('DataManagementStart.openLottery')).toHaveProperty('disabled', true);
    emptyView.unmount();

    input.applicants = users();
    input.activePage = 'matching';
    input.isLotteryResultCurrent = false;
    input.currentWinners = users();
    const staleView = render(<Harness />);
    await settle();
    expect(boundary.navigate).toHaveBeenCalledWith('lottery');
    staleView.unmount();

    boundary.navigate.mockClear();
    boundary.child.mockClear();
    input.activePage = 'matching';
    input.sessionWorkflow.matchingTypeCode = 'M000';
    input.isLotteryResultCurrent = true;
    const m000View = render(<Harness />);
    await settle();
    expect(boundary.child.mock.calls.some((call) => call[0] === 'matching')).toBe(false);
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('lottery');
    expect(
      screen.queryByRole('button', { name: expectedMessage('DataManagementStart.openMatching') }),
    ).toBeNull();
    m000View.unmount();

    boundary.navigate.mockClear();
    input.activePage = 'lottery';
    input.sessionWorkflow.matchingTypeCode = 'M001';
    input.hasSavedSessionResult = true;
    render(<Harness />);
    expect(button('DataManagementStart.openMatching')).toHaveProperty('disabled', true);
    click('DataManagementStart.openMatching');
    expect(boundary.navigate).not.toHaveBeenCalled();
  });

  it('抽選開始前の条件チェック・上書き警告・取込下書き破棄確認を順に調停する', async () => {
    // 出席キャストなしはerrorで進行拒否
    input.casts[0].is_present = false;
    const noCast = render(<Harness />);
    click('DataManagementStart.openLottery');
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('dataManagementNavigation.noAttendingCasts'),
    );
    expect(button('DataManagementPage.proceed')).toHaveProperty('disabled', true);
    click('common.close');
    noCast.unmount();

    // M000は出席キャストなしでも直進
    input.casts = [];
    input.sessionWorkflow.matchingTypeCode = 'M000';
    const m000 = render(<Harness />);
    click('DataManagementStart.openLottery');
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('lottery');
    expect(screen.queryByRole('dialog')).toBeNull();
    m000.unmount();

    // 既存当選者の上書き警告＋取込下書き破棄確認の連鎖とキャンセル
    boundary.navigate.mockClear();
    input.casts = casts();
    input.sessionWorkflow.matchingTypeCode = 'M001';
    input.currentWinners = users();
    render(<Harness />);
    childClick('下書き作成');
    click('DataManagementStart.openLottery');
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('dataManagementNavigation.lotteryResultOverwrite', { count: 1 }),
    );
    click('common.cancel');
    expect(boundary.navigate).not.toHaveBeenCalled();

    click('DataManagementStart.openLottery');
    click('DataManagementPage.proceed');
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('DataManagementPage.discardImportDraftMessage'),
    );
    click('common.cancel');
    expect(boundary.navigate).not.toHaveBeenCalled();

    click('DataManagementStart.openLottery');
    click('DataManagementPage.proceed');
    click('DataManagementPage.discardImportDraftConfirm');
    expect(boundary.navigate).toHaveBeenCalledExactlyOnceWith('lottery');
  });

  it('読取専用noticeと未解決・削除済みキャスト参照警告を業務工程に限定して表示する', async () => {
    input.activePage = 'importNew';
    input.hasSavedSessionResult = true;
    input.applicants = [{ ...users()[0], x_id: '', casts: ['Missing'], cast_ids: [null] }];
    const nonWork = render(<Harness />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    nonWork.unmount();

    input.activePage = 'import';
    input.hasSavedSessionResult = true;
    input.matchingResultState.isSaved = true;
    input.applicants = [{ ...users()[0], casts: ['Unknown', 'Deleted'], cast_ids: [null, 9] }];
    render(<Harness />);
    expect(screen.getByRole('status').textContent).toContain(
      expectedMessage('DataManagementPage.savedMatchingReadOnlyDescription'),
    );
    const toggle = button('DataManagementPage.castReferenceTitle');
    const controlsId = toggle.getAttribute('aria-controls');
    expect(controlsId).not.toBeNull();
    const body = controlsId ? document.getElementById(controlsId) : null;
    expect(body).toHaveProperty('hidden', false);
    expect(body?.textContent).toContain(
      expectedMessage('DataManagementPage.castReferenceNames', { names: 'Unknown、Deleted' }),
    );
    fireEvent.click(toggle);
    expect(body).toHaveProperty('hidden', true);
    await change({ applicants: [{ ...users()[0], casts: ['Other'], cast_ids: [null] }] });
    expect(body).toHaveProperty('hidden', false);
    expect(body?.textContent).toContain('Other');
  });
});

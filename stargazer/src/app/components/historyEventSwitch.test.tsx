// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '@/app/App';
import { runMatching } from '@/features/matching/utils/matchingIo';
import {
  buildMatchingResultSnapshot,
  type EventSavedMatchingResultDetail,
  type EventSavedMatchingResultSummary,
} from '@/lib/db/repositories/matchingRepository';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';

const boundary = vi.hoisted(() => ({
  event: null as string | null,
  generation: 1,
  invoke: vi.fn(),
  initialize: vi.fn(),
  openEvent: vi.fn(),
  closeEvent: vi.fn(),
  details: {} as Record<string, EventSavedMatchingResultDetail>,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: boundary.invoke, isTauri: () => false }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {}, destroy: vi.fn() }),
}));
vi.mock('@/lib/db/initializer', () => ({
  initializeApp: boundary.initialize,
  saveLastLocation: async () => true,
  clearSavedLocation: async () => true,
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentSessionTimestamp: () => null,
  getCurrentConnectionGeneration: () => boundary.generation,
  getCurrentEventConnectionGeneration: () => boundary.generation,
  openEvent: boundary.openEvent,
  closeEvent: boundary.closeEvent,
}));

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function summary(eventName: string): EventSavedMatchingResultSummary {
  return {
    savedResultId: 1,
    label: `${eventName}の保存結果`,
    matchingTypeCode: 'M001',
    winnerCount: 1,
    createdAt: '2026-10-20 12:00',
  };
}
function makeDetail(eventName: string): EventSavedMatchingResultDetail {
  const winners = [
    {
      id: 1,
      name: `${eventName}の応募者`,
      x_id: eventName.toLowerCase(),
      casts: [`${eventName}の保存時キャスト`],
      cast_ids: [1],
      preference_mode: 'ranked' as const,
      raw_extra: [],
    },
  ];
  const casts = [{ id: 1, name: `${eventName}の保存時キャスト`, is_present: true }];
  const computed = runMatching(winners, casts, 'M001', { rotationCount: 1, totalTables: 1 });
  if (!computed.tableSlots || !computed.scoreSummary) throw new Error('expected matching result');
  return {
    ...summary(eventName),
    snapshot: buildMatchingResultSnapshot(
      winners,
      casts,
      computed.userMap,
      computed.tableSlots,
      computed.scoreSummary,
    ),
  };
}
function nativeCommand(command: string, args?: Record<string, unknown>) {
  if (command === 'list_events') return ['Alpha', 'Beta'];
  if (command === 'list_event_saved_matching_results') return [summary(args?.eventName as string)];
  if (command === 'get_event_saved_matching_result')
    return boundary.details[args?.eventName as string];
  if (command === 'get_event_meta' || command === 'get_event_meta_read_only')
    return { notes: `${args?.eventName ?? boundary.event}の説明`, photo_data_url: null };
  if (command === 'get_all_casts')
    return {
      casts: [
        {
          id: 1,
          name: `${boundary.event}の現在名簿`,
          group_name: null,
          is_attend: 0,
          photo_data_url: null,
          memo: null,
        },
      ],
      aliases: [],
      urls: [],
      ng_entries: [],
    };
  if (command === 'get_all_caution_users') return [];
  if (command === 'get_event_setting') return null;
  throw new Error(`未登録のfixture command: ${command}`);
}
async function settle() {
  await act(async () => {});
}
function button(key: string) {
  const scope =
    key === 'DataManagementStart.backToStart'
      ? within(
          screen.getByRole('navigation', {
            name: expectedMessage('DataManagementStart.workflowNavigation'),
          }),
        )
      : screen;
  return scope.getByRole('button', { name: expectedMessage(key) });
}
async function click(key: string) {
  await act(async () => {
    fireEvent.click(button(key));
  });
}
function resultButton(eventName = 'Alpha') {
  return screen.getByRole('button', { name: new RegExp(`${eventName}の保存結果`) });
}
async function openHistory() {
  await click('AppContainer.dataManagement');
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(expectedMessage('DataManagementStart.matchingHistoryTitle')),
      }),
    );
  });
}
async function selectEvent(eventName: string) {
  await click('AppContainer.eventManagement');
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: eventName }));
  });
  await click('EventManagementPage.switchAction');
  await click('EventManagementPage.switchConfirm');
  expect(boundary.event).toBe(eventName);
  expect(
    screen.getByRole('button', {
      name: expectedMessage('EventManagementPage.currentEventAriaLabel', { eventName }),
    }),
  ).toBeTruthy();
}
function holdAlpha<T>(command: string, pending: ReturnType<typeof deferred<T>>) {
  boundary.invoke.mockImplementation(async (name: string, args?: Record<string, unknown>) =>
    name === command && args?.eventName === 'Alpha' ? pending.promise : nativeCommand(name, args),
  );
}
let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  boundary.event = null;
  boundary.generation = 1;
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
  boundary.details = { Alpha: makeDetail('Alpha'), Beta: makeDetail('Beta') };
  boundary.initialize.mockResolvedValue({
    events: ['Alpha', 'Beta'],
    lastUsedEvent: 'Alpha',
    startupSessionCleanupError: null,
  });
  boundary.openEvent.mockImplementation(async (eventName: string) => {
    boundary.event = eventName;
    boundary.generation++;
  });
  boundary.closeEvent.mockImplementation(async () => {
    boundary.event = null;
    boundary.generation++;
  });
  boundary.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) =>
    nativeCommand(command, args),
  );
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.restoreAllMocks();
});

// SG-02／SG-08: 実shell・Provider・履歴画面・repositoryを接続し、native I/Oだけを制御する。
// event切替は実画面から行い、部品単体の非到達な状態を製品欠陥として固定しない。
describe('保存履歴からのイベント切替と次の利用', () => {
  it('旧詳細の完了が遅れても、別イベントで同じ保存IDの履歴を開いて一覧へ戻れる', async () => {
    render(<App />);
    await settle();
    await openHistory();
    const pending = deferred<EventSavedMatchingResultDetail>();
    holdAlpha('get_event_saved_matching_result', pending);
    await act(async () => {
      fireEvent.click(resultButton());
    });
    expect(resultButton()).toHaveProperty('disabled', true);
    await selectEvent('Beta');
    await openHistory();
    expect(resultButton('Beta')).toHaveProperty('disabled', false);
    await act(async () => {
      fireEvent.click(resultButton('Beta'));
    });
    expect(screen.getByRole('heading', { name: 'Betaの保存結果' })).toBeTruthy();
    expect(screen.getAllByText('Betaの保存時キャスト').length).toBeGreaterThan(0);
    expect(screen.queryByText('Betaの現在名簿')).toBeNull();
    await act(async () => {
      pending.resolve(boundary.details.Alpha);
    });
    expect(screen.getByRole('heading', { name: 'Betaの保存結果' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Alphaの保存結果' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await click('MatchingHistory.backToList');
    await waitFor(() => expect(document.activeElement).toBe(resultButton('Beta')));
    expect(resultButton('Beta')).toHaveProperty('disabled', false);
    await click('DataManagementStart.backToStart');
    expect(
      screen.getByRole('button', {
        name: new RegExp(expectedMessage('DataManagementStart.newImportTitle')),
      }),
    ).toBeTruthy();
  });

  it('旧一覧の失敗が遅れても別イベントの保存一覧と開始画面の操作を維持する', async () => {
    render(<App />);
    await settle();
    const pending = deferred<EventSavedMatchingResultSummary[]>();
    holdAlpha('list_event_saved_matching_results', pending);
    await openHistory();
    expect(screen.getByRole('status').textContent).toContain(expectedMessage('common.loading'));
    await selectEvent('Beta');
    await openHistory();
    expect(resultButton('Beta')).toHaveProperty('disabled', false);
    await act(async () => {
      pending.reject(new Error('旧イベントの一覧読込失敗'));
    });
    expect(resultButton('Beta')).toHaveProperty('disabled', false);
    expect(screen.queryByRole('button', { name: /Alphaの保存結果/ })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('同じイベントへ再訪して一覧へ戻った後も、初回詳細の遅延完了で開き直しや旧通知を行わない', async () => {
    render(<App />);
    await settle();
    await openHistory();
    const pending = deferred<EventSavedMatchingResultDetail>();
    let held = false;
    boundary.invoke.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'get_event_saved_matching_result' && args?.eventName === 'Alpha' && !held) {
        held = true;
        return pending.promise;
      }
      return nativeCommand(name, args);
    });
    await act(async () => {
      fireEvent.click(resultButton());
    });
    expect(resultButton()).toHaveProperty('disabled', true);
    await selectEvent('Beta');
    await selectEvent('Alpha');
    await openHistory();
    expect(resultButton()).toHaveProperty('disabled', false);
    await act(async () => {
      fireEvent.click(resultButton());
    });
    expect(screen.getByRole('heading', { name: 'Alphaの保存結果' })).toBeTruthy();
    await click('MatchingHistory.backToList');
    await waitFor(() => expect(document.activeElement).toBe(resultButton()));
    await act(async () => {
      pending.resolve(boundary.details.Alpha);
    });
    expect(screen.queryByRole('heading', { name: 'Alphaの保存結果' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(resultButton());
  });

  it('詳細読込・一覧読込の失敗通知を閉じた後は再試行でき、名簿ではなく保存時の情報を表示する', async () => {
    render(<App />);
    await settle();
    let listFailed = false;
    boundary.invoke.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'list_event_saved_matching_results' && !listFailed) {
        listFailed = true;
        throw new Error('一時的な一覧読込失敗');
      }
      return nativeCommand(name, args);
    });
    await openHistory();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingHistory.loadFailed'),
    );
    await click('common.close');
    await click('DataManagementStart.backToStart');
    await openHistory();

    boundary.invoke.mockRejectedValueOnce(new Error('一時的な詳細読込失敗'));
    await act(async () => {
      fireEvent.click(resultButton());
    });
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingHistory.detailLoadFailed'),
    );
    await click('common.close');
    expect(resultButton()).toHaveProperty('disabled', false);
    await act(async () => {
      fireEvent.click(resultButton());
    });
    expect(screen.getByRole('heading', { name: 'Alphaの保存結果' })).toBeTruthy();
    expect(screen.getAllByText('Alphaの保存時キャスト').length).toBeGreaterThan(0);
    expect(screen.queryByText('Alphaの現在名簿')).toBeNull();
  });

  it('保存snapshotが不正でも一覧へ戻って別イベントの有効な履歴を参照できる', async () => {
    render(<App />);
    await settle();
    await openHistory();
    const valid = boundary.details.Alpha;
    boundary.details.Alpha = { ...valid, snapshot: { ...valid.snapshot, casts: [] } };
    await act(async () => {
      fireEvent.click(resultButton());
    });
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingHistory.invalidSnapshot'),
    );
    await click('MatchingHistory.backToList');
    await waitFor(() => expect(document.activeElement).toBe(resultButton()));
    await selectEvent('Beta');
    await openHistory();
    await act(async () => {
      fireEvent.click(resultButton('Beta'));
    });
    expect(screen.getByRole('heading', { name: 'Betaの保存結果' })).toBeTruthy();
    expect(screen.getAllByText('Betaの保存時キャスト').length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAttendanceState } from '@/features/attendance/hooks/useAttendanceState';
import type { CastAttendanceRecord } from '@/features/attendance/types/attendance';
import {
  enqueueEventWrite,
  getRequiredEventContext,
  isEventRecoveryActive,
} from '@/lib/db/repositories/commandContext';
import { flushPendingPageCommits } from '@/lib/pageCommitRegistry';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean } from '@/types/entities';
import { AttendanceDateField } from './AttendanceDateField';
import { AttendancePage } from './AttendancePage';
import { AttendancePeriodDialog } from './AttendancePeriodDialog';

const boundary = vi.hoisted(() => ({
  event: 'event' as string | null,
  generation: 1,
  history: vi.fn(),
  dates: vi.fn(),
  hasDate: vi.fn(),
  record: vi.fn(),
  allCasts: vi.fn(),
  update: vi.fn(),
  setAll: vi.fn(),
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentEventConnectionGeneration: () => boundary.generation,
}));
vi.mock('@/lib/db/repositories/attendanceRepository', () => ({
  getCastAttendanceHistory: boundary.history,
  getCastAttendanceRecordDates: boundary.dates,
  hasCastAttendanceForDate: boundary.hasDate,
  recordCastAttendance: boundary.record,
}));
vi.mock('@/lib/db/repositories/castRepository', () => ({
  getAllCasts: boundary.allCasts,
  updateCastFields: boundary.update,
  setAllCastPresence: boundary.setAll,
}));
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const [casts, setCasts] = useState<CastBean[]>(makeCasts);
    return { currentEventName: boundary.event, casts, setCasts };
  },
}));

let restoreDom = () => {};
function makeCasts(): CastBean[] {
  return [
    { id: 1, name: 'Alpha', is_present: true, group_name: '一期' },
    { id: 2, name: 'Beta', is_present: false },
  ];
}
function makeHistory(): CastAttendanceRecord[] {
  return [{ recordedAt: '2026-10-08', castName: 'Alpha', attendanceCount: 1 }];
}

beforeEach(() => {
  vi.resetAllMocks();
  boundary.event = 'event';
  boundary.generation = 1;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-08T12:00:00+09:00'));
  boundary.history.mockResolvedValue(makeHistory());
  boundary.dates.mockResolvedValue(['2026-10-08']);
  boundary.hasDate.mockResolvedValue(false);
  boundary.record.mockResolvedValue(undefined);
  boundary.update.mockResolvedValue(undefined);
  boundary.setAll.mockResolvedValue(undefined);
  boundary.allCasts.mockResolvedValue(makeCasts());
  restoreDom = installDomInteractionBoundary();
});
afterEach(() => {
  cleanup();
  restoreDom();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
function renderState(event: string | null = 'event') {
  return renderHook(
    ({ eventName }) => {
      const [casts, setCasts] = useState<CastBean[]>(makeCasts);
      return {
        attendance: useAttendanceState({ currentEventName: eventName, casts, setCasts }),
        casts,
      };
    },
    { initialProps: { eventName: event } },
  );
}
async function preparedSave() {
  const hook = renderState();
  await settle();
  act(() => {
    hook.result.current.attendance.handleOpenSaveModal();
  });
  await settle();
  return hook;
}

describe('実際の出欠画面から表示・入力・保存への接続', () => {
  it('個別・一括の出欠操作を保存へ接続し、件数と所属表示を更新する', async () => {
    render(<AttendancePage />);
    await settle();
    expect(screen.getByText('一期')).toBeDefined();
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('AttendanceSetupView.markPresent', { castName: 'Beta' }),
      }),
    );
    await settle();
    expect(boundary.update).toHaveBeenCalledExactlyOnceWith(2, { is_present: true });
    expect(
      screen.getByText(expectedMessage('AttendanceSetupView.presentCount', { count: 2 })),
    ).toBeDefined();
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('AttendanceSetupView.markAbsent', { castName: 'Alpha' }),
      }),
    );
    await settle();
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('AttendanceSetupView.allPresent') }),
    );
    await settle();
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('AttendanceSetupView.allAbsent') }),
    );
    await settle();
    expect(boundary.setAll.mock.calls).toEqual([[true], [false]]);
  });

  it('日付入力・既存記録の確認・上書き保存をactual hookへ渡す', async () => {
    boundary.hasDate.mockResolvedValue(true);
    render(<AttendancePage />);
    await settle();
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('AttendanceSetupView.recordAttendance') }),
    );
    await settle();
    const dialog = screen.getByRole('dialog');
    const input = within(dialog).getByLabelText(expectedMessage('SaveAttendanceModal.recordDate'));
    fireEvent.change(input, { target: { value: '20260230' } });
    expect(within(dialog).getByRole('alert').textContent).toBe(
      expectedMessage('SaveAttendanceModal.invalidDate'),
    );
    const form = dialog.querySelector('form');
    if (!form) throw new Error('expected form');
    fireEvent.submit(form);
    expect(boundary.record).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '20261008' } });
    await settle();
    expect(
      within(dialog).getByText(expectedMessage('SaveAttendanceModal.overwriteNote')),
    ).toBeDefined();
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: expectedMessage('SaveAttendanceModal.overwriteSave'),
      }),
    );
    await settle();
    expect(boundary.record).toHaveBeenCalledExactlyOnceWith([1], '2026-10-08');
    expect(boundary.history).toHaveBeenCalledTimes(2);
    expect(screen.getByText(expectedMessage('useAttendanceState.saveSucceeded'))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.close') }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('保存取消しとEscapeは記録を作らず、再表示時に確認をやり直す', async () => {
    render(<AttendancePage />);
    await settle();
    const open = screen.getByRole('button', {
      name: expectedMessage('AttendanceSetupView.recordAttendance'),
    });
    fireEvent.click(open);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.cancel') }));
    fireEvent.click(open);
    await settle();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(boundary.record).not.toHaveBeenCalled();
  });

  it('タブのキーボード操作は対応するtabへfocusと選択表示を移す', async () => {
    render(<AttendancePage />);
    await settle();
    const setup = screen.getByRole('tab', { name: expectedMessage('AttendancePage.setupTab') });
    const records = screen.getByRole('tab', { name: expectedMessage('AttendancePage.recordsTab') });
    fireEvent.keyDown(setup, { key: 'ArrowRight' });
    expect(records.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(records);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(records.id);
    fireEvent.keyDown(records, { key: 'Home' });
    expect(setup.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(setup);
  });

  it('履歴matrixで期間を変更・取消し・resetし、表示値へ反映する', async () => {
    render(<AttendancePage />);
    await settle();
    fireEvent.click(
      screen.getByRole('tab', { name: expectedMessage('AttendancePage.recordsTab') }),
    );
    expect(
      screen.getByRole('cell', {
        name: expectedMessage('AttendanceRecordsView.cellLabel', {
          date: '2026-10-08',
          castName: 'Alpha',
          status: expectedMessage('AttendanceRecordsView.present'),
        }),
      }),
    ).toBeDefined();
    const period = () =>
      screen.getByRole('button', {
        name: expectedMessage('AttendanceRecordsView.openPeriodDialog', {
          period: expectedMessage('AttendanceRecordsView.allPeriod'),
        }),
      });
    fireEvent.click(period());
    let dialog = screen.getByRole('dialog');
    fireEvent.change(
      within(dialog).getByLabelText(expectedMessage('AttendancePeriodDialog.startDate')),
      { target: { value: '20261009' } },
    );
    fireEvent.change(
      within(dialog).getByLabelText(expectedMessage('AttendancePeriodDialog.endDate')),
      { target: { value: '20261008' } },
    );
    expect(within(dialog).getByRole('alert').textContent).toBe(
      expectedMessage('AttendancePeriodDialog.invalidRange'),
    );
    const form = dialog.querySelector('form');
    if (!form) throw new Error('expected form');
    fireEvent.submit(form);
    expect(screen.getByRole('dialog')).toBe(dialog);
    fireEvent.click(
      within(dialog).getByRole('button', { name: expectedMessage('AttendancePeriodDialog.reset') }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: expectedMessage('common.cancel') }));
    fireEvent.click(period());
    dialog = screen.getByRole('dialog');
    fireEvent.change(
      within(dialog).getByLabelText(expectedMessage('AttendancePeriodDialog.endDate')),
      { target: { value: '20261007' } },
    );
    fireEvent.click(
      within(dialog).getByRole('button', { name: expectedMessage('AttendancePeriodDialog.apply') }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('table').querySelectorAll('tbody td[aria-label]')).toHaveLength(0);
  });

  it('履歴読込失敗は記録tabへ表示し、イベント未選択時は操作画面を出さない', async () => {
    boundary.history.mockRejectedValueOnce(new Error('履歴不能'));
    const { rerender } = render(<AttendancePage />);
    await settle();
    fireEvent.click(
      screen.getByRole('tab', { name: expectedMessage('AttendancePage.recordsTab') }),
    );
    expect(screen.getByText(expectedMessage('AttendanceRecordsView.loadFailed'))).toBeDefined();
    boundary.event = null;
    rerender(<AttendancePage />);
    await settle();
    expect(screen.getByText(expectedMessage('common.eventNotOpen'))).toBeDefined();
    expect(screen.queryByRole('tablist')).toBeNull();
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
  });

  it('画面遷移は先行書込みを待ち、失敗はfalseへ伝え、unmountで登録を解除する', async () => {
    const { unmount } = render(<AttendancePage />);
    await settle();
    const pending = deferred<void>();
    const write = enqueueEventWrite('event', () => pending.promise);
    void write.catch(() => {});
    await settle();
    let commit = Promise.resolve(true);
    let complete = false;
    act(() => {
      commit = flushPendingPageCommits().then((success) => {
        complete = true;
        return success;
      });
    });
    await settle();
    expect(complete).toBe(false);
    await act(async () => {
      pending.reject(new Error('保存不能'));
      expect(await commit).toBe(false);
    });
    unmount();
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
  });
});

describe('非同期競合・失敗復元・イベント切替の境界', () => {
  it('未接続では履歴取得や書込みを開始せず、保存・再読込失敗と再試行を区別する', async () => {
    boundary.event = null;
    const disconnected = renderState('event');
    await settle();
    expect(disconnected.result.current.attendance.historyLoadStatus).toBe('failed');
    await act(async () => {
      await disconnected.result.current.attendance.handleTogglePresence(1, false);
      await disconnected.result.current.attendance.handleSave();
    });
    expect(boundary.history).not.toHaveBeenCalled();
    expect(boundary.update).not.toHaveBeenCalled();
    expect(boundary.record).not.toHaveBeenCalled();
    disconnected.unmount();

    boundary.event = 'event';
    for (const stage of ['save', 'reload'] as const) {
      const { result, unmount } = await preparedSave();
      if (stage === 'save') boundary.record.mockRejectedValueOnce(new Error('保存不能'));
      else boundary.history.mockRejectedValueOnce(new Error('再読込不能'));
      await act(async () => {
        await result.current.attendance.handleSave();
      });
      expect(result.current.attendance.alertMessage).toBe(
        expectedMessage(
          stage === 'save'
            ? 'useAttendanceState.saveFailed'
            : 'useAttendanceState.historyReloadFailed',
        ),
      );
      expect(result.current.attendance.historyLoadStatus).toBe(
        stage === 'save' ? 'ready' : 'failed',
      );
      unmount();
    }
  });

  it('保存中の再操作は書込を増やさず、日付確認失敗や旧日付照会の遅延応答で状態を壊さない', async () => {
    const pending = deferred<void>();
    boundary.record.mockReturnValueOnce(pending.promise);
    const { result } = await preparedSave();
    let saving = Promise.resolve();
    act(() => {
      saving = result.current.attendance.handleSave();
    });
    expect(result.current.attendance.saving).toBe(true);
    await act(async () => {
      await result.current.attendance.handleSave();
    });
    expect(boundary.record).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve();
      await saving;
    });
    expect(result.current.attendance.saving).toBe(false);

    boundary.hasDate.mockRejectedValueOnce(new Error('確認不能'));
    act(() => {
      result.current.attendance.handleOpenSaveModal();
      result.current.attendance.handleRecordDateChange('2026-10-09');
    });
    await settle();
    expect(result.current.attendance.dateRecordStatus).toBe('failed');
    await act(async () => {
      await result.current.attendance.handleSave();
    });
    expect(boundary.record).toHaveBeenCalledTimes(1);

    const slowCheck = deferred<boolean>();
    boundary.hasDate.mockReturnValueOnce(slowCheck.promise).mockResolvedValue(true);
    act(() => {
      result.current.attendance.handleRecordDateChange('2026-10-10');
    });
    act(() => {
      result.current.attendance.handleRecordDateChange('2026-10-11');
    });
    await settle();
    await act(async () => {
      slowCheck.resolve(false);
    });
    expect(result.current.attendance.dateRecordStatus).toBe('exists');
    expect(result.current.attendance.recordDate).toBe('2026-10-11');
  });

  it.each(['resolve', 'reject'] as const)(
    'イベント切替後の旧履歴・旧保存の%sは新イベントを上書きしない',
    async (outcome) => {
      const slowHistory = deferred<CastAttendanceRecord[]>();
      boundary.history.mockReturnValueOnce(slowHistory.promise);
      const { result, rerender } = renderState();
      await settle();
      boundary.event = 'other';
      boundary.generation += 1;
      boundary.history.mockResolvedValue([
        { recordedAt: '2026-10-09', castName: 'Beta', attendanceCount: 1 },
      ]);
      boundary.dates.mockResolvedValue(['2026-10-09']);
      rerender({ eventName: 'other' });
      await settle();
      await act(async () => {
        if (outcome === 'resolve') slowHistory.resolve(makeHistory());
        else slowHistory.reject(new Error('旧履歴失敗'));
      });
      expect(result.current.attendance.historyLoadStatus).toBe('ready');
      expect(result.current.attendance.attendanceDates).toEqual(['2026-10-09']);

      const slowSave = deferred<void>();
      boundary.record.mockReturnValueOnce(slowSave.promise);
      act(() => {
        result.current.attendance.handleOpenSaveModal();
      });
      await settle();
      let saving = Promise.resolve();
      act(() => {
        saving = result.current.attendance.handleSave();
      });
      boundary.event = 'third';
      boundary.generation += 1;
      rerender({ eventName: 'third' });
      await settle();
      await act(async () => {
        if (outcome === 'resolve') slowSave.resolve();
        else slowSave.reject(new Error('旧保存失敗'));
        await saving;
      });
      expect(result.current.attendance.alertMessage).toBeNull();
      expect(result.current.attendance.saving).toBe(false);
    },
  );

  it.each(['individual', 'all'] as const)(
    '%sの楽観更新失敗はDB値へ復元し、復元失敗・後続操作成功・接続変更と区別する',
    async (kind) => {
      const { result, rerender } = renderState();
      await settle();
      const targetMock = kind === 'individual' ? boundary.update : boundary.setAll;
      const operation = () =>
        kind === 'individual'
          ? result.current.attendance.handleTogglePresence(1, false)
          : result.current.attendance.handleSetAll(false);

      targetMock.mockRejectedValueOnce(new Error('保存不能'));
      await act(async () => {
        await operation();
      });
      expect(result.current.casts).toEqual(makeCasts());
      expect(result.current.attendance.alertMessage).toBe(
        expectedMessage('useAttendanceState.presenceRollback'),
      );

      targetMock.mockRejectedValueOnce(new Error('保存不能'));
      boundary.allCasts.mockRejectedValueOnce(new Error('復元不能'));
      await act(async () => {
        await operation();
      });
      expect(result.current.attendance.alertMessage).toBe(
        expectedMessage('useAttendanceState.presenceSaveFailed'),
      );
      expect(isEventRecoveryActive(getRequiredEventContext())).toBe(false);
      act(() => {
        result.current.attendance.setAlertMessage(null);
      });

      const staleFailure = deferred<void>();
      targetMock.mockReturnValueOnce(staleFailure.promise);
      let first = Promise.resolve();
      act(() => {
        first = operation();
      });
      await act(async () => {
        await result.current.attendance.handleSetAll(true);
      });
      boundary.allCasts.mockResolvedValue(
        makeCasts().map((cast) => ({ ...cast, is_present: true })),
      );
      await act(async () => {
        staleFailure.reject(new Error('旧保存失敗'));
        await first;
      });
      expect(result.current.casts.every((cast) => cast.is_present)).toBe(true);
      expect(result.current.attendance.alertMessage).toBeNull();

      targetMock.mockRejectedValueOnce(new Error('保存不能'));
      const slowRecovery = deferred<CastBean[]>();
      boundary.allCasts.mockReturnValueOnce(slowRecovery.promise);
      let recovery = Promise.resolve();
      act(() => {
        recovery = operation();
      });
      await settle();
      boundary.event = 'other';
      boundary.generation += 1;
      rerender({ eventName: 'other' });
      await settle();
      await act(async () => {
        slowRecovery.resolve(makeCasts());
        await recovery;
      });
      expect(result.current.attendance.alertMessage).toBeNull();
    },
  );

  it('復元読込中に別の書込みが完了した場合は再取得し、古い名簿を採用しない', async () => {
    const { result } = renderState();
    await settle();
    boundary.update.mockRejectedValueOnce(new Error('保存不能'));
    const old = deferred<CastBean[]>();
    boundary.allCasts
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce([{ ...makeCasts()[0], name: '更新名' }, makeCasts()[1]]);
    let restoring = Promise.resolve();
    act(() => {
      restoring = result.current.attendance.handleTogglePresence(1, false);
    });
    await settle();
    expect(isEventRecoveryActive(getRequiredEventContext())).toBe(true);
    await act(async () => {
      await enqueueEventWrite('event', async () => {});
      old.resolve(makeCasts());
      await restoring;
    });
    expect(boundary.allCasts).toHaveBeenCalledTimes(2);
    expect(result.current.casts[0].name).toBe('更新名');
    expect(isEventRecoveryActive(getRequiredEventContext())).toBe(false);
  });
});

function DateFieldHarness({
  initial = '2026-10-08',
  min,
  max,
  changed = () => {},
}: {
  initial?: string;
  min?: string;
  max?: string;
  changed?: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="record-date">日付</label>
      <AttendanceDateField
        id="record-date"
        value={value}
        onValueChange={(next) => {
          changed(next);
          setValue(next);
        }}
        min={min}
        max={max}
      />
      <button type="button">外部操作</button>
    </>
  );
}

describe('出欠日付欄のカスタムカレンダー境界', () => {
  const trigger = () =>
    screen.getByRole('button', { name: expectedMessage('SaveAttendanceModal.openCalendar') });
  const day = (value: string) => {
    const button = document.querySelector<HTMLButtonElement>(`[data-calendar-date="${value}"]`);
    if (!button) throw new Error(`expected calendar day button: ${value}`);
    return button;
  };

  it('キーボード移動・月末/閏年補正・範囲制限と外部操作でのクローズを正しく扱う', () => {
    const changed = vi.fn();
    const { unmount } = render(<DateFieldHarness initial="2024-02-29" changed={changed} />);
    fireEvent.click(trigger());
    expect(document.activeElement).toBe(day('2024-02-29'));
    fireEvent.keyDown(day('2024-02-29'), { key: 'PageDown', shiftKey: true });
    expect(document.activeElement).toBe(day('2025-02-28'));
    fireEvent.keyDown(day('2025-02-28'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(day('2025-03-01'));
    fireEvent.click(day('2025-03-01'));
    expect(changed).toHaveBeenCalledExactlyOnceWith('2025-03-01');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    unmount();

    render(<DateFieldHarness initial="2026-10-08" min="2026-10-12" max="2026-10-14" />);
    fireEvent.click(trigger());
    expect(document.activeElement).toBe(day('2026-10-12'));
    expect(day('2026-10-11').disabled).toBe(true);
    expect(day('2026-10-15').disabled).toBe(true);
    fireEvent.keyDown(day('2026-10-12'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(day('2026-10-12'));
    fireEvent.keyDown(day('2026-10-12'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(day('2026-10-14'));
    const outside = screen.getByRole('button', { name: '外部操作' });
    fireEvent.pointerDown(outside);
    act(() => {
      outside.focus();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('期間dialog内のEscapeはカレンダーだけを閉じ、両カレンダーは排他的に開閉する', () => {
    render(
      <AttendancePeriodDialog
        period={{ startDate: '2026-10-08', endDate: '2026-10-10' }}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const buttons = screen.getAllByRole('button', {
      name: expectedMessage('SaveAttendanceModal.openCalendar'),
    });
    fireEvent.click(buttons[0]);
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(buttons[0].getAttribute('aria-expanded')).toBe('false');
    expect(buttons[1].getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(day('2026-10-10'), { key: 'Escape' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(document.activeElement).toBe(buttons[1]);
  });
});

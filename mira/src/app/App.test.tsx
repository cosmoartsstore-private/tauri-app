// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
  invoke: vi.fn(),
}));

vi.mock('@/lib/commands', () => ({
  checkDueReminders: vi.fn(),
  dismissNotification: vi.fn(),
  getDayFocusData: vi.fn(),
  getMonthData: vi.fn(),
  getSettings: vi.fn(),
  getSnapshotSummary: vi.fn(),
  getStartupInfo: vi.fn(),
  getWeekLaneData: vi.fn(),
  markReviewSeen: vi.fn(),
  registerToStellarecord: vi.fn(),
  unregisterFromStellarecord: vi.fn(),
}));

vi.mock('@/features/calendar/api/calendarApi', () => ({
  addEvent: vi.fn(),
  refreshNotifications: vi.fn(),
  removeEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
}));

vi.mock('@/features/home/api/journalApi', () => ({
  addManualMarker: vi.fn(),
  removeManualMarker: vi.fn(),
  saveDayMemo: vi.fn(),
}));

vi.mock('@/features/settings/api/settingsApi', () => ({
  setSetting: vi.fn(),
  setViewHourRange: vi.fn(),
}));

import { stopReminderPolling } from '@/app/hooks/useReminderPolling';
import * as calendarApi from '@/features/calendar/api/calendarApi';
import * as journalApi from '@/features/home/api/journalApi';
import * as settingsApi from '@/features/settings/api/settingsApi';
import * as commands from '@/lib/commands';
import {
  activeTab,
  currentMonth,
  currentWeekStart,
  focusedDate,
  notifications,
  settings,
  stellaConnected,
} from '@/stores/store';
import type { DayFocusData, MiraSettings, WeekLaneData } from '@/types/mira';
import { App } from './App';

const DEFAULT_SETTINGS: MiraSettings = {
  font_family: 'Yomogi',
  font_scope: 'content_only',
  memo_max_length: 1000,
  transition_enabled: false,
  snapshot_enabled: true,
  onboarding_completed: true,
  reminder_sound_enabled: false,
  view_hour_start: 0,
  view_hour_end: 24,
  remind_minutes_before_default: 15,
};

const SAMPLE_WEEK: WeekLaneData = {
  hour_start: 18,
  hour_end: 24,
  lanes: [
    {
      date: '2026-06-01',
      weekday: 'MON',
      has_activity: true,
      visits: [
        {
          world_name: 'Starlight Cafe',
          color_hex: '#c87040',
          start_hour: 20,
          end_hour: 22,
          duration_min: 120,
          players: [{ user_id: 'usr_001', name: 'Alice' }],
        },
      ],
    },
    { date: '2026-06-02', weekday: 'TUE', has_activity: false, visits: [] },
    { date: '2026-06-03', weekday: 'WED', has_activity: false, visits: [] },
    { date: '2026-06-04', weekday: 'THU', has_activity: false, visits: [] },
    { date: '2026-06-05', weekday: 'FRI', has_activity: false, visits: [] },
    { date: '2026-06-06', weekday: 'SAT', has_activity: false, visits: [] },
    { date: '2026-06-07', weekday: 'SUN', has_activity: false, visits: [] },
  ],
};

const SAMPLE_DAY: DayFocusData = {
  date: '2026-06-01',
  date_label: '2026年6月1日 (月)',
  visits: SAMPLE_WEEK.lanes[0].visits,
  total_duration_min: 120,
  people_count: 1,
  photos: [{ file_path: 'C:/Pictures/VRChat/pic1.png', hour: 21 }],
  photo_count: 1,
  memo: 'Starlight Cafe で Alice と話した',
  memo_markers: [{ start: 0, end: 14, kind: 'world', text: 'Starlight Cafe' }],
  manual_markers: [],
  memokitto: [
    { label: 'Starlight Cafe', category: 'world' },
    { label: 'Alice', category: 'person' },
  ],
};

describe('Mira React 19 UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stopReminderPolling();
    activeTab.set('home');
    focusedDate.set(null);
    currentWeekStart.set('2026-06-01');
    currentMonth.set({ year: 2026, month: 6 });
    settings.set({ ...DEFAULT_SETTINGS });
    stellaConnected.set(false);
    notifications.set([]);

    vi.mocked(commands.getStartupInfo).mockResolvedValue({
      stella_connected: true,
      pending_notifications: [],
      pending_review: null,
      onboarding_needed: false,
    });
    vi.mocked(commands.getSettings).mockResolvedValue({ ...DEFAULT_SETTINGS });
    vi.mocked(commands.getWeekLaneData).mockResolvedValue(SAMPLE_WEEK);
    vi.mocked(commands.getDayFocusData).mockResolvedValue(SAMPLE_DAY);
    vi.mocked(commands.getMonthData).mockResolvedValue({
      year: 2026,
      month: 6,
      active_days: [1],
      events: [],
    });
    vi.mocked(commands.registerToStellarecord).mockResolvedValue('ok');
    vi.mocked(commands.checkDueReminders).mockResolvedValue([]);
    vi.mocked(calendarApi.refreshNotifications).mockResolvedValue([]);
    vi.mocked(settingsApi.setSetting).mockResolvedValue(undefined);
    vi.mocked(calendarApi.addEvent).mockResolvedValue(1);
    vi.mocked(journalApi.saveDayMemo).mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    stopReminderPolling();
    document.body.innerHTML = '';
  });

  it('起動後に週間タイムラインを描画し、日フォーカスと Esc 解除・タブ切替が動作する', async () => {
    render(<App />);

    // 週タイムラインのワールドブロックが表示される
    await waitFor(() => {
      expect(screen.getByText('Starlight Cafe')).toBeTruthy();
    });

    // アクティブ日ヘッダーをクリックして日別フォーカスへ入る
    const dayHead = document.querySelector<HTMLButtonElement>('.day-head[data-date="2026-06-01"]');
    expect(dayHead).not.toBeNull();
    if (dayHead) fireEvent.click(dayHead);

    await waitFor(() => {
      expect(screen.getByText('2026年6月1日 (月)')).toBeTruthy();
    });
    expect(screen.getByText('めもきっと')).toBeTruthy();
    expect(screen.getByText('1枚')).toBeTruthy();

    // Esc で週ビューへ戻る
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(focusedDate.get()).toBeNull();
    });

    // ナビバーで Calendar タブへ切り替えて予定追加フォームを開き登録できる
    const calTab = screen.getByRole('tab', { name: 'Calendar' });
    fireEvent.click(calTab);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'カレンダー' })).toBeTruthy();
    });

    const dayBtn = screen.getByRole('button', { name: '2026年6月1日に予定を追加' });
    fireEvent.click(dayBtn);

    const titleInput = screen.getByLabelText('予定のタイトル');
    fireEvent.change(titleInput, { target: { value: '定例イベント' } });
    fireEvent.click(screen.getByRole('button', { name: '追加' }));

    await waitFor(() => {
      expect(calendarApi.addEvent).toHaveBeenCalledWith(
        '定例イベント',
        '2026-06-01 12:00:00',
        15,
        false,
        null,
      );
    });
  });

  it('Settings タブで書体変更と StellaRecord 連携状態を表示・更新できる', async () => {
    vi.mocked(commands.getSettings)
      .mockResolvedValueOnce({ ...DEFAULT_SETTINGS })
      .mockResolvedValueOnce({ ...DEFAULT_SETTINGS, font_family: 'Kiwi Maru' });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Settings' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    });
    expect(screen.getByText('接続済み')).toBeTruthy();

    const fontSelect = document.querySelector<HTMLSelectElement>('#font-select');
    expect(fontSelect).not.toBeNull();
    if (fontSelect) {
      fireEvent.change(fontSelect, { target: { value: 'Kiwi Maru' } });
    }

    await waitFor(() => {
      expect(settingsApi.setSetting).toHaveBeenCalledWith('font_family', 'Kiwi Maru');
    });
  });

  it('StellaRecord 未接続時は空状態と再接続ボタンを表示する', async () => {
    vi.mocked(commands.getStartupInfo).mockResolvedValue({
      stella_connected: false,
      pending_notifications: [],
      pending_review: null,
      onboarding_needed: false,
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '再接続' })).toBeTruthy();
    });
  });

  it('未保存メモは Esc で週ビューへ戻るときに即時保存され、空文字で上書きされない', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Starlight Cafe')).toBeTruthy();
    });

    const dayHead = document.querySelector<HTMLButtonElement>('.day-head[data-date="2026-06-01"]');
    expect(dayHead).not.toBeNull();
    if (dayHead) fireEvent.click(dayHead);

    await waitFor(() => {
      expect(screen.getByText('2026年6月1日 (月)')).toBeTruthy();
    });

    const markerView = screen.getByRole('textbox', { name: 'メモ' });
    fireEvent.click(markerView);
    const textarea = document.querySelector<HTMLTextAreaElement>('.memo-textarea');
    expect(textarea).not.toBeNull();
    if (textarea) {
      fireEvent.change(textarea, { target: { value: 'Esc 前の未保存テキスト' } });
    }

    // 1 秒デバウンス完了前に Esc で週ビューへ戻る
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(journalApi.saveDayMemo).toHaveBeenCalledWith('2026-06-01', 'Esc 前の未保存テキスト');
    });

    // デバウンス相当の時間が経過しても空文字で上書きされないこと
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(journalApi.saveDayMemo).toHaveBeenCalledTimes(1);
    expect(journalApi.saveDayMemo).not.toHaveBeenCalledWith('2026-06-01', '');
  });

  it('カレンダーの detail→edit と list→detail 遷移でポップアップが閉じずに切り替わる', async () => {
    vi.mocked(commands.getMonthData).mockResolvedValue({
      year: 2026,
      month: 6,
      active_days: [1],
      events: [
        {
          id: 1,
          title: '予定A',
          scheduled_at: '2026-06-01 10:00:00',
          remind_minutes_before: 10,
          recurrence_kind: null,
        },
        {
          id: 2,
          title: '予定B',
          scheduled_at: '2026-06-01 11:00:00',
          remind_minutes_before: 15,
          recurrence_kind: null,
        },
        {
          id: 3,
          title: '予定C',
          scheduled_at: '2026-06-01 12:00:00',
          remind_minutes_before: 15,
          recurrence_kind: null,
        },
        {
          id: 4,
          title: '予定D',
          scheduled_at: '2026-06-01 13:00:00',
          remind_minutes_before: 30,
          recurrence_kind: 'weekly',
        },
      ],
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Calendar' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Calendar' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '+1 件' })).toBeTruthy();
    });

    // list ポップアップを開く → 予定D をクリックして detail へ遷移
    fireEvent.click(screen.getByRole('button', { name: '+1 件' }));
    const rowD = screen.getByRole('button', { name: /予定D/ });
    fireEvent.mouseDown(rowD);
    fireEvent.click(rowD);
    expect(screen.getByRole('button', { name: '編集' })).toBeTruthy();

    // detail → edit へ遷移してポップアップが開いたまま維持される
    const editBtn = screen.getByRole('button', { name: '編集' });
    fireEvent.mouseDown(editBtn);
    fireEvent.click(editBtn);
    expect(screen.getByText('予定を編集')).toBeTruthy();
    expect(screen.getByRole('button', { name: '更新' })).toBeTruthy();
  });

  it('SnapshotModal 表示中の Esc はモーダルだけを閉じ、背後の日フォーカスを解除しない', async () => {
    vi.mocked(commands.getStartupInfo).mockResolvedValue({
      stella_connected: true,
      pending_notifications: [],
      pending_review: 'snapshot_2026-Q1',
      onboarding_needed: false,
    });
    vi.mocked(commands.getSnapshotSummary).mockResolvedValue({
      key: 'snapshot_2026-Q1',
      label: '2026年 Q1 スナップショット',
      period_start: '2026-04-01',
      period_end: '2026-06-30',
      event_count: 5,
      memo_day_count: 10,
      memo_char_total: 1200,
    });
    vi.mocked(commands.markReviewSeen).mockResolvedValue(undefined);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Starlight Cafe')).toBeTruthy();
    });

    const dayHead = document.querySelector<HTMLButtonElement>('.day-head[data-date="2026-06-01"]');
    if (dayHead) fireEvent.click(dayHead);
    await waitFor(() => {
      expect(focusedDate.get()).toBe('2026-06-01');
    });

    // ReviewToast 出現（1.8s 後）→ クリックして SnapshotModal を開く
    const reviewTrigger = await screen.findByRole(
      'button',
      { name: /スナップショットが届いています/ },
      { timeout: 3000 },
    );
    fireEvent.click(reviewTrigger);

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '2026年 Q1 スナップショット' })).toBeTruthy();
    });

    // Esc は SnapshotModal だけを閉じ、背後の focusedDate は残る
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(commands.markReviewSeen).toHaveBeenCalledWith('snapshot_2026-Q1');
    expect(focusedDate.get()).toBe('2026-06-01');
  });

  it('Settings の数値欄を空にして blur しても 1 文字などの不正値を保存しない', async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Settings' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    });

    const maxLenInput = document.querySelector<HTMLInputElement>('#memo-max-length');
    expect(maxLenInput).not.toBeNull();
    if (maxLenInput) {
      fireEvent.change(maxLenInput, { target: { value: '' } });
      fireEvent.blur(maxLenInput);
      expect(maxLenInput.value).toBe('1000');
    }
    expect(settingsApi.setSetting).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/commands', () => ({
  checkDueReminders: vi.fn(),
}));

import { checkDueReminders } from '@/lib/commands';
import { MESSAGES } from '@/messages/ja';
import { activeTab, currentWeekStart, focusedDate, settings } from '@/stores/store';
import type { MiraSettings, ReminderEvent } from '@/types/mira';
import { startReminderPolling, stopReminderPolling } from './useReminderPolling';

const BASE_SETTINGS: MiraSettings = {
  font_family: 'Yomogi',
  font_scope: 'content_only',
  memo_max_length: 1000,
  transition_enabled: true,
  snapshot_enabled: true,
  onboarding_completed: true,
  reminder_sound_enabled: true,
  view_hour_start: 0,
  view_hour_end: 24,
  remind_minutes_before_default: 15,
};

const oscStartSpy = vi.fn<(when?: number) => void>();
const oscStopSpy = vi.fn<(when?: number) => void>();
const audioCtxCloseSpy = vi.fn<() => Promise<void>>(() => Promise.resolve());

class FakeAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  destination = {} as AudioDestinationNode;

  createOscillator() {
    return {
      type: 'sine' as OscillatorType,
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: oscStartSpy,
      stop: oscStopSpy,
    };
  }

  createGain() {
    return {
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    };
  }

  resume(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return audioCtxCloseSpy();
  }
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    value: hidden,
  });
}

function makeReminder(overrides: Partial<ReminderEvent> = {}): ReminderEvent {
  return {
    id: 1,
    title: 'VRChat 集会',
    scheduled_at: '2026-06-03 21:00:00',
    event_type: 'reservation',
    minutes_until: 15,
    ...overrides,
  };
}

describe('reminder service', () => {
  const checkDueMock = vi.mocked(checkDueReminders);

  beforeEach(() => {
    vi.useFakeTimers();
    stopReminderPolling();
    document.body.innerHTML = '';
    setDocumentHidden(false);

    settings.set({ ...BASE_SETTINGS });
    activeTab.set('calendar');
    focusedDate.set(null);
    currentWeekStart.set('2026-05-25');

    checkDueMock.mockReset();
    oscStartSpy.mockClear();
    oscStopSpy.mockClear();
    audioCtxCloseSpy.mockClear();

    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
  });

  afterEach(() => {
    stopReminderPolling();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('30秒ポーリングで期限到来リマインダーを発火しチャイム再生とHTMLエスケープ描画を行う', async () => {
    checkDueMock.mockResolvedValueOnce([
      makeReminder({
        id: 10,
        title: '<集会>&テスト',
        scheduled_at: '2026-06-03 21:00:00',
        minutes_until: 10,
      }),
    ]);

    startReminderPolling();
    await vi.advanceTimersByTimeAsync(30_000);

    const toast = document.querySelector<HTMLElement>('.reminder-toast-stacked');
    expect(toast).not.toBeNull();
    expect(toast?.querySelector('.reminder-toast-title')?.textContent).toBe('<集会>&テスト');
    expect(toast?.querySelector('.reminder-toast-sub')?.textContent).toBe('10分前 ・ 21:00');
    expect(toast?.classList.contains('visible')).toBe(true);
    expect(oscStartSpy).toHaveBeenCalledTimes(2);
    expect(oscStopSpy).toHaveBeenCalledTimes(2);
  });

  it('reminder_sound_enabled が false の場合はチャイムを鳴らさずトーストのみ表示する', async () => {
    settings.set({ ...BASE_SETTINGS, reminder_sound_enabled: false });
    checkDueMock.mockResolvedValueOnce([makeReminder({ minutes_until: -5 })]);

    startReminderPolling();
    await vi.advanceTimersByTimeAsync(30_000);

    const sub = document.querySelector('.reminder-toast-sub')?.textContent;
    expect(sub).toBe('5分過ぎました ・ 21:00');
    expect(oscStartSpy).not.toHaveBeenCalled();
  });

  it('複数リマインダーを縦スタック表示し 10秒+400ms で自動消滅する', async () => {
    checkDueMock.mockResolvedValueOnce([
      makeReminder({ id: 1, title: '予定A' }),
      makeReminder({ id: 2, title: '予定B' }),
    ]);

    startReminderPolling();
    await vi.advanceTimersByTimeAsync(30_000);

    const toasts = Array.from(document.querySelectorAll<HTMLElement>('.reminder-toast-stacked'));
    expect(toasts).toHaveLength(2);
    expect(toasts[0].style.top).toBe('20px');
    expect(toasts[1].style.top).toBe('116px');

    // 10秒後にフェード開始、さらに 400ms 後に DOM から除去される
    await vi.advanceTimersByTimeAsync(10_000);
    expect(toasts[0].classList.contains('visible')).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(document.querySelectorAll('.reminder-toast-stacked')).toHaveLength(0);
  });

  it('×ボタンでは遷移せず閉じ、本体クリックでは該当日付の Home へ遷移して閉じる', async () => {
    checkDueMock.mockResolvedValueOnce([
      makeReminder({ id: 1, title: '閉じるだけ', scheduled_at: '2026-06-03 20:00:00' }),
      makeReminder({ id: 2, title: '詳細へ遷移', scheduled_at: '2026-06-07 22:00:00' }),
    ]);

    startReminderPolling();
    await vi.advanceTimersByTimeAsync(30_000);

    const toasts = Array.from(document.querySelectorAll<HTMLElement>('.reminder-toast-stacked'));
    expect(toasts).toHaveLength(2);

    // 1件目の × ボタン押下: 遷移せず dismiss のみ
    const closeBtn = toasts[0].querySelector<HTMLButtonElement>('.reminder-toast-close');
    expect(closeBtn).not.toBeNull();
    closeBtn?.click();
    expect(activeTab.get()).toBe('calendar');
    expect(focusedDate.get()).toBeNull();
    expect(toasts[0].classList.contains('visible')).toBe(false);

    // 2件目の本体クリック: 2026-06-07 (日曜) -> 所属週の月曜 2026-06-01 と日付フォーカスへ遷移
    toasts[1].click();
    expect(currentWeekStart.get()).toBe('2026-06-01');
    expect(focusedDate.get()).toBe('2026-06-07');
    expect(activeTab.get()).toBe('home');

    await vi.advanceTimersByTimeAsync(400);
    expect(document.querySelectorAll('.reminder-toast-stacked')).toHaveLength(0);
  });

  it('連続失敗時に指数バックオフし 3回失敗で警告トーストを表示、回復で自動消去する', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    checkDueMock.mockRejectedValue(new Error('db locked'));

    startReminderPolling();

    // 1回目失敗 (t=30s) -> 次回 30s
    await vi.advanceTimersByTimeAsync(30_000);
    expect(checkDueMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.reminder-failure-toast')).toBeNull();

    // 2回目失敗 (+30s) -> 次回 60s
    await vi.advanceTimersByTimeAsync(29_999);
    expect(checkDueMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkDueMock).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.reminder-failure-toast')).toBeNull();

    // 3回目失敗 (+60s) -> 次回 120s、警告トースト表示
    await vi.advanceTimersByTimeAsync(59_999);
    expect(checkDueMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkDueMock).toHaveBeenCalledTimes(3);
    const warnToast = document.querySelector('.reminder-failure-toast');
    expect(warnToast).not.toBeNull();
    expect(warnToast?.querySelector('.reminder-toast-title')?.textContent).toBe(
      MESSAGES.warns.reminderFetchFailedTitle,
    );

    // 4回目失敗 (+120s) -> 次回 240s
    await vi.advanceTimersByTimeAsync(119_999);
    expect(checkDueMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkDueMock).toHaveBeenCalledTimes(4);

    // 5回目失敗 (+240s) -> 上限 300s に丸められる
    await vi.advanceTimersByTimeAsync(239_999);
    expect(checkDueMock).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkDueMock).toHaveBeenCalledTimes(5);

    // 6回目で成功 (+300s) -> 警告トースト削除 & 間隔が 30s に戻る
    checkDueMock.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(299_999);
    expect(checkDueMock).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkDueMock).toHaveBeenCalledTimes(6);
    expect(document.querySelector('.reminder-failure-toast')).toBeNull();

    // 回復後は 30s 間隔に戻る
    await vi.advanceTimersByTimeAsync(30_000);
    expect(checkDueMock).toHaveBeenCalledTimes(7);
  });

  it('15回連続失敗で自動停止し永続停止トーストへ差し替える', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    checkDueMock.mockRejectedValue(new Error('fatal'));

    startReminderPolling();

    // 1〜5回目: 30s, 30s, 60s, 120s, 240s、6〜15回目: 300s x 10
    const delays = [
      30_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000, 300_000, 300_000,
      300_000, 300_000, 300_000, 300_000, 300_000,
    ];
    for (const ms of delays) {
      await vi.advanceTimersByTimeAsync(ms);
    }

    expect(checkDueMock).toHaveBeenCalledTimes(15);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.reminder-failure-toast')).toBeNull();
    expect(document.querySelector('.app-toast .reminder-toast-title')?.textContent).toBe(
      MESSAGES.warns.reminderStoppedTitle,
    );

    // 停止後はどれだけ進めても再ポーリングしない
    await vi.advanceTimersByTimeAsync(600_000);
    expect(checkDueMock).toHaveBeenCalledTimes(15);
  });

  it('visibilitychange で非表示は 5分間隔へ切替え、復帰時は即座にポーリングする', async () => {
    checkDueMock.mockResolvedValue([]);
    startReminderPolling();

    // 非表示へ切替 -> 次の予約から 5分間隔になる
    setDocumentHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(checkDueMock).toHaveBeenCalledTimes(1);

    // 非表示中の次回予約は 5分後なので 30秒では走らない
    await vi.advanceTimersByTimeAsync(30_000);
    expect(checkDueMock).toHaveBeenCalledTimes(1);

    // 可視復帰で即座に 1 回 poll され、以降は 30秒間隔へ戻る
    setDocumentHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    await Promise.resolve();
    expect(checkDueMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(checkDueMock).toHaveBeenCalledTimes(3);
  });

  it('二重 start は多重登録せず stopReminderPolling でタイマーとイベントを完全に解除する', async () => {
    checkDueMock.mockResolvedValue([]);

    startReminderPolling();
    startReminderPolling();

    await vi.advanceTimersByTimeAsync(30_000);
    expect(checkDueMock).toHaveBeenCalledTimes(1);

    stopReminderPolling();

    // stop 後はタイマーも visibilitychange も発火しない
    await vi.advanceTimersByTimeAsync(60_000);
    setDocumentHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(checkDueMock).toHaveBeenCalledTimes(1);
  });
});

// リマインダーポーリングサービス: 30 秒おきにバックエンドへ発火対象を問い合わせ、
// 該当があれば通知音 (チャイム) とトーストで知らせる。
// バックエンド (check_due_reminders) は取得と同時に reminded=1 へ更新するため、
// 同じイベントが二重発火することはない。

import { useEffect } from 'react';
import { computeNextReminderIntervalMs, formatReminderSubText, REMINDER_BASE_INTERVAL_MS, REMINDER_HIDDEN_INTERVAL_MS } from '@/app/utils/reminder';
import { checkDueReminders } from '@/lib/commands';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import { activeTab, currentWeekStart, focusedDate, settings } from '@/stores/store';
import type { ReminderEvent } from '@/types/mira';
import { getMondayOfWeek } from '@/utils/datetime';
import { escapeHtml } from '@/utils/html';

// 連続失敗が何回続いたらユーザーに警告 toast を出すかの閾値
const FAILURE_WARN_THRESHOLD = 3;
// 連続失敗で自動停止に踏み切る閾値。
//   バックオフが MAX_INTERVAL_MS (5min) に張り付くまで 5 回 + その後 10 回連続失敗 (約 50 分)
//   で「自然回復は見込めない」と判断し、`stopReminderPolling()` を呼んでポーリングを止める。
//   このタイミングでユーザーに「再起動を促す」永続トーストを出す (durationMs=0 で自動消滅無し)。
const PERMANENT_FAILURE_THRESHOLD = 15;
// reminder toast の基準上端オフセット (layout.css の .reminder-toast top: 20px と一致) と縦間隔
const REMINDER_TOAST_BASE_TOP_PX = 20;
const REMINDER_TOAST_GAP_PX = 96;

let intervalId: number | undefined;
let serviceRunning = false;
let currentIntervalMs = REMINDER_BASE_INTERVAL_MS;
// 連続失敗カウンタ。指数バックオフのために保持する
let consecutiveFailures = 0;
// 失敗通知トーストを 1 度だけ出すための再表示防止フラグ
let failureWarnShown = false;
// visibilitychange ハンドラを stop 時に解除できるよう保持する
let visibilityHandler: (() => void) | undefined;
// Web Audio API の AudioContext を 1 個だけ使い回してリソースリークを防ぐ。
let chimeAudioContext: AudioContext | undefined;

// リマインダーのポーリングを開始する (多重登録防止)。
// 起動時に内部 state (失敗カウンタ・警告フラグ・間隔) を明示初期化する。
// 起動準備が完了している間、リマインダーポーリングを開始し、終了時に確実に停止する。
export function useReminderPolling(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    startReminderPolling();
    return () => {
      stopReminderPolling();
    };
  }, [enabled]);
}

export function startReminderPolling(): void {
  if (serviceRunning) return;
  serviceRunning = true;
  consecutiveFailures = 0;
  currentIntervalMs = currentBaseIntervalMs();
  failureWarnShown = false;

  // visibility に応じて poll 間隔を切り替える。
  // hidden → 5 分に伸長, visible 復帰 → 30 秒へ戻し即座に 1 回 poll する。
  visibilityHandler = () => {
    const nextBase = currentBaseIntervalMs();
    currentIntervalMs = nextBase;
    if (!document.hidden) {
      // 即時 poll: 既存タイマーをキャンセルして新規に立て直す
      if (intervalId !== undefined) {
        clearTimeout(intervalId);
        intervalId = undefined;
      }
      void pollReminders().finally(() => {
        // pollReminders 内でバックオフ調整される可能性があるため再評価しない (現値を尊重)
        if (serviceRunning) scheduleNext();
      });
    }
  };
  document.addEventListener('visibilitychange', visibilityHandler);

  scheduleNext();
}

// テスト/将来再起動用に明示停止 API を提供する (多重起動防止と対になる)。
// App.tsx は単一起動だが、HMR や設定再適用シナリオでの dispose を保証する。
export function stopReminderPolling(): void {
  serviceRunning = false;
  if (intervalId !== undefined) {
    clearTimeout(intervalId);
    intervalId = undefined;
  }
  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = undefined;
  }
  consecutiveFailures = 0;
  currentIntervalMs = REMINDER_BASE_INTERVAL_MS;
  failureWarnShown = false;
  if (chimeAudioContext) {
    const ctx = chimeAudioContext;
    chimeAudioContext = undefined;
    if (ctx.state !== 'closed') {
      void ctx.close().catch(() => {
        /* 終了時の AudioContext クローズ失敗は無視 */
      });
    }
  }
}

// 現在の可視状態に応じたベース間隔を返す (バックオフ前の基準値)
function currentBaseIntervalMs(): number {
  return document.hidden ? REMINDER_HIDDEN_INTERVAL_MS : REMINDER_BASE_INTERVAL_MS;
}

// 次回のポーリングをスケジュールする (指数バックオフ対応)
function scheduleNext(): void {
  if (!serviceRunning) return;
  intervalId = window.setTimeout(() => {
    intervalId = undefined;
    void pollReminders().finally(() => {
      if (serviceRunning) scheduleNext();
    });
  }, currentIntervalMs);
}

// バックエンドに期限到来リマインダーを問い合わせる
//
// 成功時は consecutiveFailures をリセットしバックオフを解除する。
// 失敗時は指数バックオフで間隔を広げつつ永久停止はしない (一時的な DB ロック等から
// 自動復帰させるため)。
async function pollReminders(): Promise<void> {
  try {
    const reminders = await checkDueReminders();
    consecutiveFailures = 0;
    // 成功時のリセットは可視状態に応じたベース値 (hidden=5min / visible=30s) に戻す
    currentIntervalMs = currentBaseIntervalMs();
    // 回復したら警告トーストを片付け、次回失敗時に再度通知できるようにする
    if (failureWarnShown) {
      document.querySelector('.reminder-failure-toast')?.remove();
      failureWarnShown = false;
    }
    for (const r of reminders) {
      fireReminder(r);
    }
  } catch (e) {
    consecutiveFailures += 1;
    // 指数バックオフ (可視時 30s → 60s → 120s → 240s → 5min cap, 不可視時はすでに 5min なので
    // 直ちに上限に張り付く)
    currentIntervalMs = computeNextReminderIntervalMs(document.hidden, consecutiveFailures);
    // 一時的なリトライ可能エラー (DB ロック等で次回 poll でも復帰可) は DEV のみ可視化。
    // production では FAILURE_WARN_THRESHOLD 超え時に toast で集約表示する方針に統一する。
    if (import.meta.env.DEV) {
      console.warn(
        `[reminder] checkDueReminders 失敗 (${consecutiveFailures}回連続) 次回 ${currentIntervalMs}ms 後`,
        e,
      );
    }
    // 連続失敗が閾値を超えたら一度だけユーザーに伝える (回復時にフラグを下ろす)
    if (consecutiveFailures >= FAILURE_WARN_THRESHOLD && !failureWarnShown) {
      failureWarnShown = true;
      // エラー文体を「[操作名]に失敗しました」形式に統一。
      // 旧 "失敗しています" は他の toast (全て "失敗しました" 過去形) と揺れていた。
      showToast({
        kind: 'warn',
        title: MESSAGES.warns.reminderFetchFailedTitle,
        body: MESSAGES.warns.reminderFetchFailedBody,
        durationMs: 0,
      });
      // 失敗トーストを CSS セレクタで掴めるよう識別用クラスを付与
      const last = document.querySelector('.app-toast');
      last?.classList.add('reminder-failure-toast');
    }
    // 永続失敗 (約 50 分以上回復しない) と判定したらポーリングを自動停止し、
    //   再起動を促す永続トーストへ差し替える。`stopReminderPolling()` 内で
    //   `consecutiveFailures` と `failureWarnShown` がリセットされるため、
    //   この判定ブロックは閾値到達時に 1 回だけ通過する。
    if (consecutiveFailures >= PERMANENT_FAILURE_THRESHOLD) {
      console.error(
        `[reminder] checkDueReminders が ${consecutiveFailures} 回連続失敗。ポーリングを停止します。`,
      );
      stopReminderPolling();
      // 既存の警告トースト (.reminder-failure-toast) は片付け、より強い停止通知を出し直す
      document.querySelector('.reminder-failure-toast')?.remove();
      showToast({
        kind: 'warn',
        title: MESSAGES.warns.reminderStoppedTitle,
        body: MESSAGES.warns.reminderStoppedBody,
        durationMs: 0,
      });
    }
  }
}

// 設定に応じて通知音・トーストを発火する。トーストは必ず出す。
function fireReminder(reminder: ReminderEvent): void {
  const s = settings.get();

  if (s.reminder_sound_enabled) {
    playChime();
  }

  showReminderToast(reminder);
}

function getAudioContextConstructor(): (new () => AudioContext) | undefined {
  if (typeof window === 'undefined') return undefined;
  const host = window as Window &
    typeof globalThis & { webkitAudioContext?: new () => AudioContext };
  return host.AudioContext ?? host.webkitAudioContext;
}

// 内蔵の 2 音チャイム（E5 → A5）を Web Audio API で合成して鳴らす。
// 外部音源ファイルを使わず、AudioContext を再利用してリークを防ぐ。
function playChime(): void {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return;
  try {
    if (!chimeAudioContext || chimeAudioContext.state === 'closed') {
      chimeAudioContext = new AudioCtx();
    }
    const ctx = chimeAudioContext;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        /* autoplay 抑止時は無音継続 */
      });
    }
    const now = ctx.currentTime;
    const notes: ReadonlyArray<{ freq: number; start: number; duration: number }> = [
      { freq: 659.25, start: 0, duration: 0.35 },
      { freq: 880.0, start: 0.14, duration: 0.5 },
    ];
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.linearRampToValueAtTime(0.22, now + note.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    /* AudioContext 利用不可時は無音継続 */
  }
}

// 画面右上に滑り込むリマインダートースト。
// 複数リマインダーが同時発火した場合は既存を消さず下方向へ縦にスタックさせる。
// 10 秒で自動消滅、× ボタンで手動消滅。本体クリックで該当日付の HomePage に遷移する。
function showReminderToast(reminder: ReminderEvent): void {
  // minutes_until が負の場合は「N 分過ぎました」表示
  const subText = formatReminderSubText(reminder.minutes_until, reminder.scheduled_at);

  const toast = document.createElement('div');
  toast.className = 'reminder-toast reminder-toast-stacked';
  // a11y: リマインダー通知は時刻に依存する重要情報なので alert/assertive で即時読み上げ。
  // aria-atomic でタイトルと時刻 (sub) をまとめて 1 メッセージとして扱う。
  // lang=ja を明示してスクリーンリーダーに日本語音声合成を選択させる (本文は日本語固定)。
  toast.setAttribute('role', 'alert');
  toast.setAttribute('aria-live', 'assertive');
  toast.setAttribute('aria-atomic', 'true');
  toast.setAttribute('lang', 'ja');
  // 既存の reminder toast の個数分だけ下方向へオフセットし、CSS の translateX スライド演出を保持する。
  const existingCount = document.querySelectorAll('.reminder-toast-stacked').length;
  toast.style.top = `${REMINDER_TOAST_BASE_TOP_PX + existingCount * REMINDER_TOAST_GAP_PX}px`;
  toast.style.cursor = 'pointer';
  toast.innerHTML = `
    <div class="reminder-toast-icon" aria-hidden="true">&#x1F514;</div>
    <div class="reminder-toast-body">
      <div class="reminder-toast-title">${escapeHtml(reminder.title)}</div>
      <div class="reminder-toast-sub">${subText}</div>
    </div>
    <button type="button" class="reminder-toast-close" aria-label="${MESSAGES.ui.closeReminder}">&times;</button>
  `;

  // 自動 dismiss タイマーを保持し、手動 dismiss 時にキャンセルする。
  // 旧実装では × ボタンや本体クリックで閉じた後も 10 秒タイマーが残り、
  // 既に DOM から消えた要素を対象に dismiss() が再度走るリークがあった。
  //
  // close button と autoTimer (10s) が同フレーム内で同時発火するレース対策。
  //   既に DOM から外れている (= 別経路で dismiss 済み) なら何もしない早期 return を追加。
  //   これにより、続く querySelector(".reminder-toast-close") など toast 周辺の DOM 参照が
  //   detach 中の要素を掴んで null 例外になるのを防ぐ。
  let autoTimer: ReturnType<typeof setTimeout> | null = null;
  const dismissOnce = () => {
    if (!toast.parentNode) {
      if (autoTimer !== null) {
        clearTimeout(autoTimer);
        autoTimer = null;
      }
      return;
    }
    if (autoTimer !== null) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
    dismiss(toast);
  };

  toast.querySelector('.reminder-toast-close')?.addEventListener('click', (e) => {
    // × ボタンは閉じるだけ。本体クリックハンドラ (遷移) は発火させない
    e.stopPropagation();
    dismissOnce();
  });

  // 本体クリックで該当日付の HomePage を開く
  toast.addEventListener('click', () => {
    // "YYYY-MM-DD HH:MM:SS" / "YYYY-MM-DDTHH:MM:SS" 共通で先頭 10 文字が日付部
    const date = reminder.scheduled_at.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      currentWeekStart.set(getMondayOfWeek(date));
      focusedDate.set(date);
    }
    activeTab.set('home');
    dismissOnce();
  });

  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));

  autoTimer = setTimeout(dismissOnce, 10_000);
}

// トーストをフェードアウト (400ms) → DOM から取り除く
function dismiss(toast: HTMLElement): void {
  toast.classList.remove('visible');
  setTimeout(() => toast.remove(), 400);
}

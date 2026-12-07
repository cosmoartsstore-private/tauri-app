import { formatTime } from '@/utils/datetime';

export const REMINDER_BASE_INTERVAL_MS = 30_000;
export const REMINDER_MAX_INTERVAL_MS = 5 * 60_000;
export const REMINDER_HIDDEN_INTERVAL_MS = 5 * 60_000;

/** 連続失敗回数と可視状態に応じた次回ポーリング間隔（指数バックオフ）を算出する。 */
export function computeNextReminderIntervalMs(hidden: boolean, consecutiveFailures: number): number {
  const base = hidden ? REMINDER_HIDDEN_INTERVAL_MS : REMINDER_BASE_INTERVAL_MS;
  if (consecutiveFailures <= 0) return base;
  return Math.min(base * 2 ** (Math.min(consecutiveFailures, 5) - 1), REMINDER_MAX_INTERVAL_MS);
}

/** リマインダートーストの時刻サブテキストを整形する。 */
export function formatReminderSubText(minutesUntil: number, scheduledAt: string): string {
  return minutesUntil >= 0
    ? `${minutesUntil}分前 ・ ${formatTime(scheduledAt)}`
    : `${Math.abs(minutesUntil)}分過ぎました ・ ${formatTime(scheduledAt)}`;
}

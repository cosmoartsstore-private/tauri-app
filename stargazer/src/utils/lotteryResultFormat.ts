import { messages } from '@/messages/ja';
import type { UserBean } from '@/types/entities';
import { formatXAccountIdForDisplay, normalizeXAccountId } from './xId';

export interface LotteryPersistenceRow {
  x_id: string;
  is_guaranteed: boolean;
}

export interface LotteryRestoreRow {
  is_guaranteed: number;
  x_id: string;
}

/** 当選者一覧をDB commandへ渡す形式へ整え、@有無や大小文字差による重複を防ぐ。 */
export function buildLotteryPersistenceRows(winners: UserBean[]): LotteryPersistenceRow[] {
  const seenXIds = new Set<string>();
  return winners.map((winner) => {
    const key = normalizeXAccountId(winner.x_id);
    if (!key) {
      throw new Error(messages.lotteryPersistence.invalidWinnerId({ accountId: formatXAccountIdForDisplay(winner.x_id) }));
    }
    if (seenXIds.has(key)) {
      throw new Error(messages.lotteryPersistence.duplicateWinner({ accountId: formatXAccountIdForDisplay(winner.x_id) }));
    }
    seenXIds.add(key);
    return { x_id: winner.x_id, is_guaranteed: !!winner.is_guaranteed };
  });
}

/** 保存行を現在の応募者一覧へ照合し、表示中データへ復元する。 */
export function restoreLotteryWinners(rows: LotteryRestoreRow[], applicants: UserBean[]): UserBean[] {
  const xIdToUser = new Map(
    applicants.flatMap((user) => {
      const key = normalizeXAccountId(user.x_id);
      return key ? [[key, user] as const] : [];
    }),
  );
  const restoredXIds = new Set<string>();
  const restored: UserBean[] = [];
  for (const row of rows) {
    const key = normalizeXAccountId(row.x_id);
    if (!key) {
      throw new Error(messages.lotteryPersistence.invalidSavedApplicantId({ accountId: formatXAccountIdForDisplay(row.x_id) }));
    }
    const user = xIdToUser.get(key);
    if (!user) {
      throw new Error(messages.lotteryPersistence.savedApplicantMissing({ accountId: formatXAccountIdForDisplay(row.x_id) }));
    }
    if (restoredXIds.has(key)) {
      throw new Error(messages.lotteryPersistence.duplicateSavedApplicant({ accountId: formatXAccountIdForDisplay(row.x_id) }));
    }
    restoredXIds.add(key);
    restored.push({ ...user, is_guaranteed: row.is_guaranteed === 1 });
  }
  return restored;
}

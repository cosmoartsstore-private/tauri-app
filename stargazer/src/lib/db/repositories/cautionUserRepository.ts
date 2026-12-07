/**
 * イベント単位の要注意人物リストを保存する repository。
 * リストは同一イベント内の取込セッションで共有するため、共有 DB を対象にする。
 */

import { invoke } from '@tauri-apps/api/core';
import { messages } from '@/messages/ja';
import type { CautionUser } from '@/types/entities';
import { parseXUsername } from '@/utils/xId';
import { enqueueEventWrite, getRequiredEventName } from './commandContext';

interface CautionRow {
  username: string;
  account_id: string;
  notes: string | null;
  ng_cast_count: number;
  registered_at: string;
}

/** DB 行をマッチング設定で扱う要注意人物レコードへ変換する。 */
function rowToBean(row: CautionRow): CautionUser {
  return { username: row.username, accountId: parseXUsername(row.account_id) ?? row.account_id.trim(), ngCastCount: row.ng_cast_count, registeredAt: row.registered_at, notes: row.notes ?? undefined };
}

/** 共有DBへ要注意人物を保存し、同じXユーザー名があれば未指定項目を保って更新する。 */
export async function upsertCautionUser(user: CautionUser): Promise<void> {
  const eventName = getRequiredEventName();
  await enqueueEventWrite(eventName, async () => {
    const accountId = parseXUsername(user.accountId);
    if (!accountId) {
      throw new Error(messages.cautionUserRepository.invalidXId);
    }
    await invoke<void>('upsert_caution_user_atomic', {
      eventName,
      user: {
        username: user.username,
        account_id: accountId,
        update_notes: user.notes !== undefined,
        notes: user.notes ?? null,
        update_ng_cast_count: user.ngCastCount !== undefined,
        ng_cast_count: user.ngCastCount ?? 0,
        registered_at: user.registeredAt ?? new Date().toISOString(),
      },
    });
  });
}

/** 共有 DB に保存された要注意人物を新しい登録順で取得する。 */
export async function getAllCautionUsers(): Promise<CautionUser[]> {
  const eventName = getRequiredEventName();
  const rows = await invoke<CautionRow[]>('get_all_caution_users', { eventName });
  return rows.map(rowToBean);
}

/** 先頭の@と大文字小文字を除いてaccount_idが一致する要注意人物を削除する。 */
export async function deleteCautionUserByAccountId(accountId: string): Promise<void> {
  const eventName = getRequiredEventName();
  await enqueueEventWrite(eventName, async () => {
    const username = parseXUsername(accountId);
    if (!username) throw new Error(messages.cautionUserRepository.invalidXId);
    await invoke<void>('delete_caution_user_atomic', { eventName, accountId: username });
  });
}

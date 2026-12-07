import { messages } from '@/messages/ja';
import type { MatchingTypeCode } from '@/types/sessionWorkflow';

export { MATCHING_TYPE_CODES, type MatchingTypeCode } from '@/types/sessionWorkflow';

/**
 * マッチング形式の区分コード（仕様 4-1）。
 * 抽選条件で選択する M000～M003。
 */

/** プルダウン用ラベル */
export const MATCHING_TYPE_LABELS: Record<MatchingTypeCode, string> = { M000: messages.matchingTypeCodes.lotteryOnly, M001: messages.matchingTypeCodes.random, M002: messages.matchingTypeCodes.rotation, M003: messages.matchingTypeCodes.groupMatching };

/** サマリーカード用の短縮ラベル */
export const MATCHING_TYPE_SUMMARY_LABELS: Record<MatchingTypeCode, string> = { M000: messages.matchingTypeCodes.lotteryOnlySummary, M001: messages.matchingTypeCodes.random, M002: messages.matchingTypeCodes.rotation, M003: messages.matchingTypeCodes.groupSummary };

/** ランダム or ローテーション（テーブル数指定型）= M001, M002 */
export function isTableBasedMatching(code: MatchingTypeCode): boolean {
  return code === 'M001' || code === 'M002';
}

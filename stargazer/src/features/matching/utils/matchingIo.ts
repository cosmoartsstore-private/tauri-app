/**
 * マッチング実行の入出力エントリポイント。
 * 取込データの初期化、各種アルゴリズムへのプロキシ、結果集計を集約する。
 */

import type { CastBean, UserBean } from '@/types/entities';
import type {
  MatchedCast,
  MatchingFailureReason,
  MatchingResult,
  MatchingRunOptions,
  MatchingScoreSummary,
  TableSlot,
} from '@/types/matching';
import type { MatchingTypeCode } from '@/utils/matchingTypeCodes';
import { runMultipleMatching } from './matchingM003';
import { runSingleCastMatching } from './matchingTableEngine';

export type {
  MatchedCast,
  MatchingFailureReason,
  MatchingResult,
  MatchingRunOptions,
  MatchingScoreSummary,
  TableSlot,
};

/** 指定された方式コードに応じてマッチングを実行し、警告・スコア集計を付与する。 */
export function runMatching(winners: UserBean[], allCasts: CastBean[], matchingTypeCode: MatchingTypeCode, options: MatchingRunOptions): MatchingResult {
  const activeCasts = allCasts.filter((cast) => cast.is_present);
  const userMap = new Map<string, MatchedCast[]>();
  if (winners.length === 0 || activeCasts.length === 0) {
    return finalizeResult({ userMap }, winners);
  }

  const rotationCount = Math.max(1, options.rotationCount);
  let result: MatchingResult;
  const totalTables = options.totalTables ?? winners.length;

  switch (matchingTypeCode) {
    case 'M001':
    case 'M002':
      result = runSingleCastMatching(winners, allCasts, totalTables, rotationCount, matchingTypeCode === 'M001');
      break;
    case 'M003':
      result = runMultipleMatching(winners, allCasts, { usersPerTable: options.usersPerTable ?? 1, castsPerRotation: options.castsPerRotation ?? 1, rotationCount, totalTables: options.totalTables });
      break;
    default:
      result = { userMap };
  }

  return finalizeResult(result, winners);
}

/** 完了したアルゴリズム結果へ、画面表示と保存に使う評価集計を付ける。 */
function finalizeResult(result: MatchingResult, winners: UserBean[]): MatchingResult {
  if (!result.ngConflict) {
    result.scoreSummary = evaluateMatchingResult(result, winners);
  }
  return result;
}

/** マッチ結果全体の希望順位、NG 警告、未割り当てを集計して確定可能か判定する。 */
function evaluateMatchingResult(result: MatchingResult, winners: UserBean[]): MatchingScoreSummary {
  let totalScore = 0;
  let firstChoiceCount = 0;
  let secondChoiceCount = 0;
  let thirdChoiceCount = 0;
  let flatPreferenceCount = 0;
  let unpreferredCount = 0;
  let ngWarningCount = 0;
  let matchCount = 0;

  for (const winner of winners) {
    const matches = result.userMap.get(winner.x_id) ?? [];
    for (const match of matches) {
      const score = match.score;
      totalScore += score;
      matchCount += 1;

      if (match.rank === 1) firstChoiceCount += 1;
      else if (match.rank === 2) secondChoiceCount += 1;
      else if (match.rank === 3) thirdChoiceCount += 1;
      else if (score > 0) flatPreferenceCount += 1;
      else unpreferredCount += 1;

      if (match.isNGWarning) {
        ngWarningCount += 1;
      }
    }
  }

  return {
    totalScore,
    averageScore: matchCount > 0 ? totalScore / matchCount : 0,
    firstChoiceCount,
    secondChoiceCount,
    thirdChoiceCount,
    flatPreferenceCount,
    unpreferredCount,
    ngWarningCount,
  };
}

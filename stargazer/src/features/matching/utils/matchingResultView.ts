import { messages } from '@/messages/ja';
import type { CastBean, UserBean } from '@/types/entities';
import type { MatchedCast, MatchingFailureReason, TableSlot } from './matchingIo';

export interface ResultRow {
  user: UserBean;
  matches: MatchedCast[];
}

export interface CastResultAssignment {
  user: UserBean;
  match: MatchedCast;
}

export interface CastResultRow {
  cast: CastBean;
  assignments: CastResultAssignment[];
}

export type MatchPreferenceTone = 'First' | 'Second' | 'Third' | 'Flat' | 'Outside';

export interface RotationMatchGroup {
  rotationIndex: number | null;
  matches: MatchedCast[];
}

export interface TableSlotGroup {
  tableIndex: number;
  slots: TableSlot[];
}

/** 応募者一覧の順序を保って、ユーザー別の結果表示行を作る。 */
export function buildResultRows(winners: UserBean[], resultMap: Map<string, MatchedCast[]> | null): ResultRow[] {
  if (!resultMap) {
    return [];
  }
  return winners.map((winner) => ({ user: winner, matches: resultMap.get(winner.x_id) ?? [] }));
}

/** ユーザー別結果をキャスト別に再集計し、キャスト結果表の行を作る。 */
export function buildCastResultRows(rows: ResultRow[], casts: CastBean[]): CastResultRow[] {
  if (rows.length === 0) {
    return [];
  }

  const castById = new Map(casts.map((cast) => [cast.id, cast]));
  const castOrder = new Map(casts.map((cast, index) => [cast.id, index]));
  const assignmentsByCast = new Map<number, CastResultAssignment[]>();

  for (const { user, matches } of rows) {
    for (const match of matches) {
      const castId = match.cast.id;
      const current = assignmentsByCast.get(castId) ?? [];
      current.push({ user, match });
      assignmentsByCast.set(castId, current);
      if (!castById.has(castId)) {
        castById.set(castId, match.cast);
      }
    }
  }

  const castIds = new Set<number>();
  for (const cast of casts) {
    if (cast.is_present) castIds.add(cast.id);
  }
  for (const castId of assignmentsByCast.keys()) castIds.add(castId);

  return [...castIds]
    .sort((left, right) => {
      const leftOrder = castOrder.get(left);
      const rightOrder = castOrder.get(right);
      if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder;
      if (leftOrder !== undefined) return -1;
      if (rightOrder !== undefined) return 1;
      const leftName = castById.get(left)?.name ?? '';
      const rightName = castById.get(right)?.name ?? '';
      return leftName.localeCompare(rightName, 'ja') || left - right;
    })
    .flatMap((castId) => {
      const cast = castById.get(castId);
      return cast ? [{ cast, assignments: assignmentsByCast.get(castId) ?? [] }] : [];
    });
}

/** マッチング失敗理由を、画面に表示する説明文へ変換する。 */
export function formatFailureMessage(reason: MatchingFailureReason | undefined): string {
  switch (reason) {
    case 'time-limit':
      return messages.matchingResultView.timeLimitFailure;
    case 'insufficient-capacity':
      return messages.matchingResultView.insufficientCapacityFailure;
    case 'invalid-settings':
      return messages.matchingResultView.invalidSettingsFailure;
    default:
      // 'ng-conflict' と未指定理由を既定の競合メッセージへまとめる。
      return messages.matchingResultView.ngConflictFailure;
  }
}

/** マッチ結果の順位・点数から、表示ラベルと色分け用分類を返す。 */
export function getMatchPreference(match: MatchedCast): { label: string; tone: MatchPreferenceTone } {
  if (match.rank === 1) return { label: messages.matchingResultView.firstChoice, tone: 'First' };
  if (match.rank === 2) return { label: messages.matchingResultView.secondChoice, tone: 'Second' };
  if (match.rank === 3) return { label: messages.matchingResultView.thirdChoice, tone: 'Third' };
  if (match.score > 0) {
    return { label: messages.matchingResultView.preferred, tone: 'Flat' };
  }
  return { label: messages.matchingResultView.outsidePreference, tone: 'Outside' };
}

/** 0-based のローテーション番号を画面用のラベルへ変換する。 */
export function getRotationLabel(rotationIndex: number | null): string {
  if (rotationIndex === null || rotationIndex < 0) {
    return messages.matchingResultView.rotationNotConfigured;
  }
  return messages.matchingResultView.rotationLabel({ number: rotationIndex + 1 });
}

/** ユーザー1名分のマッチ結果をローテーション番号ごとにまとめる。 */
export function groupMatchesByRotation(matches: MatchedCast[]): RotationMatchGroup[] {
  const grouped = new Map<number, MatchedCast[]>();
  for (const match of matches) {
    const key = match.rotationIndex;
    const current = grouped.get(key) ?? [];
    current.push(match);
    grouped.set(key, current);
  }

  return [...grouped.entries()].sort((left, right) => left[0] - right[0]).map(([rotationIndex, groupMatches]) => ({ rotationIndex, matches: groupMatches }));
}

/** 結果全体から、キャスト別表で必要なローテーション列の番号を集める。 */
function collectRotationIndexes(rows: ResultRow[]): number[] {
  const indexes = new Set<number>();
  for (const { matches } of rows) {
    for (const match of matches) {
      indexes.add(match.rotationIndex);
    }
  }
  return [...indexes].sort((left, right) => left - right);
}

/** キャスト別表の列キーを、ローテーション別または単一列として返す。 */
export function getCastResultColumnKeys(rows: ResultRow[]): Array<number | null> {
  const rotationIndexes = collectRotationIndexes(rows);
  return rotationIndexes.length > 0 ? rotationIndexes : [null];
}

/** キャスト別表の列キーをヘッダー表示名へ変換する。 */
export function getCastResultColumnLabel(columnKey: number | null): string {
  return columnKey === null
    ? messages.matchingResultView.assignedApplicants
    : getRotationLabel(columnKey);
}

/** キャスト別表の指定列に表示する割り当てだけを抽出する。 */
export function getAssignmentsForColumn(row: CastResultRow, columnKey: number | null): CastResultAssignment[] {
  if (columnKey === null) {
    return row.assignments;
  }
  return row.assignments.filter((assignment) => assignment.match.rotationIndex === columnKey);
}

/** マッチング形式ごとのスロットを、表示用にテーブル番号ごとへまとめる。 */
export function groupTableSlots(tableSlots: TableSlot[] | undefined): TableSlotGroup[] {
  if (!tableSlots || tableSlots.length === 0) {
    return [];
  }

  const grouped = new Map<number, TableSlot[]>();
  for (const slot of tableSlots) {
    const tableIndex = slot.tableIndex;
    const current = grouped.get(tableIndex) ?? [];
    current.push(slot);
    grouped.set(tableIndex, current);
  }

  return [...grouped.entries()].sort((left, right) => left[0] - right[0]).map(([tableIndex, slots]) => ({ tableIndex, slots }));
}

// 応募データと抽選結果で共有する任意表示列の導出と正規化を提供する。

import { messages } from '@/messages/ja';
import type { UserBean } from '@/types/entities';

export interface ApplicantDisplayColumn {
  id: string;
  label: string;
  rawExtraIndex: number | null;
}

type ApplicantDisplaySource = Pick<UserBean, 'vrc_url' | 'raw_extra'>;

const VRC_URL_DISPLAY_COLUMN_ID = 'vrc_url';

/** 取込時の追加列順を保ち、重複見出しだけ画面上で判別できる名称へ整形する。 */
export function buildApplicantDisplayColumns(applicants: readonly ApplicantDisplaySource[]): ApplicantDisplayColumn[] {
  if (applicants.length === 0) return [];
  const rawExtraFields = applicants[0]?.raw_extra ?? [];
  const labelCounts = new Map<string, number>();
  for (const field of rawExtraFields) {
    labelCounts.set(field.key, (labelCounts.get(field.key) ?? 0) + 1);
  }
  const labelOccurrences = new Map<string, number>();
  return [
    { id: VRC_URL_DISPLAY_COLUMN_ID, label: messages.ApplicantDisplayColumns.vrchatUrlHeader, rawExtraIndex: null },
    ...rawExtraFields.map((field, index) => {
      const occurrence = (labelOccurrences.get(field.key) ?? 0) + 1;
      labelOccurrences.set(field.key, occurrence);
      const baseLabel = field.key || messages.ApplicantDisplayColumns.additionalColumnFallback({ index: index + 1 });
      return {
        id: `raw_extra:${index}`,
        label: (labelCounts.get(field.key) ?? 0) > 1
          ? messages.ApplicantDisplayColumns.duplicateColumnLabel({ label: baseLabel, occurrence })
          : baseLabel,
        rawExtraIndex: index,
      };
    }),
  ];
}

/** 任意表示列の保存単位となる、追加列ヘッダーの名称と順序を返す。 */
export function buildApplicantDisplayColumnSchema(applicants: readonly ApplicantDisplaySource[]): string[] {
  if (applicants.length === 0) return [];
  return (applicants[0]?.raw_extra ?? []).map((field) => field.key);
}

/** 指定行から任意表示列の値を取得する。 */
export function getApplicantDisplayColumnValue(applicant: ApplicantDisplaySource, column: ApplicantDisplayColumn): string {
  return column.rawExtraIndex === null || column.rawExtraIndex === undefined
    ? applicant.vrc_url ?? ''
    : applicant.raw_extra[column.rawExtraIndex]?.value ?? '';
}

/** 選択値を現在利用できる列へ限定し、重複を除く。 */
export function normalizeApplicantDisplayColumnIds(columnIds: readonly string[], availableColumns: readonly ApplicantDisplayColumn[]): string[] {
  const availableIds = new Set(availableColumns.map((column) => column.id));
  const seenIds = new Set<string>();
  return columnIds.filter((columnId) => {
    if (!availableIds.has(columnId) || seenIds.has(columnId)) return false;
    seenIds.add(columnId);
    return true;
  });
}

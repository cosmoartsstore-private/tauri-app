// 応募者の任意表示列の選択履歴を、ヘッダー構成別に端末設定ストレージへ永続化する。

import { STORAGE_KEYS } from '@/config/constants';
import { type ApplicantDisplayColumn, normalizeApplicantDisplayColumnIds } from '@/utils/applicantDisplayColumns';
import { readBrowserStorageItem, writeBrowserStorageItem } from './deviceSettingsStorage';

interface StoredApplicantDisplayColumnSelection {
  schema: string[];
  selectedColumnIds: string[];
}

interface ApplicantDisplayColumnStore {
  version: 1;
  entries: StoredApplicantDisplayColumnSelection[];
}

function schemasMatch(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function parseStore(raw: string | null): StoredApplicantDisplayColumnSelection[] {
  if (!raw) return [];
  try {
    const stored = JSON.parse(raw) as unknown;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return [];
    const candidate = stored as Record<string, unknown>;
    if (candidate.version !== 1 || !Array.isArray(candidate.entries)) return [];
    return candidate.entries.flatMap((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const source = entry as Record<string, unknown>;
      if (
        !Array.isArray(source.schema)
        || !source.schema.every((value) => typeof value === 'string')
        || !Array.isArray(source.selectedColumnIds)
        || !source.selectedColumnIds.every((value) => typeof value === 'string')
      ) return [];
      return [{ schema: [...source.schema] as string[], selectedColumnIds: [...source.selectedColumnIds] as string[] }];
    });
  } catch {
    return [];
  }
}

/** 同じ追加列ヘッダー構成で前回選択した表示列を返す。 */
export function getStoredApplicantDisplayColumnIds(schema: readonly string[], availableColumns: readonly ApplicantDisplayColumn[]): string[] {
  const entries = parseStore(readBrowserStorageItem(STORAGE_KEYS.APPLICANT_DISPLAY_COLUMNS));
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (schemasMatch(entries[index].schema, schema)) {
      return normalizeApplicantDisplayColumnIds(entries[index].selectedColumnIds, availableColumns);
    }
  }
  return [];
}

/** 表示列の選択を追加列ヘッダー構成と一組で端末へ保存する。 */
export function persistApplicantDisplayColumnIds(schema: readonly string[], columnIds: readonly string[], availableColumns: readonly ApplicantDisplayColumn[]): Promise<boolean> {
  const normalizedIds = normalizeApplicantDisplayColumnIds(columnIds, availableColumns);
  const current = parseStore(readBrowserStorageItem(STORAGE_KEYS.APPLICANT_DISPLAY_COLUMNS));
  const nextStore: ApplicantDisplayColumnStore = { version: 1, entries: [...current.filter((entry) => !schemasMatch(entry.schema, schema)), { schema: [...schema], selectedColumnIds: normalizedIds }] };
  return writeBrowserStorageItem(STORAGE_KEYS.APPLICANT_DISPLAY_COLUMNS, JSON.stringify(nextStore));
}

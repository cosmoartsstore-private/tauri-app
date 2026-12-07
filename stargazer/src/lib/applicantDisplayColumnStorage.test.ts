import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/config/constants';
import { buildApplicantDisplayColumnSchema, buildApplicantDisplayColumns } from '@/utils/applicantDisplayColumns';
import { getStoredApplicantDisplayColumnIds, persistApplicantDisplayColumnIds } from './applicantDisplayColumnStorage';

function installStorage(initial: string | null = null) {
  const values = new Map<string, string>();
  if (initial !== null) values.set(STORAGE_KEYS.APPLICANT_DISPLAY_COLUMNS, initial);
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
}

const applicants = [
  {
    vrc_url: 'https://vrchat.com/home/user/test',
    raw_extra: [
      { key: '備考', value: 'A' },
      { key: '備考', value: 'B' },
      { key: '', value: 'C' },
    ],
  },
];
const columns = buildApplicantDisplayColumns(applicants);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('応募データ任意表示列の端末保存', () => {
  it('schemaごとの履歴を保ち、同じschemaだけを更新する', async () => {
    installStorage();
    const schema = buildApplicantDisplayColumnSchema(applicants);
    expect(await persistApplicantDisplayColumnIds(schema, ['vrc_url', 'missing'], columns)).toBe(
      true,
    );
    expect(await persistApplicantDisplayColumnIds(['別の見出し'], ['raw_extra:1'], columns)).toBe(
      true,
    );
    expect(await persistApplicantDisplayColumnIds(schema, ['raw_extra:0'], columns)).toBe(true);
    expect(getStoredApplicantDisplayColumnIds(schema, columns)).toEqual(['raw_extra:0']);
    expect(getStoredApplicantDisplayColumnIds(['別の見出し'], columns)).toEqual(['raw_extra:1']);
    expect(getStoredApplicantDisplayColumnIds(['備考', '', '備考'], columns)).toEqual([]);
    expect(getStoredApplicantDisplayColumnIds(['備考', '備考'], columns)).toEqual([]);
  });

  it('重複履歴では最後の選択を採用し、現在存在する列へ限定する', async () => {
    installStorage(
      JSON.stringify({
        version: 1,
        entries: [
          { schema: ['備考'], selectedColumnIds: ['vrc_url'] },
          { schema: ['備考'], selectedColumnIds: ['raw_extra:0', 'missing', 'raw_extra:0'] },
        ],
      }),
    );
    expect(getStoredApplicantDisplayColumnIds(['備考'], columns)).toEqual(['raw_extra:0']);
  });

  it.each([
    null,
    '',
    'invalid',
    'null',
    '[]',
    '{}',
    '{"version":2,"entries":[]}',
    '{"version":1,"entries":null}',
  ])('不正な保存形式を選択として採用しない: %s', (raw) => {
    installStorage(raw);
    expect(getStoredApplicantDisplayColumnIds(['備考'], columns)).toEqual([]);
  });

  it('壊れた履歴項目を除外し、有効な履歴は読み取る', async () => {
    const entries = [
      null,
      [],
      {},
      { schema: [1], selectedColumnIds: [] },
      { schema: ['備考'], selectedColumnIds: [1] },
      { schema: ['備考'], selectedColumnIds: ['vrc_url'] },
    ];
    installStorage(JSON.stringify({ version: 1, entries }));
    expect(getStoredApplicantDisplayColumnIds(['備考'], columns)).toEqual(['vrc_url']);
  });

  it('保存領域を利用できない場合は保存失敗を返す', async () => {
    vi.stubGlobal('window', undefined);
    expect(await persistApplicantDisplayColumnIds([], [], columns)).toBe(false);
    expect(getStoredApplicantDisplayColumnIds([], columns)).toEqual([]);
    const storage = installStorage();
    storage.setItem.mockImplementation(() => {
      throw new Error('保存拒否');
    });
    expect(await persistApplicantDisplayColumnIds([], [], columns)).toBe(false);
  });
});

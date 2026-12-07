import { describe, expect, it } from 'vitest';
import {
  buildApplicantDisplayColumnSchema,
  buildApplicantDisplayColumns,
  getApplicantDisplayColumnValue,
  normalizeApplicantDisplayColumnIds,
} from './applicantDisplayColumns';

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

describe('応募データの任意表示列', () => {
  it('取込順と重複見出しを保持し、空見出しへ表示名を補う', async () => {
    expect(columns.map((column) => column.id)).toEqual([
      'vrc_url',
      'raw_extra:0',
      'raw_extra:1',
      'raw_extra:2',
    ]);
    expect(columns[1].label).not.toBe(columns[2].label);
    expect(columns[1].label).toContain('備考');
    expect(columns[2].label).toContain('備考');
    expect(columns[3].label).not.toBe('');
    expect(buildApplicantDisplayColumnSchema(applicants)).toEqual(['備考', '備考', '']);
  });

  it('空の応募一覧では列とschemaを返さない', async () => {
    expect(buildApplicantDisplayColumns([])).toEqual([]);
    expect(buildApplicantDisplayColumnSchema([])).toEqual([]);
  });

  it('追加列がない応募にもVRChat URL列を返す', async () => {
    // @ts-expect-error 外部境界からnullが渡った場合も空のURL列を表示する。
    expect(buildApplicantDisplayColumns([{ vrc_url: null, raw_extra: [] }])).toHaveLength(1);
  });

  it('行のURLと追加列を読み取り、欠けている値は空文字列を返す', async () => {
    expect(getApplicantDisplayColumnValue(applicants[0], columns[0])).toBe(applicants[0].vrc_url);
    expect(getApplicantDisplayColumnValue(applicants[0], columns[2])).toBe('B');
    // @ts-expect-error 外部境界のnull URLを空文字列へ変換する経路を検証する。
    expect(getApplicantDisplayColumnValue({ vrc_url: null, raw_extra: [] }, columns[0])).toBe('');
    // @ts-expect-error 外部境界のnull URLと欠けた追加列を同時に検証する。
    expect(getApplicantDisplayColumnValue({ vrc_url: null, raw_extra: [] }, columns[2])).toBe('');
  });

  it('存在しない列と重複を除き、選択順を維持する', async () => {
    expect(
      normalizeApplicantDisplayColumnIds(
        ['raw_extra:1', 'missing', 'vrc_url', 'raw_extra:1'],
        columns,
      ),
    ).toEqual(['raw_extra:1', 'vrc_url']);
  });
});

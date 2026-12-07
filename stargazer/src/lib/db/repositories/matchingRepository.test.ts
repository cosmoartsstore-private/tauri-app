import { describe, expect, it } from 'vitest';
import type {
  MatchedCast,
  MatchingScoreSummary,
  TableSlot,
} from '@/features/matching/utils/matchingIo';
import type { CastBean, UserBean } from '@/types/entities';
import {
  buildMatchingResultSnapshot,
  type MatchingResultSnapshot,
  restoreMatchingResultSnapshot,
} from './matchingRepository';

const scoreSummary: MatchingScoreSummary = {
  totalScore: 150,
  averageScore: 75,
  firstChoiceCount: 1,
  secondChoiceCount: 1,
  thirdChoiceCount: 0,
  flatPreferenceCount: 0,
  unpreferredCount: 0,
  ngWarningCount: 1,
};

function user(name: string, xId: string): UserBean {
  return { name, x_id: xId, casts: [], preference_mode: 'ranked', raw_extra: [] };
}

function match(cast: CastBean, overrides: Partial<MatchedCast> = {}): MatchedCast {
  return {
    cast,
    rank: 1,
    rotationIndex: 0,
    score: 100,
    isNGWarning: false,
    ngReason: null,
    ...overrides,
  };
}

describe('matching result snapshot', () => {
  it('出席キャスト・結果内参照・空テーブル・NG条件を自己完結JSONへ変換し、表示型へ復元する', () => {
    const firstCast: CastBean = {
      id: 10,
      name: 'キャストA',
      aliases: ['検索用別名'],
      is_present: true,
      ng_entries: [
        { username: '応募者B', accountId: 'applicant_b', notes: '表示専用メモ' },
        { username: '氏名のみ' },
        { accountId: 'id_only' },
      ],
      memo: '名簿メモ',
    };
    const referencedAbsentCast: CastBean = { id: 20, name: 'キャストB', is_present: false };
    const unrelatedAbsentCast: CastBean = { id: 30, name: 'キャストC', is_present: false };
    const firstWinner = user('応募者A', 'applicant_a');
    const secondWinner = user('応募者B', 'applicant_b');
    const result = new Map<string, MatchedCast[]>([
      [firstWinner.x_id, [match(firstCast)]],
      [
        secondWinner.x_id,
        [
          match(referencedAbsentCast, {
            rank: 2,
            rotationIndex: 1,
            score: 50,
            isNGWarning: true,
            ngReason: 'NG条件を確認してください',
          }),
        ],
      ],
    ]);
    const tableSlots: TableSlot[] = [
      { tableIndex: 1, user: firstWinner, matches: [match(firstCast)] },
      { tableIndex: 2, user: null, matches: [] },
    ];

    const snapshot = buildMatchingResultSnapshot(
      [firstWinner, secondWinner],
      [firstCast, referencedAbsentCast, unrelatedAbsentCast],
      result,
      tableSlots,
      scoreSummary,
    );
    const saved: MatchingResultSnapshot = JSON.parse(JSON.stringify(snapshot));

    expect(saved.casts).toEqual([
      {
        id: 10,
        name: 'キャストA',
        isPresent: true,
        ngEntries: [
          { username: '応募者B', accountId: 'applicant_b' },
          { username: '氏名のみ', accountId: null },
          { username: null, accountId: 'id_only' },
        ],
      },
      { id: 20, name: 'キャストB', isPresent: false, ngEntries: [] },
    ]);

    const restored = restoreMatchingResultSnapshot(saved);
    expect(restored.winners).toEqual([firstWinner, secondWinner]);
    expect(restored.casts).toEqual([
      { id: 10, name: 'キャストA', is_present: true },
      { id: 20, name: 'キャストB', is_present: false },
    ]);
    expect(restored.tableSlots).toHaveLength(2);
    expect(restored.tableSlots[0]).toEqual({
      tableIndex: 1,
      user: restored.winners[0],
      matches: restored.result.get('applicant_a'),
    });
    expect(restored.tableSlots[1]).toEqual({ tableIndex: 2, user: null, matches: [] });
    expect(restored.result.get('applicant_b')?.[0]).toMatchObject({
      cast: { id: 20, name: 'キャストB', is_present: false },
      isNGWarning: true,
      ngReason: 'NG条件を確認してください',
    });
    expect(restored.scoreSummary).toEqual(scoreSummary);
  });

  it('割り当てがない当選者、必須配列欠落、参照先キャスト不足を拒否する', () => {
    expect(() =>
      buildMatchingResultSnapshot(
        [user('応募者A', 'applicant_a')],
        [],
        new Map(),
        [],
        scoreSummary,
      ),
    ).toThrow('保存するマッチング結果に割り当てがない応募者が含まれています。');

    const malformed = {
      casts: [],
      applicants: [],
      tableSlots: null,
      scoreSummary,
    } as unknown as MatchingResultSnapshot;
    expect(() => restoreMatchingResultSnapshot(malformed)).toThrow(
      '保存済みマッチング結果の表示データが不正です。',
    );

    const missingCast: MatchingResultSnapshot = {
      casts: [],
      applicants: [
        {
          user: { name: '応募者A', xId: 'applicant_a' },
          matches: [
            {
              castId: 99,
              rank: 1,
              rotationIndex: 0,
              score: 100,
              isNgWarning: false,
              ngReason: null,
            },
          ],
        },
      ],
      tableSlots: [],
      scoreSummary,
    };
    expect(() => restoreMatchingResultSnapshot(missingCast)).toThrow(
      '保存済みマッチング結果のキャスト情報が不足しています。',
    );
  });
});

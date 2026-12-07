import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CastBean, UserBean } from '@/types/entities';
import { runMatching } from './matchingIo';
import { runSingleCastMatching } from './matchingTableEngine';

afterEach(() => {
  vi.restoreAllMocks();
});

function createUser(
  name: string,
  xId: string,
  casts: string[],
  preferenceMode: UserBean['preference_mode'] = 'ranked',
  castIds?: Array<number | null>,
): UserBean {
  return {
    name,
    x_id: xId,
    casts,
    cast_ids: castIds,
    preference_mode: preferenceMode,
    raw_extra: [],
  };
}

function createCastId(name: string): number {
  return Array.from(name).reduce((hash, character) => hash * 31 + character.charCodeAt(0), 17);
}

function createCast(name: string, ngAccountId?: string, id = createCastId(name)): CastBean {
  return {
    id,
    name,
    is_present: true,
    ng_entries: ngAccountId ? [{ accountId: ngAccountId }] : [],
  };
}

describe('runMatching', () => {
  it.each(['M001', 'M002', 'M003'] as const)(
    '%sの省略可能な設定は応募者数・1人・1キャストを既定値として割り当てる',
    (mode) => {
      const winner = createUser('Alice', '@alice', ['Cast A'], 'ranked', [10]);
      const cast = createCast('Cast A', undefined, 10);
      const result = runMatching([winner], [cast], mode, { rotationCount: 1 });

      expect(result.ngConflict).toBeUndefined();
      expect(result.userMap.get('@alice')).toEqual([
        { cast, rank: 1, rotationIndex: 0, score: 90, isNGWarning: false, ngReason: null },
      ]);
      expect(result.tableSlots).toEqual([
        { tableIndex: 1, user: winner, matches: result.userMap.get('@alice') },
      ]);
      expect(result.scoreSummary).toEqual({
        totalScore: 90,
        averageScore: 90,
        firstChoiceCount: 1,
        secondChoiceCount: 0,
        thirdChoiceCount: 0,
        flatPreferenceCount: 0,
        unpreferredCount: 0,
        ngWarningCount: 0,
      });
    },
  );

  it('M002 は希望点が最大になるように応募者を出勤キャストへ割り当てる', () => {
    const result = runMatching(
      [
        createUser('Alice', '@alice', ['Cast B'], 'ranked', [createCastId('Cast B')]),
        createUser('Bob', '@bob', ['Cast A'], 'ranked', [createCastId('Cast A')]),
      ],
      [createCast('Cast A'), createCast('Cast B')],
      'M002',
      { rotationCount: 1, totalTables: 2 },
    );

    expect(result.ngConflict).toBeUndefined();
    expect(result.userMap.get('@alice')?.[0]?.cast.name).toBe('Cast B');
    expect(result.userMap.get('@bob')?.[0]?.cast.name).toBe('Cast A');
    expect(result.scoreSummary).toMatchObject({
      totalScore: 180,
      averageScore: 90,
      firstChoiceCount: 2,
    });
  });

  it('M002 は同名キャストをIDで区別して希望先へ割り当てる', () => {
    const result = runMatching(
      [createUser('Alice', '@alice', ['同名キャスト'], 'ranked', [2])],
      [createCast('同名キャスト', undefined, 1), createCast('同名キャスト', undefined, 2)],
      'M002',
      { rotationCount: 1, totalTables: 2 },
    );

    expect(result.userMap.get('@alice')?.[0]).toMatchObject({
      cast: { id: 2 },
      rank: 1,
      score: 90,
    });
    expect(result.scoreSummary).toMatchObject({
      firstChoiceCount: 1,
      totalScore: 90,
    });
  });

  it('順不同希望は50点として集計し、希望外には含めない', () => {
    const result = runMatching(
      [
        createUser(
          'Alice',
          '@alice',
          ['Cast A', 'Cast B', 'Cast C', 'Cast D'],
          'flat',
          ['Cast A', 'Cast B', 'Cast C', 'Cast D'].map(createCastId),
        ),
      ],
      [createCast('Cast D')],
      'M002',
      { rotationCount: 1, totalTables: 1 },
    );

    expect(result.userMap.get('@alice')?.[0]).toMatchObject({
      cast: { name: 'Cast D' },
      rank: 0,
      score: 50,
    });
    expect(result.scoreSummary).toMatchObject({
      totalScore: 50,
      flatPreferenceCount: 1,
      unpreferredCount: 0,
    });
  });

  it('出勤キャスト数やローテーション数が不足すると容量不足として失敗する', () => {
    const result = runMatching(
      [createUser('Alice', '@alice', ['Cast A']), createUser('Bob', '@bob', ['Cast B'])],
      [createCast('Cast A')],
      'M002',
      { rotationCount: 1, totalTables: 2 },
    );

    expect(result).toMatchObject({
      ngConflict: true,
      failureReason: 'insufficient-capacity',
    });
    expect(result.scoreSummary).toBeUndefined();
  });

  it('NGしかない場合は常に候補から除外し、NG競合として失敗する', () => {
    const result = runMatching(
      [createUser('Alice', '@alice', ['Cast A'])],
      [createCast('Cast A', '@alice')],
      'M002',
      { rotationCount: 1, totalTables: 1 },
    );

    expect(result).toMatchObject({
      ngConflict: true,
      failureReason: 'ng-conflict',
    });
  });

  it('M003 はキャスト単位を作れない設定を invalid-settings として返す', () => {
    const result = runMatching(
      [createUser('Alice', '@alice', ['Cast A'])],
      [createCast('Cast A'), createCast('Cast B'), createCast('Cast C')],
      'M003',
      {
        usersPerTable: 1,
        castsPerRotation: 2,
        rotationCount: 1,
        totalTables: 1,
      },
    );

    expect(result).toMatchObject({
      ngConflict: true,
      failureReason: 'invalid-settings',
    });
  });

  it('M003でもNGしかない場合は候補から除外する', () => {
    const result = runMatching(
      [createUser('Alice', '@alice', ['Cast A'])],
      [createCast('Cast A', '@alice')],
      'M003',
      {
        usersPerTable: 1,
        castsPerRotation: 1,
        rotationCount: 1,
        totalTables: 1,
      },
    );

    expect(result).toMatchObject({
      ngConflict: true,
      failureReason: 'ng-conflict',
    });
    expect(result.userMap.get('@alice')).toBeUndefined();
    expect(result.scoreSummary).toBeUndefined();
  });
});

describe('runSingleCastMatching', () => {
  const users: UserBean[] = [
    createUser('Alice', '@alice', ['Cast A']),
    createUser('Bob', '@bob', ['Cast B']),
  ];
  const casts: CastBean[] = [
    { id: 1, name: 'Cast A', is_present: true },
    { id: 2, name: 'Cast B', is_present: true },
    { id: 3, name: 'Resting', is_present: false },
  ];

  it('出勤キャストだけを使い、指定テーブル数まで空席を補う', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);

    const result = runSingleCastMatching(users, casts, 3, 1, true);

    expect(result.ngConflict).toBeUndefined();
    expect(result.userMap.size).toBe(2);
    expect(result.tableSlots).toHaveLength(3);
    expect(result.tableSlots?.[2]).toEqual({ user: null, matches: [], tableIndex: 3 });
    expect(
      [...result.userMap.values()].flat().every((match) => match.cast.name !== 'Resting'),
    ).toBe(true);
  });

  it('応募者数またはローテーション数が出勤キャスト数を超える場合は容量不足にする', () => {
    expect(runSingleCastMatching(users, [casts[0]], 2, 1, true)).toMatchObject({
      ngConflict: true,
      failureReason: 'insufficient-capacity',
    });
    expect(runSingleCastMatching([users[0]], casts, 1, 3, true)).toMatchObject({
      ngConflict: true,
      failureReason: 'insufficient-capacity',
    });
  });

  it('応募者または出勤キャストがない場合は空の結果を返す', () => {
    expect(runSingleCastMatching([], casts, 1, 1, true)).toEqual({ userMap: new Map() });
    expect(runSingleCastMatching(users, [casts[2]], 1, 1, true)).toEqual({ userMap: new Map() });
  });

  it('登録順モードではランダム化しない', () => {
    const random = vi.spyOn(Math, 'random');

    runSingleCastMatching(users, casts, 2, 1, false);

    expect(random).not.toHaveBeenCalled();
  });
});

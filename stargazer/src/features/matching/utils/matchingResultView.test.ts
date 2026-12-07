import { describe, expect, it } from 'vitest';
import type { CastBean, UserBean } from '@/types/entities';
import type { MatchedCast, TableSlot } from './matchingIo';
import {
  buildCastResultRows,
  buildResultRows,
  formatFailureMessage,
  getAssignmentsForColumn,
  getCastResultColumnKeys,
  getCastResultColumnLabel,
  getMatchPreference,
  getRotationLabel,
  groupMatchesByRotation,
  groupTableSlots,
} from './matchingResultView';

const alice: UserBean = { name: 'Alice', x_id: '@alice', casts: ['Cast A'], preference_mode: 'ranked', raw_extra: [] };
const bob: UserBean = { name: 'Bob', x_id: '@bob', casts: ['Cast B'], preference_mode: 'ranked', raw_extra: [] };
const castA: CastBean = { id: 1, name: 'Cast A', is_present: true };
const castB: CastBean = { id: 2, name: 'Cast B', is_present: true };
const inactiveCast: CastBean = { id: 3, name: 'Inactive', is_present: false };

const aliceMatch: MatchedCast = { cast: castA, rank: 1, rotationIndex: 0, score: 90, isNGWarning: false, ngReason: null };
const bobMatch: MatchedCast = { cast: castB, rank: 0, rotationIndex: 1, score: 50, isNGWarning: false, ngReason: null };

describe('matching result presenters', () => {
  it('応募者順に結果行を構築し、未割り当ては空配列にする', () => {
    const rows = buildResultRows([alice, bob], new Map([['@alice', [aliceMatch]]]));

    expect(rows).toEqual([
      { user: alice, matches: [aliceMatch] },
      { user: bob, matches: [] },
    ]);
  });

  it('キャスト別行は出勤キャスト順を保ち、割り当てがある外部キャストも含める', () => {
    const externalCast: CastBean = { id: 4, name: 'External', is_present: true };
    const rows = buildCastResultRows(
      [
        { user: alice, matches: [aliceMatch] },
        { user: bob, matches: [{ ...bobMatch, cast: externalCast }] },
      ],
      [castA, inactiveCast],
    );

    expect(rows.map((row) => row.cast.name)).toEqual(['Cast A', 'External']);
    expect(rows[0].assignments).toEqual([{ user: alice, match: aliceMatch }]);
    expect(rows[1].assignments[0].user).toBe(bob);
  });

  it('同名でもIDが異なるキャストは別の結果行へ集計する', () => {
    const firstCast: CastBean = { id: 1, name: '同名キャスト', is_present: true };
    const secondCast: CastBean = { id: 2, name: '同名キャスト', is_present: true };
    const firstMatch: MatchedCast = { ...aliceMatch, cast: firstCast, rank: 1 };
    const secondMatch: MatchedCast = { ...bobMatch, cast: secondCast, rank: 0 };

    const rows = buildCastResultRows([
      { user: alice, matches: [firstMatch] },
      { user: bob, matches: [secondMatch] },
    ], [firstCast, secondCast]);

    expect(rows.map((row) => row.cast.id)).toEqual([1, 2]);
    expect(rows[0].assignments).toEqual([{ user: alice, match: firstMatch }]);
    expect(rows[1].assignments).toEqual([{ user: bob, match: secondMatch }]);
  });

  it('希望表示を rank と score から分類する', () => {
    expect(getMatchPreference({ ...aliceMatch, rank: 1 })).toEqual({ label: '第1希望', tone: 'First' });
    expect(getMatchPreference({ ...aliceMatch, rank: 2 })).toEqual({ label: '第2希望', tone: 'Second' });
    expect(getMatchPreference({ ...aliceMatch, rank: 3 })).toEqual({ label: '第3希望', tone: 'Third' });
    expect(getMatchPreference({ ...aliceMatch, rank: 0, score: 50 })).toEqual({ label: '希望', tone: 'Flat' });
    expect(getMatchPreference({ ...aliceMatch, rank: 0, score: 0 })).toEqual({ label: '希望外', tone: 'Outside' });
  });

  it('ローテーション表示とグループ順を整える', () => {
    expect(getRotationLabel(1)).toBe('第2ラウンド');
    // @ts-expect-error 必須のrotationIndexが欠けた外部結果の表示経路を検証する。
    expect(groupMatchesByRotation([{ ...bobMatch, rotationIndex: 2 }, { ...aliceMatch, rotationIndex: undefined }])).toEqual([
      { rotationIndex: 2, matches: [{ ...bobMatch, rotationIndex: 2 }] },
      { rotationIndex: undefined, matches: [{ ...aliceMatch, rotationIndex: undefined }] },
    ]);
  });

  it('キャスト別結果の列キーと列ラベルを返す', () => {
    const rows = [
      { user: alice, matches: [aliceMatch] },
      { user: bob, matches: [bobMatch] },
    ];

    expect(getCastResultColumnKeys(rows)).toEqual([0, 1]);
    expect(getCastResultColumnLabel(null)).toBe('応対する応募者');
    expect(getCastResultColumnLabel(0)).toBe('第1ラウンド');
  });

  it('列キーに対応する割り当てだけを返す', () => {
    const castRow = {
      cast: castA,
      assignments: [
        { user: alice, match: aliceMatch },
        { user: bob, match: bobMatch },
      ],
    };

    expect(getAssignmentsForColumn(castRow, null)).toHaveLength(2);
    expect(getAssignmentsForColumn(castRow, 0)).toEqual([{ user: alice, match: aliceMatch }]);
  });

  it('テーブル番号ごとにスロットをまとめる', () => {
    const slots: TableSlot[] = [
      { user: alice, matches: [aliceMatch], tableIndex: 2 },
      { user: bob, matches: [bobMatch], tableIndex: 1 },
      { user: null, matches: [], tableIndex: 3 },
    ];

    expect(groupTableSlots(slots)).toEqual([
      { tableIndex: 1, slots: [slots[1]] },
      { tableIndex: 2, slots: [slots[0]] },
      { tableIndex: 3, slots: [slots[2]] },
    ]);
  });

  it.each([
    ['time-limit', 'マッチング処理が30秒以内に完了しませんでした。もう一度実行してください。'],
    ['insufficient-capacity', '出席キャスト数またはテーブル数が不足しているため、割り当てを作成できませんでした。'],
    ['invalid-settings', 'マッチング設定に不整合があるため、有効な割り当てを作れませんでした。'],
    ['ng-conflict', 'NG条件により割り当てを作成できませんでした。設定または応募データを見直してください。'],
    [undefined, 'NG条件により割り当てを作成できませんでした。設定または応募データを見直してください。'],
  ] as const)('失敗理由%sは対応する日本語全文を返す', (reason, expected) => {
    expect(formatFailureMessage(reason)).toBe(expected);
  });
});

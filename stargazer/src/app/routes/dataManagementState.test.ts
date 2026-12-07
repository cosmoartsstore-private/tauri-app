import { describe, expect, it } from 'vitest';
import type { MatchedCast, TableSlot } from '@/features/matching/utils/matchingIo';
import type { CastBean, UserBean } from '@/types/entities';
import { buildPreLotteryChecks } from './dataManagementNavigation';
import { buildDataManagementState } from './dataManagementState';

function user(overrides: Partial<UserBean> = {}): UserBean {
  return {
    name: 'Applicant',
    x_id: '@applicant',
    casts: [],
    preference_mode: 'ranked',
    raw_extra: [],
    ...overrides,
  };
}

function cast(id: number, name: string, isPresent = true): CastBean {
  return { id, name, is_present: isPresent };
}

function match(value: CastBean): MatchedCast {
  return { cast: value, rank: 0, rotationIndex: 0, score: 0, isNGWarning: false, ngReason: null };
}

describe('buildDataManagementState', () => {
  it('現在の出席者と有効な応募・抽選状態から利用可能な工程を構築する', () => {
    const applicant = user();

    const viewModel = buildDataManagementState({
      applicants: [applicant],
      casts: [cast(1, 'Cast A'), cast(2, 'Cast B', false)],
      currentWinners: [applicant],
      matchingResult: null,
      tableSlots: undefined,
      matchingTypeCode: 'M001',
      isLotteryResultCurrent: true,
    });

    expect(viewModel).toEqual({
      attendingCastNames: ['Cast A'],
      hasApplicants: true,
      applicantIdentityIssues: [],
      hasApplicantIdentityIssues: false,
      isLotteryOnly: false,
      showUnavailableCastWarning: false,
      hasUnavailableApplicantCastReferences: false,
      hasUnavailableMatchingResultCasts: false,
      hasUnresolvedCastReferences: false,
      hasDeletedApplicantCastReferences: false,
      hasDeletedCastReferences: false,
      unavailableCastNames: '',
      disabledTabs: new Set(),
    });
  });

  it('空欄と重複したX IDの行を返し、抽選とマッチングを利用不可にする', () => {
    const applicants = [
      user({ name: 'First', x_id: ' Duplicate ' }),
      user({ name: 'Second', x_id: 'duplicate' }),
      user({ name: 'Third', x_id: '   ' }),
    ];

    const viewModel = buildDataManagementState({
      applicants,
      casts: [],
      currentWinners: [applicants[0]],
      matchingResult: null,
      tableSlots: undefined,
      matchingTypeCode: 'M001',
      isLotteryResultCurrent: true,
    });

    expect(viewModel.applicantIdentityIssues).toEqual([
      { rowNumber: 1, xId: ' Duplicate ', kind: 'duplicate' },
      { rowNumber: 2, xId: 'duplicate', kind: 'duplicate' },
      { rowNumber: 3, xId: '   ', kind: 'empty' },
    ]);
    expect(viewModel.hasApplicantIdentityIssues).toBe(true);
    expect(viewModel.disabledTabs).toEqual(new Set(['lottery', 'matching']));
  });

  it('未解決・削除済み・結果内の参照をまとめ、4件以上は先頭3件と残数で表示する', () => {
    const applicants = [
      user({ name: 'MissingIds', x_id: '@missing_ids', casts: ['未解決A'] }),
      user({ name: 'Deleted', x_id: '@deleted', casts: ['削除A'], cast_ids: [99] }),
    ];
    const resultCast = cast(100, '結果A');
    const slotCast = cast(101, '結果B');
    const matchingResult = new Map([['@missing_ids', [match(resultCast)]]]);
    const tableSlots: TableSlot[] = [
      { user: null, matches: [match(slotCast), match(resultCast)], tableIndex: 0 },
    ];

    const viewModel = buildDataManagementState({
      applicants,
      casts: [cast(1, 'Current')],
      currentWinners: applicants,
      matchingResult,
      tableSlots,
      matchingTypeCode: 'M002',
      isLotteryResultCurrent: true,
    });

    expect(viewModel.showUnavailableCastWarning).toBe(true);
    expect(viewModel.hasUnavailableApplicantCastReferences).toBe(true);
    expect(viewModel.hasUnavailableMatchingResultCasts).toBe(true);
    expect(viewModel.hasUnresolvedCastReferences).toBe(true);
    expect(viewModel.hasDeletedApplicantCastReferences).toBe(true);
    expect(viewModel.hasDeletedCastReferences).toBe(true);
    expect(viewModel.unavailableCastNames).toBe('未解決A、削除A、結果A、ほか1件');
    expect(viewModel.disabledTabs).toEqual(new Set());
  });

  it('抽選のみでも応募者の参照問題を警告し、結果由来の問題は対象外にする', () => {
    const applicant = user({ casts: ['未解決'], cast_ids: [null] });

    const viewModel = buildDataManagementState({
      applicants: [applicant],
      casts: [],
      currentWinners: [applicant],
      matchingResult: null,
      tableSlots: undefined,
      matchingTypeCode: 'M000',
      isLotteryResultCurrent: true,
    });

    expect(viewModel.isLotteryOnly).toBe(true);
    expect(viewModel.hasUnresolvedCastReferences).toBe(true);
    expect(viewModel.showUnavailableCastWarning).toBe(true);
    expect(viewModel.hasUnavailableApplicantCastReferences).toBe(true);
    expect(viewModel.hasUnavailableMatchingResultCasts).toBe(false);
    expect(viewModel.disabledTabs).toEqual(new Set(['matching']));
  });

  it('応募者がいなければ抽選とマッチングを利用不可にし、古い抽選結果ではマッチングのみ利用不可にする', () => {
    const emptyViewModel = buildDataManagementState({
      applicants: [],
      casts: [],
      currentWinners: [],
      matchingResult: null,
      tableSlots: undefined,
      matchingTypeCode: 'M001',
      isLotteryResultCurrent: false,
    });
    expect(emptyViewModel.hasApplicants).toBe(false);
    expect(emptyViewModel.disabledTabs).toEqual(new Set(['lottery', 'matching']));

    const applicant = user();
    const staleViewModel = buildDataManagementState({
      applicants: [applicant],
      casts: [cast(1, 'Cast A')],
      currentWinners: [applicant],
      matchingResult: null,
      tableSlots: undefined,
      matchingTypeCode: 'M001',
      isLotteryResultCurrent: false,
    });
    expect(staleViewModel.disabledTabs).toEqual(new Set(['matching']));
  });
});

describe('buildPreLotteryChecks', () => {
  it('抽選のみモードでは出席キャストを検証しない', () => {
    expect(
      buildPreLotteryChecks({
        attendingCastNames: [],
        currentWinnerCount: 0,
        isLotteryOnly: true,
      }),
    ).toEqual([
      {
        level: 'ok',
        label: '抽選結果',
        detail: 'なし',
      },
    ]);
  });

  it('マッチングを伴う抽選では出席キャスト未設定をエラーにする', () => {
    expect(
      buildPreLotteryChecks({
        attendingCastNames: [],
        currentWinnerCount: 0,
        isLotteryOnly: false,
      })[0],
    ).toEqual({
      level: 'error',
      label: '出席キャスト',
      detail: '0名 — 出席管理で出席状態を設定してください',
    });
  });

  it('出席キャストが4名以上の場合は先頭3名と残り人数を表示する', () => {
    expect(
      buildPreLotteryChecks({
        attendingCastNames: ['Cast A', 'Cast B', 'Cast C', 'Cast D'],
        currentWinnerCount: 2,
        isLotteryOnly: false,
      }),
    ).toEqual([
      {
        level: 'ok',
        label: '出席キャスト',
        detail: '4名（Cast A, Cast B, Cast C、ほか1名）',
      },
      {
        level: 'warning',
        label: '抽選結果',
        detail: '2件（再実行すると上書き）',
      },
    ]);
  });
});

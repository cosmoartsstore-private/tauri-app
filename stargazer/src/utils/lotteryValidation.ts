import { messages } from '@/messages/ja';
import type { SameDaySlotUnit } from '@/types/sessionWorkflow';
import { selectM003Capacity } from './matchingCapacity';
import { isTableBasedMatching, type MatchingTypeCode } from './matchingTypeCodes';

export interface LotteryValidationParams {
  matchingTypeCode: MatchingTypeCode;
  totalWinners: number;
  lotteryCount?: number;
  guaranteedCount?: number;
  availableLotteryCandidateCount?: number;
  rotationCount: number;
  totalTables: number;
  activeCastCount: number;
  castsPerRotation: number;
  usersPerTable: number;
  reserveSameDaySlots: boolean | undefined;
  sameDaySlotCount?: number;
  sameDaySlotUnit?: SameDaySlotUnit;
}

export interface LotteryValidationResult {
  errors: string[];
  warnings: string[];
  info: string[];
}

/** 抽選とマッチング条件の組み合わせを検証し、画面に表示するメッセージへ変換する。 */
export function validateLotteryConditions({ matchingTypeCode, totalWinners, lotteryCount, guaranteedCount = 0, availableLotteryCandidateCount, rotationCount, totalTables, activeCastCount, castsPerRotation, usersPerTable, reserveSameDaySlots, sameDaySlotCount = 0, sameDaySlotUnit = 'table' }: LotteryValidationParams): LotteryValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const info: string[] = [];
  const normalizedSameDaySlotCount = reserveSameDaySlots && Number.isFinite(sameDaySlotCount)
    ? Math.max(0, Math.floor(sameDaySlotCount))
    : 0;
  const displayedLotteryCount = lotteryCount ?? Math.max(0, totalWinners - guaranteedCount);

  if (
    availableLotteryCandidateCount !== undefined
    && displayedLotteryCount > availableLotteryCandidateCount
  ) {
    errors.push(messages.lotteryValidation.insufficientCandidates({ lotteryCount: displayedLotteryCount, candidateCount: availableLotteryCandidateCount }));
  }

  if (matchingTypeCode === 'M000') {
    info.push(messages.lotteryValidation.lotteryOnlyInfo);
  } else if (matchingTypeCode === 'M003') {
    const { completeCastUnitCount, physicalSeatCount, reservedSeatCount, lotterySeatCount, unreservedEmptySeatCount, hasUnreservedEmptySeats, hasUnreservedEmptyTables, hasIncompleteCastUnit, staffedTableCount, expectedCapacity } = selectM003Capacity({ totalTables, usersPerTable, totalWinners, activeCastCount, castsPerRotation, reservedSameDaySlotCount: normalizedSameDaySlotCount, sameDaySlotUnit });

    info.push((sameDaySlotUnit === 'table'
      ? messages.lotteryValidation.groupSeatSummaryByTable
      : messages.lotteryValidation.groupSeatSummaryByPerson)({ totalTables, physicalSeatCount, sameDaySlotCount: normalizedSameDaySlotCount, reservedSeatCount, lotterySeatCount }));

    if (reservedSeatCount > physicalSeatCount) {
      errors.push(messages.lotteryValidation.sameDaySlotsExceedCapacity({ reservedSeatCount, physicalSeatCount }));
    }

    if (totalWinners > lotterySeatCount) {
      errors.push(messages.lotteryValidation.insufficientGroupSeats({ lotterySeatCount, totalWinners }));
    }

    if (!reserveSameDaySlots && hasUnreservedEmptySeats) {
      errors.push(messages.lotteryValidation.emptySeatsDisallowed({ emptySeatCount: unreservedEmptySeatCount }));
    }
    if (hasUnreservedEmptyTables && !reserveSameDaySlots) {
      errors.push(messages.lotteryValidation.emptyTablesDisallowed({ totalTables, winnerTableCount: Math.ceil(totalWinners / usersPerTable) }));
    }

    if (hasIncompleteCastUnit) {
      errors.push(messages.lotteryValidation.castUnitMismatch({ activeCastCount, castsPerRotation }));
    }

    if (rotationCount > completeCastUnitCount) {
      errors.push(messages.lotteryValidation.rotationCountExceedsCastUnits({ rotationCount, completeCastUnitCount }));
    }

    if (reserveSameDaySlots && unreservedEmptySeatCount > 0) {
      warnings.push(messages.lotteryValidation.extraSeats({ extraSeatCount: unreservedEmptySeatCount }));
    }

    if (totalWinners > expectedCapacity) {
      errors.push(messages.lotteryValidation.groupCapacityExceeded({ totalWinners, staffedTableCount, reservedSeatCount, expectedCapacity }));
    } else if (totalWinners < expectedCapacity) {
      warnings.push(messages.lotteryValidation.groupCapacityShortfall({ totalWinners, staffedTableCount, reservedSeatCount, expectedCapacity }));
    }
  } else {
    const reservedTableCount = normalizedSameDaySlotCount;
    const lotteryTableCount = Math.max(0, totalTables - reservedTableCount);
    const requiredCastCount = totalWinners + reservedTableCount;
    info.push(messages.lotteryValidation.tableSeatSummary({ totalTables, reservedTableCount, lotteryTableCount }));

    if (reservedTableCount > totalTables) {
      errors.push(messages.lotteryValidation.sameDayTablesExceedCapacity({ reservedTableCount, totalTables }));
    }

    if (isTableBasedMatching(matchingTypeCode) && lotteryTableCount < totalWinners) {
      errors.push(messages.lotteryValidation.insufficientTables({ lotteryTableCount, totalWinners }));
    }

    if (requiredCastCount > activeCastCount) {
      errors.push(messages.lotteryValidation.moreRequiredTablesThanCasts({ requiredCastCount, activeCastCount }));
    } else if (requiredCastCount < activeCastCount) {
      warnings.push(messages.lotteryValidation.moreCastsThanWinners({ activeCastCount, requiredCastCount }));
    }

    if (rotationCount > activeCastCount) {
      errors.push(messages.lotteryValidation.rotationCountExceedsCasts({ rotationCount, activeCastCount }));
    }
  }
  info.push(messages.lotteryValidation.totalWinnerSummary({ lotteryCount: displayedLotteryCount, guaranteedCount, totalWinners }));

  return { errors, warnings, info };
}

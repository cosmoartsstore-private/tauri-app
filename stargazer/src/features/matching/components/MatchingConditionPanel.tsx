// マッチング実行条件の要約を表示する。

import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import shared from '@/styles/shared.module.css';
import { selectM003Capacity } from '@/utils/matchingCapacity';
import { MATCHING_TYPE_SUMMARY_LABELS } from '@/utils/matchingTypeCodes';
import styles from './MatchingConditionPanel.module.css';

interface MatchingConditionPanelProps {
  disabled?: boolean;
}

export function MatchingConditionPanel({ disabled = false }: MatchingConditionPanelProps) {
  // 条件要約に必要な共有状態を取得する。
  const { setActivePage, casts, currentWinners, sessionWorkflow } = useAppContext();
  const { matchingTypeCode, rotationCount, totalTables, usersPerTable, castsPerRotation, reserveSameDaySlots, sameDaySlotCount, sameDaySlotUnit } = sessionWorkflow;

  // 現在の方式と参加データから、実行条件の要約行を組み立てる。
  const isGroupMode = matchingTypeCode === 'M003';
  const activeCastCount = casts.filter((cast) => cast.is_present).length;
  const m003Capacity = isGroupMode
    ? selectM003Capacity({
        totalTables,
        usersPerTable,
        totalWinners: currentWinners.length,
        activeCastCount,
        castsPerRotation,
        reservedSameDaySlotCount: reserveSameDaySlots ? sameDaySlotCount : 0,
        sameDaySlotUnit,
      })
    : null;
  const lotterySeatCount = m003Capacity?.lotterySeatCount ?? totalTables;
  const reservedTableCount = reserveSameDaySlots ? sameDaySlotCount : 0;
  const lotteryTableCount = Math.max(0, totalTables - reservedTableCount);
  const conditionItems = [
    { label: messages.MatchingConditionPanel.matchingType, value: MATCHING_TYPE_SUMMARY_LABELS[matchingTypeCode] },
    { label: messages.MatchingConditionPanel.winnerCount, value: messages.MatchingConditionPanel.peopleCount({ count: currentWinners.length }) },
    { label: messages.MatchingConditionPanel.attendingCasts, value: messages.MatchingConditionPanel.peopleCount({ count: activeCastCount }) },
    { label: messages.MatchingConditionPanel.rotationCount, value: String(rotationCount) },
    {
      label: isGroupMode
        ? messages.MatchingConditionPanel.lotterySeatCount
        : messages.MatchingConditionPanel.lotteryTableCount,
      value: isGroupMode
        ? messages.MatchingConditionPanel.seatCount({ count: lotterySeatCount })
        : messages.MatchingConditionPanel.tableCount({ count: lotteryTableCount }),
    },
    // M003 では、共通条件にグループ制固有の席・キャスト条件を追加する。
    ...(isGroupMode ? [
      { label: messages.MatchingConditionPanel.totalTableCount, value: String(totalTables) },
      { label: messages.MatchingConditionPanel.guestsPerTable, value: String(usersPerTable) },
      { label: messages.MatchingConditionPanel.castsPerRotation, value: String(castsPerRotation) },
      {
        label: messages.MatchingConditionPanel.sameDaySlots,
        value: reserveSameDaySlots
          ? (sameDaySlotUnit === 'person'
            ? messages.MatchingConditionPanel.reservedPersonCount
            : messages.MatchingConditionPanel.reservedTableCount)({ count: sameDaySlotCount })
          : messages.MatchingConditionPanel.notReserved,
      },
    ] : [{
      label: messages.MatchingConditionPanel.sameDaySlots,
      value: reserveSameDaySlots
        ? messages.MatchingConditionPanel.reservedTableCount({ count: sameDaySlotCount })
        : messages.MatchingConditionPanel.notReserved,
    }]),
  ];

  const handleReturnToLottery = () => {
    setActivePage('lottery');
  };

  return (
    <div className={styles.executionPanel}>
      <div className={styles.conditionHeader}>
        <div>
          <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleSm}`}>{messages.MatchingConditionPanel.heading}</h2>
          <p className={`${shared.pageHeaderSubtitle} ${styles.conditionLead}`}>{messages.MatchingConditionPanel.description}</p>
        </div>
        <button type="button" className={shared.btnSecondary} disabled={disabled} onClick={handleReturnToLottery}>{messages.MatchingConditionPanel.returnToLottery}</button>
      </div>

      <div className={styles.conditionSummaryGrid}>
        {conditionItems.map((item) => (
          <div key={item.label} className={styles.conditionSummaryItem}>
            <span className={styles.conditionSummaryLabel}>{item.label}</span>
            <strong className={styles.conditionSummaryValue}>{item.value}</strong>
          </div>
        ))}
      </div>

      <p className={styles.conditionSummaryNote}>{messages.MatchingConditionPanel.note}</p>
    </div>
  );
}

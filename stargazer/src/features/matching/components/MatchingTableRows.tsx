import type { TableSlotGroup } from '@/features/matching/utils/matchingResultView';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import { formatXAccountIdForDisplay } from '@/utils/xId';
import styles from './MatchingPage.module.css';
import { RotationMatchList } from './MatchingResultCells';

interface MatchingTableRowsProps {
  groups: TableSlotGroup[];
}

/** テーブル別マッチング結果を、席単位の表行として表示する。 */
export function MatchingTableRows({ groups }: MatchingTableRowsProps) {
  return (
    <>
      {groups.flatMap(({ tableIndex, slots }) => slots.map((slot, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 空席行には固有IDがなく、テーブル内の席順（1始まり）自体が行の識別子であるため。
        <tr key={`${tableIndex}-${index}`}>
          <td className={`${shared.tableCell} ${styles.matchingResultTable__table}`}>{messages.MatchingPage.tableNumber({ number: tableIndex })}</td>
          <td className={`${shared.tableCell} ${styles.matchingResultTable__seat}`}>{index + 1}</td>
          <td className={`${shared.tableCell} ${styles.matchingResultTable__guest}`}>{slot.user?.name ?? messages.MatchingPage.emptySeat}</td>
          <td className={`${shared.tableCell} ${styles.matchingResultTable__id}`}>{slot.user ? formatXAccountIdForDisplay(slot.user.x_id) : messages.MatchingPage.unassigned}</td>
          <td className={`${shared.tableCell} ${styles.matchingResultTable__matches}`}>
            {slot.matches.length === 0 ? (
              /* 割り当てキャストがいない席 */
              <span className={styles.castResultEmpty}>{messages.MatchingPage.castUnassigned}</span>
            ) : (
              /* 回ごとの割り当てキャスト一覧 */
              <RotationMatchList matches={slot.matches} />
            )}
          </td>
        </tr>
      )))}
    </>
  );
}

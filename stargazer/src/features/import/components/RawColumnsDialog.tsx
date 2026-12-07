import { AppDialog } from '@/components/AppDialog';
import { getImportHeaderLabel, type ImportSourceRow } from '@/features/import/utils/importPreviewModel';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import styles from './ImportPage.module.css';

interface RawColumnsDialogProps {
  open: boolean;
  headers: string[];
  sourceRows: ImportSourceRow[];
  columnIndexes: number[];
  issueRowNumbers: Set<number>;
  xIdColumnIndex: number;
  onOpenChange: (open: boolean) => void;
}

/** 元TSVの全セルを、取込後も保持する元行番号で確認するダイアログ。 */
export function RawColumnsDialog({ open, headers, sourceRows, columnIndexes, issueRowNumbers, xIdColumnIndex, onOpenChange }: RawColumnsDialogProps) {
  return (
    <AppDialog open={open} onOpenChange={onOpenChange} title={messages.ImportPage.rawColumnsDialogTitle} showClose className={styles.importRawModal} headerClassName={styles.importRawModalHeader}>
      <div className={styles.importRawModalMeta}>
        <span>{messages.ImportPage.columnCount({ count: columnIndexes.length })}</span>
        <span>{messages.ImportPage.rowCount({ count: sourceRows.length })}</span>
      </div>
      <div className={`${styles.importRawTableScroll} ${shared.customScrollbar}`}>
        <table className={styles.importRawTable}>
          <thead>
            <tr>
              <th className={styles.importRawRowIndex}>{messages.ImportPage.rowNumberHeader}</th>
              {columnIndexes.map((columnIndex) => (
                <th key={columnIndex}>{columnIndex + 1}: {getImportHeaderLabel(headers, columnIndex)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sourceRows.map((row) => (
              <tr key={row.rowNumber}>
                <th className={styles.importRawRowIndex} scope="row">{row.rowNumber}</th>
                {columnIndexes.map((columnIndex) => {
                  const cell = row.cells[columnIndex] ?? '';
                  const hasIdentityIssue = issueRowNumbers.has(row.rowNumber)
                    && columnIndex === xIdColumnIndex;
                  return <td key={columnIndex} className={hasIdentityIssue ? styles.importRawCellWarn : undefined}>{cell || <span className={styles.importCellEmpty}>{messages.common.emptyMarker}</span>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppDialog>
  );
}

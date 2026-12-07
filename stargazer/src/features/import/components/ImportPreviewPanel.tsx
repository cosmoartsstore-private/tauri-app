import { ChevronDown, Sheet } from 'lucide-react';
import React from 'react';
import type { ColumnMapping } from '@/features/import/utils/importFormat';
import { IMPORT_PREVIEW_MAX_ROWS, type ImportPreviewModel } from '@/features/import/utils/importPreviewModel';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import { formatXAccountIdForDisplay } from '@/utils/xId';
import styles from './ImportPage.module.css';

function getCastGridStyle(columnCount: number): React.CSSProperties {
  return { gridTemplateColumns: `repeat(${columnCount}, minmax(128px, 128px))` };
}

interface ImportPreviewPanelProps {
  open: boolean;
  sourceRowCount: number;
  castInputType: ColumnMapping['castInputType'];
  model: ImportPreviewModel;
  disabled?: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenRawColumns: () => void;
  onImportAndOpenLottery: () => void;
  onImportOnly: () => void;
}

/** 変換後の応募者、本人確認エラー、取込操作を同じ検証モデルから表示する。 */
export function ImportPreviewPanel({ open, sourceRowCount, castInputType, model, disabled = false, onOpenChange, onOpenRawColumns, onImportAndOpenLottery, onImportOnly }: ImportPreviewPanelProps) {
  const previewTableId = React.useId();
  const importCount = model.canImport ? model.mappedRows.length : 0;
  const previewCastGridStyle = getCastGridStyle(model.previewCastColumnIndexes.length);
  const getPreviewCastItemClassName = (cast: string) => (
    `${styles.importPreviewCastGridItem}${cast ? '' : ` ${styles.importPreviewCastGridItemEmpty}`}`
  );
  const chevronClassName = `${styles.importDisclosureChevron}${open ? ` ${styles.importDisclosureChevronOpen}` : ''}`;
  const handleToggle = () => onOpenChange(!open);

  return (
    <div className={styles.importPreviewSection}>
      <div className={`${styles.importSectionHeader} ${styles.importPreviewHeader}`}>
        <button type="button" className={`${styles.importPreviewHeaderMain} ${styles.importDisclosureToggle}`} aria-expanded={open} aria-controls={previewTableId} onClick={handleToggle}>
          <ChevronDown size={14} className={chevronClassName} aria-hidden="true" />
          {messages.ImportPage.previewTitle}
          <span className={styles.importPreviewCount}>{messages.ImportPage.previewCount({ count: Math.min(IMPORT_PREVIEW_MAX_ROWS, sourceRowCount) })}</span>
        </button>
        <button type="button" className={`${shared.btnSecondary} ${styles.importRawColumnsBtn}`} onClick={onOpenRawColumns}><Sheet size={13} />{messages.ImportPage.showAllColumns}</button>
      </div>

      <div id={previewTableId} className={`${shared.tableContainer} ${shared.customScrollbar} ${styles.importPreviewTableContainer}`} hidden={!open}>
        <table className={styles.importPreviewTable}>
          <thead>
            <tr>
              <th className={styles.importPreviewNameCell}>{messages.ImportPage.userNameLabel}</th>
              <th className={styles.importPreviewIdCell}>{messages.ImportPage.xIdLabel}</th>
              {castInputType === 'multiple' ? (
                <th className={styles.importPreviewFlatCastCell}>{messages.ImportPage.preferredCasts}</th>
              ) : (
                <>
                  <th>{messages.ImportPage.preferredCastColumn({ rank: 1 })}</th>
                  <th>{messages.ImportPage.preferredCastColumn({ rank: 2 })}</th>
                  <th>{messages.ImportPage.preferredCastColumn({ rank: 3 })}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {model.previewRows.map(({ sourceRow, user }) => {
              const hasIdentityIssue = model.issueRowNumbers.has(sourceRow.rowNumber);
              const idCellClassName = `${styles.importPreviewIdCell}${
                hasIdentityIssue ? ` ${styles.importPreviewIdCellWarn}` : ''
              }`;
              return (
                <tr key={sourceRow.rowNumber}>
                  <td className={styles.importPreviewNameCell}>
                    {user.name || <span className={styles.importCellEmpty}>{messages.common.emptyMarker}</span>}
                  </td>
                  <td className={idCellClassName}>
                    {user.x_id
                      ? formatXAccountIdForDisplay(user.x_id)
                      : <span className={styles.importCellWarn}>{messages.ImportPage.emptyValue}</span>}
                  </td>
                  {castInputType === 'multiple' ? (
                    <td className={styles.importPreviewFlatCastCell}>
                      <div className={styles.importPreviewCastGrid} style={previewCastGridStyle}>
                        {model.previewCastColumnIndexes.map((index) => {
                          const cast = user.casts[index] ?? '';
                          return <span key={index} className={getPreviewCastItemClassName(cast)}>{cast}</span>;
                        })}
                      </div>
                    </td>
                  ) : (
                    [0, 1, 2].map((index) => (
                      <td key={index}>{user.casts[index] || <span className={styles.importCellEmpty}>{messages.common.emptyMarker}</span>}</td>
                    ))
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {model.identityIssues.length > 0 && (
        <div className={styles.importIssuePanel} aria-live="polite">{messages.ImportPage.identityIssueSummary}</div>
      )}

      <div className={styles.importFooter}>
        <div className={styles.importValidation}>
          <span className={styles.importValidationOk}>{messages.ImportPage.importableCount({ count: importCount })}</span>
        </div>
        <div className={styles.importFooterActions}>
          <button type="button" className={`${shared.btnSecondary} ${styles.importSubmitBtn}`} disabled={disabled || !model.canProceedToLottery} onClick={onImportAndOpenLottery}>{messages.ImportPage.proceedToLottery}</button>
          <button type="button" className={`${shared.btnPrimary} ${styles.importSubmitBtn}`} disabled={disabled || !model.canImport} onClick={onImportOnly}>{messages.ImportPage.importCount({ count: importCount })}</button>
        </div>
      </div>
    </div>
  );
}

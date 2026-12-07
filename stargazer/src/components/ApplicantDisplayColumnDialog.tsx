// 応募一覧と抽選結果で共用する任意表示列の選択ダイアログ。

import type React from 'react';
import { useState } from 'react';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import { type ApplicantDisplayColumn, normalizeApplicantDisplayColumnIds } from '@/utils/applicantDisplayColumns';
import { AppDialog } from './AppDialog';
import styles from './ApplicantDisplayColumnDialog.module.css';

interface ApplicantDisplayColumnDialogProps {
  columns: readonly ApplicantDisplayColumn[];
  selectedColumnIds: readonly string[];
  onApply: (columnIds: readonly string[]) => void;
  onClose: () => void;
}

export function ApplicantDisplayColumnDialog({ columns, selectedColumnIds, onApply, onClose }: ApplicantDisplayColumnDialogProps) {
  const [draftColumnIds, setDraftColumnIds] = useState<string[]>(() => normalizeApplicantDisplayColumnIds(selectedColumnIds, columns));
  const handleOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const handleColumnToggle = (event: React.ChangeEvent<HTMLInputElement>) => {
    const { checked, value } = event.currentTarget;
    setDraftColumnIds((current) => checked
      ? [...current, value]
      : current.filter((columnId) => columnId !== value));
  };
  const handleClear = () => setDraftColumnIds([]);
  const handleApply = () => onApply(normalizeApplicantDisplayColumnIds(draftColumnIds, columns));

  return (
    <AppDialog open onOpenChange={handleOpenChange} title={messages.ApplicantDisplayColumns.dialogTitle} description={messages.ApplicantDisplayColumns.dialogDescription} className={styles.displayColumnDialog} descriptionClassName={styles.displayColumnDialogDescription} showClose>
      <fieldset className={styles.displayColumnFieldset}>
        <legend className={styles.displayColumnLegend}>{messages.ApplicantDisplayColumns.additionalColumnsHeading}</legend>
        <div className={`${styles.displayColumnList} ${shared.customScrollbar}`}>
          {columns.map((column) => (
            <label key={column.id} className={styles.displayColumnOption}>
              <input type="checkbox" value={column.id} checked={draftColumnIds.includes(column.id)} onChange={handleColumnToggle} />
              <span>{column.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <footer className={styles.displayColumnDialogActions}>
        <button type="button" className={shared.btnSecondary} disabled={draftColumnIds.length === 0} onClick={handleClear}>{messages.ApplicantDisplayColumns.clearSelection}</button>
        <button type="button" className={shared.btnPrimary} onClick={handleApply}>{messages.ApplicantDisplayColumns.applySelection}</button>
      </footer>
    </AppDialog>
  );
}

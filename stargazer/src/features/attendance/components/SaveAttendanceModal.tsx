// 出欠記録の日付と参加キャストを確認して保存するモーダルを表示する。

import { type FormEvent, useId } from 'react';
import { AppDialog } from '@/components/AppDialog';
import type { AttendanceDateRecordStatus } from '@/features/attendance/types/attendance';
import { parseRecordDate } from '@/features/attendance/utils/recordDate';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { CastBean } from '@/types/entities';
import { AttendanceDateField } from './AttendanceDateField';
import styles from './AttendancePage.module.css';

interface SaveAttendanceModalProps {
  presentCasts: CastBean[];
  presentCount: number;
  saving: boolean;
  recordDate: string;
  dateRecordStatus: AttendanceDateRecordStatus;
  onClose: () => void;
  onRecordDateChange: (value: string) => void;
  onSave: () => Promise<void>;
}

export function SaveAttendanceModal({ presentCasts, presentCount, saving, recordDate, dateRecordStatus, onClose, onRecordDateChange, onSave }: SaveAttendanceModalProps) {
  // 入力日付と保存状況から、保存可否と表示文言を導出する。
  const parsedRecordDate = parseRecordDate(recordDate);
  const hasInvalidRecordDate = recordDate.length === 10 && parsedRecordDate === null;
  const canSave = parsedRecordDate !== null
    && (dateRecordStatus === 'absent' || dateRecordStatus === 'exists');
  const recordDateInputId = useId();
  const recordStatusMessageId = useId();
  const attendingCastsLabelId = useId();
  const recordStatusMessage = hasInvalidRecordDate
    ? messages.SaveAttendanceModal.invalidDate
    : dateRecordStatus === 'exists'
    ? messages.SaveAttendanceModal.overwriteNote
    : dateRecordStatus === 'checking'
      ? messages.SaveAttendanceModal.checkingRecord
      : dateRecordStatus === 'failed'
        ? messages.SaveAttendanceModal.recordCheckFailed
        : null;
  const saveButtonLabel = saving
    ? messages.common.saving
    : dateRecordStatus === 'exists'
      ? messages.SaveAttendanceModal.overwriteSave
      : messages.common.save;

  // モーダルの開閉と保存操作を親へ委譲する。
  const handleOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !canSave) return;
    void onSave();
  };

  return (
    <AppDialog open onOpenChange={handleOpenChange} title={messages.SaveAttendanceModal.dialogTitle} showClose useDefaultContentClass={false} className={styles.saveModalPanel} headerClassName={styles.modalHeader} titleClassName={styles.modalTitle} closeClassName={styles.modalClose}>
      <form className={styles.saveModalForm} onSubmit={handleSubmit}>
        <div className={styles.saveModalBody}>
          <div className={styles.saveModalCol}>
            <label className={styles.saveModalColLabel} htmlFor={recordDateInputId}>{messages.SaveAttendanceModal.recordDate}</label>
            <AttendanceDateField id={recordDateInputId} value={recordDate} onValueChange={onRecordDateChange} autoFocus ariaInvalid={hasInvalidRecordDate} ariaDescribedBy={recordStatusMessage ? recordStatusMessageId : undefined} />
          </div>
          <div className={`${styles.saveModalCol} ${styles.saveModalColCenter}`}>
            <span className={styles.saveModalColLabel}>{messages.SaveAttendanceModal.attendeeCount}</span>
            <div className={styles.saveCountRow}>
              <span className={styles.saveCountNum}>{presentCount}</span>
              <span className={styles.saveCountUnit}>{messages.SaveAttendanceModal.attendeeUnit}</span>
            </div>
          </div>
          <div className={`${styles.saveModalCol} ${styles.saveModalColCasts}`}>
            <span id={attendingCastsLabelId} className={styles.saveModalColLabel}>{messages.SaveAttendanceModal.attendingCasts}</span>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: スクロール可能な出席予定者一覧をキーボードで操作できるようにするため。 */}
            <ul className={styles.saveCastList} tabIndex={0} aria-labelledby={attendingCastsLabelId}>
              {presentCasts.map((cast) => (
                <li key={cast.id} className={styles.saveCastItem}>{cast.name}</li>
              ))}
            </ul>
          </div>
        </div>
        <div className={styles.modalFooter}>
          {recordStatusMessage && <span id={recordStatusMessageId} className={styles.overwriteNote} role={hasInvalidRecordDate || dateRecordStatus === 'failed' ? 'alert' : 'status'}>{recordStatusMessage}</span>}
          <div className={styles.modalFooterActions}>
            <button type="button" className={shared.btnSecondary} onClick={onClose}>{messages.common.cancel}</button>
            <button type="submit" className={`${shared.btnPrimary} ${styles.attendanceRecordButton}`} disabled={saving || !canSave}>{saveButtonLabel}</button>
          </div>
        </div>
      </form>
    </AppDialog>
  );
}

// 確定当選者の選択一覧を表示し、対象X IDを直接通知する。

import { Check } from 'lucide-react';
import { AppDialog } from '@/components/AppDialog';
import dialogStyles from '@/components/ConfirmModal.module.css';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { UserBean } from '@/types/entities';
import { formatXAccountIdForDisplay } from '@/utils/xId';
import styles from './LotteryPage.module.css';

function getGuaranteedApplicantClassName(isSelected: boolean): string {
  return [
    styles.guaranteedSelectModalList__item,
    isSelected ? styles.guaranteedSelectModalList__itemSelected : '',
  ].filter(Boolean).join(' ');
}

interface GuaranteedApplicantButtonProps {
  user: UserBean;
  selected: boolean;
  onToggle: (xId: string) => Promise<void>;
}

function GuaranteedApplicantButton({ user, selected, onToggle }: GuaranteedApplicantButtonProps) {
  const handleClick = () => { void onToggle(user.x_id); };
  const displayXId = formatXAccountIdForDisplay(user.x_id);
  const displayName = user.name || displayXId;

  return (
    <button type="button" aria-pressed={selected} className={getGuaranteedApplicantClassName(selected)} onClick={handleClick}>
      <span className={styles.guaranteedSelectModalList__check}>{selected && <Check size={12} strokeWidth={2.5} aria-hidden />}{selected ? messages.LotteryPage.selected : messages.LotteryPage.notSelected}</span>
      <span className={styles.guaranteedSelectModalList__name}>{displayName}</span>
      <span className={styles.guaranteedSelectModalList__id}>{displayXId}</span>
    </button>
  );
}

interface GuaranteedWinnerDialogProps {
  applicants: readonly UserBean[];
  guaranteedIds: ReadonlySet<string>;
  guaranteedCount: number;
  totalWinners: number;
  onClose: () => void;
  onToggle: (xId: string) => Promise<void>;
}

export function GuaranteedWinnerDialog({ applicants, guaranteedIds, guaranteedCount, totalWinners, onClose, onToggle }: GuaranteedWinnerDialogProps) {
  const guaranteedSelectionMessage = messages.LotteryPage.guaranteedSelectionMessage({ guaranteedCount, totalWinners });
  const handleOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  return (
    <AppDialog open onOpenChange={handleOpenChange} title={messages.LotteryPage.guaranteedSelectionTitle} description={guaranteedSelectionMessage} descriptionClassName={dialogStyles.modalMessage} className={styles.guaranteedSelectModalContent}>
      <div className={styles.guaranteedSelectModalList}>
        <div className={`${styles.guaranteedSelectModalList__scroll} ${shared.customScrollbar}`}>{applicants.map((user) => (<GuaranteedApplicantButton key={user.x_id} user={user} selected={guaranteedIds.has(user.x_id)} onToggle={onToggle} />))}</div>
      </div>
      <footer className={dialogStyles.modalButtons}>
        <button type="button" className={dialogStyles.modalBtnCancel} onClick={onClose}>{messages.common.close}</button>
      </footer>
    </AppDialog>
  );
}

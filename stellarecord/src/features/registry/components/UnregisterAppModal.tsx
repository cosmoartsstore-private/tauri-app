import type { AppCard } from '@/features/registry/types/registry';
import { closeDialog, closeDialogOnBackdrop, preventDialogCancel, useModalDialog } from '@/hooks/useModalDialog';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import styles from './RegistrySection.module.css';

interface UnregisterAppModalProps {
  app: AppCard;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/** 解除する登録を確認し、処理中の重複実行と閉じる操作を抑止する。 */
export function UnregisterAppModal({ app, isSubmitting, onClose, onConfirm }: UnregisterAppModalProps) {
  const dialogRef = useModalDialog();

  return (
    <dialog
      ref={dialogRef}
      className={shared.modalOverlay}
      aria-labelledby="unregister-app-title"
      aria-describedby="unregister-app-description unregister-app-path unregister-app-note"
      aria-busy={isSubmitting}
      onClose={onClose}
      onCancel={isSubmitting ? preventDialogCancel : undefined}
      onMouseDown={isSubmitting ? undefined : closeDialogOnBackdrop}
    >
      <div className={shared.modalContent}>
        {/* biome-ignore lint/a11y/noAutofocus: HTML dialog 仕様に従いモーダル表示時の初期フォーカスを指定する。 */}
        <h3 id="unregister-app-title" tabIndex={-1} autoFocus>{messages.UnregisterApp.title}</h3>
        <p id="unregister-app-description">{messages.UnregisterApp.description({ name: app.name })}</p>
        <p id="unregister-app-path" className={styles.unregisterPath}>{app.path}</p>
        <p id="unregister-app-note">{messages.UnregisterApp.filesRetained}</p>
        <div className={shared.modalActions}>
          <button type="button" className={shared.btn} onClick={closeDialog} disabled={isSubmitting}>{messages.common.cancel}</button>
          <button type="button" className={`${shared.btn} ${shared.danger}`} onClick={onConfirm} disabled={isSubmitting}>{messages.UnregisterApp.confirm}</button>
        </div>
      </div>
    </dialog>
  );
}

// キャスト別NGと要注意人物の二つの管理ワークフローを切り替えるページ。

import { type KeyboardEvent, type MouseEvent, useEffect, useState } from 'react';
import { ConfirmDialog, NoticeDialog } from '@/components/ConfirmModal';
import { useCastNgManagement } from '@/features/ng-management/hooks/useCastNgManagement';
import { useCautionUserManagement } from '@/features/ng-management/hooks/useCautionUserManagement';
import { useProfileLinkConfirmation } from '@/features/ng-management/hooks/useProfileLinkConfirmation';
import { useUnsavedNotesGuard } from '@/features/ng-management/hooks/useUnsavedNotesGuard';
import { flushPendingPageCommits } from '@/lib/pageCommitRegistry';
import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import shared from '@/styles/shared.module.css';
import { formatXAccountIdForDisplay } from '@/utils/xId';
import { CastNgPanel } from './CastNgPanel';
import { CautionUserPanel } from './CautionUserPanel';
import styles from './NgUserManagementPage.module.css';

export { resolveDisplayedThreshold, resolveSelectedCastId } from '@/features/ng-management/utils/ngUserManagementModel';

export type NgManagementTab = 'cast-ng' | 'caution';

interface NgUserManagementPageProps {
  initialTab?: NgManagementTab;
  onBusyChange?: (busy: boolean) => void;
}

/** 選択中のタブだけへ強調classを加える。 */
function getNgSubTabClassName(isActive: boolean): string {
  return [
    styles.ngSubTab,
    isActive ? styles.ngSubTabActive : '',
  ].filter(Boolean).join(' ');
}

export function NgUserManagementPage({ initialTab = 'cast-ng', onBusyChange }: NgUserManagementPageProps) {
  // ページ全体で共有するタブ選択と、操作結果を通知するalert。
  const [ngTab, setNgTab] = useState<NgManagementTab>(initialTab);
  const [pendingFocusTab, setPendingFocusTab] = useState<NgManagementTab | null>(null);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);

  // 両ワークフローが参照するイベント共有データとContext更新契約。
  const { casts, setCasts, matchingSettings, setMatchingSettings, currentEventName } = useAppContext();

  // 保存調停は各workflowへ分離し、ページはタブと共通ダイアログだけを統括する。
  const castNg = useCastNgManagement({ casts, setCasts, currentEventName, showAlert: setAlertMessage });
  const cautionUsers = useCautionUserManagement({ casts, matchingSettings, setMatchingSettings, currentEventName, showAlert: setAlertMessage });
  const profileLink = useProfileLinkConfirmation({ showAlert: setAlertMessage });
  const unsavedNotes = useUnsavedNotesGuard();
  const isBusy = castNg.state.isSaving
    || cautionUsers.state.isSaving
    || cautionUsers.state.isSavingThreshold;

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    if (pendingFocusTab === null || isBusy || ngTab !== pendingFocusTab) return;
    document.getElementById(`ng-management-tab-${pendingFocusTab}`)?.focus();
    setPendingFocusTab(null);
  }, [isBusy, ngTab, pendingFocusTab]);

  // JSXから呼ぶページ単位のタブ・ダイアログ操作。
  async function selectNgTab(nextTab: NgManagementTab): Promise<boolean> {
    if (nextTab === ngTab) return true;
    if (isBusy || !await flushPendingPageCommits()) return false;
    setNgTab(nextTab);
    setPendingFocusTab(nextTab);
    return true;
  }

  // 閾値入力のblurでタブが先に無効化され、続くclickが失われることを防ぐ。
  function handleTabMouseDown(event: MouseEvent<HTMLButtonElement>): void {
    if (!isBusy) event.preventDefault();
  }

  function handleCastNgTabClick(): void {
    void selectNgTab('cast-ng');
  }

  function handleCautionTabClick(): void {
    void selectNgTab('caution');
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: NgManagementTab): void {
    if (isBusy) return;
    const currentIndex = tab === 'cast-ng' ? 0 : 1;
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') nextIndex = currentIndex === 0 ? 1 : 0;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = 1;
    else return;

    event.preventDefault();
    const nextTab: NgManagementTab = nextIndex === 0 ? 'cast-ng' : 'caution';
    void selectNgTab(nextTab);
  }

  const handleCastNgTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => handleTabKeyDown(event, 'cast-ng');
  const handleCautionTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => handleTabKeyDown(event, 'caution');

  function handleAlertConfirm(): void {
    setAlertMessage(null);
  }

  function handleCastNgDeleteConfirm(): void {
    void castNg.confirmDelete();
  }

  function handleCautionDeleteConfirm(): void {
    void cautionUsers.confirmDelete();
  }

  function handleProfileLinkConfirm(): void {
    void profileLink.confirm();
  }

  // 保存状態に追随する確認ラベルと、選択中アカウントのリンク確認文。
  const deleteNgConfirmLabel = castNg.state.isSaving
    ? messages.NgUserManagementPage.deleting
    : messages.common.delete;
  const unregisterCautionConfirmLabel = cautionUsers.state.isSaving
    ? messages.NgUserManagementPage.unregistering
    : messages.NgUserManagementPage.unregister;
  const deleteNgRegistrationMessage = castNg.pendingDelete
    ? messages.NgUserManagementPage.deleteNgRegistrationMessage({
        label: castNg.pendingDelete.entry.username?.trim()
          || (castNg.pendingDelete.entry.accountId
            ? formatXAccountIdForDisplay(castNg.pendingDelete.entry.accountId)
            : '')
          || messages.NgUserManagementPage.ngUserFallback,
      })
    : '';
  const unregisterCautionMessage = cautionUsers.pendingDeleteAccountId
    ? messages.NgUserManagementPage.unregisterCautionMessage({ accountId: formatXAccountIdForDisplay(cautionUsers.pendingDeleteAccountId) })
    : '';
  const openProfileMessage = profileLink.pendingLink
    ? messages.NgUserManagementPage.openLinkMessage({ label: profileLink.pendingLink.label })
    : '';

  return (
    <div className={`${shared.pageWrapper} ${shared.pageWrapperInner} ${styles.ngPage}`}>
      <div className={styles.ngSubTabs} role="tablist" aria-label={messages.NgUserManagementPage.tabListLabel}>
        <button id="ng-management-tab-cast-ng" type="button" role="tab" aria-controls="ng-management-tabpanel" aria-selected={ngTab === 'cast-ng'} tabIndex={ngTab === 'cast-ng' ? 0 : -1} className={getNgSubTabClassName(ngTab === 'cast-ng')} disabled={isBusy} onMouseDown={handleTabMouseDown} onClick={handleCastNgTabClick} onKeyDown={handleCastNgTabKeyDown}>{messages.NgUserManagementPage.castNgTab}</button>
        <button id="ng-management-tab-caution" type="button" role="tab" aria-controls="ng-management-tabpanel" aria-selected={ngTab === 'caution'} tabIndex={ngTab === 'caution' ? 0 : -1} className={getNgSubTabClassName(ngTab === 'caution')} disabled={isBusy} onMouseDown={handleTabMouseDown} onClick={handleCautionTabClick} onKeyDown={handleCautionTabKeyDown}>{messages.NgUserManagementPage.cautionTab}</button>
      </div>

      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: WAI-ARIA Tabsパターンに従いtabpanelをキーボード遷移先としてフォーカス可能にするため。 */}
      <div id="ng-management-tabpanel" className={shared.pageTabContent} role="tabpanel" aria-labelledby={`ng-management-tab-${ngTab}`} tabIndex={0}>
        {ngTab === 'cast-ng' && <CastNgPanel controller={castNg} notesDiscardGeneration={unsavedNotes.discardGeneration} onEntryNotesDirtyChange={unsavedNotes.handleDirtyChange} onRequestProfileLink={profileLink.request} />}
        {ngTab === 'caution' && <CautionUserPanel controller={cautionUsers} notesDiscardGeneration={unsavedNotes.discardGeneration} onEntryNotesDirtyChange={unsavedNotes.handleDirtyChange} onRequestProfileLink={profileLink.request} />}
      </div>

      {unsavedNotes.dialogOpen && (
        <ConfirmDialog title={messages.NgUserManagementPage.unsavedNotesTitle} message={messages.NgUserManagementPage.unsavedNotesMessage} confirmLabel={messages.NgUserManagementPage.discardUnsavedNotes} cancelLabel={messages.common.cancel} intent="danger" onConfirm={unsavedNotes.discard} onCancel={unsavedNotes.keepEditing} />
      )}

      {alertMessage && (
        <NoticeDialog title={messages.InternalManagementPage.ngManagementTab} message={alertMessage} closeLabel={messages.common.close} onClose={handleAlertConfirm} />
      )}
      {castNg.pendingDelete && (
        <ConfirmDialog title={messages.NgUserManagementPage.deleteNgRegistrationTitle} message={deleteNgRegistrationMessage} confirmLabel={deleteNgConfirmLabel} cancelLabel={messages.common.cancel} confirmDisabled={castNg.state.isSaving} intent="danger" onConfirm={handleCastNgDeleteConfirm} onCancel={castNg.cancelDelete} />
      )}
      {cautionUsers.pendingDeleteAccountId && (
        <ConfirmDialog title={messages.NgUserManagementPage.unregisterCautionTitle} message={unregisterCautionMessage} confirmLabel={unregisterCautionConfirmLabel} cancelLabel={messages.common.cancel} confirmDisabled={cautionUsers.state.isSaving} intent="danger" onConfirm={handleCautionDeleteConfirm} onCancel={cautionUsers.cancelDelete} />
      )}
      {profileLink.pendingLink && (
        <ConfirmDialog title={messages.common.openLink} message={openProfileMessage} confirmLabel={messages.common.openLink} cancelLabel={messages.common.cancel} onConfirm={handleProfileLinkConfirm} onCancel={profileLink.cancel} />
      )}
    </div>
  );
}

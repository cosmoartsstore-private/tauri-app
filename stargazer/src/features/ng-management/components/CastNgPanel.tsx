import { ExternalLink, Search, X } from 'lucide-react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { type CastNgFormValues, NG_DISPLAY_NAME_MAX_LENGTH, NG_NOTES_MAX_LENGTH, NG_SEARCH_MAX_LENGTH } from '@/features/ng-management/utils/ngUserManagementModel';
import { flushPendingPageCommits } from '@/lib/pageCommitRegistry';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { CastBean, NGUserEntry } from '@/types/entities';
import { buildXProfileUrl, formatXAccountIdForDisplay, X_ACCOUNT_ID_INPUT_MAX_LENGTH } from '@/utils/xId';
import { EntryDetailsEditor } from './EntryDetailsEditor';
import styles from './NgUserManagementPage.module.css';

export interface CastNgPanelController {
  state: {
    filteredCasts: CastBean[];
    selectedCastId: number | null;
    selectedCast: CastBean | null;
    search: string;
    form: CastNgFormValues;
    isSaving: boolean;
  };
  actions: {
    setSearch: (value: string) => void;
    selectCast: (castId: number) => void;
    updateForm: (patch: Partial<CastNgFormValues>) => void;
    add: () => Promise<void>;
    requestDelete: (castId: number, entry: NGUserEntry) => void;
    updateNotes: (castId: number, entryIndex: number, notes: string) => Promise<void>;
  };
}

export interface CastNgPanelProps {
  controller: CastNgPanelController;
  notesDiscardGeneration: number;
  onEntryNotesDirtyChange: (editorId: string, dirty: boolean) => void;
  onRequestProfileLink: (accountId: string | undefined, fallbackLabel: string) => void;
}

interface CastListItemProps {
  cast: CastBean;
  isSelected: boolean;
  onSelect: (castId: number) => void;
}

function CastListItem({ cast, isSelected, onSelect }: CastListItemProps) {
  // 選択状態と登録件数から一覧行の表示を決める。
  const className = [
    shared.managementListItem,
    isSelected ? shared.managementListItemSelected : '',
  ].filter(Boolean).join(' ');
  const ngEntryCount = cast.ng_entries?.length ?? 0;

  function handleSelectClick(): void {
    onSelect(cast.id);
  }

  return (
    <button type="button" className={className} aria-pressed={isSelected} onClick={handleSelectClick}>
      <span className={`${shared.managementListItem__info} ${shared.managementListItem__name}`}>{cast.name}</span>
      {ngEntryCount > 0 && <span className={styles.ngCastList__count}>{ngEntryCount}</span>}
    </button>
  );
}

interface CastNgEntryRowProps {
  castId: number;
  entry: NGUserEntry;
  entryIndex: number;
  isSaving: boolean;
  notesDiscardGeneration: number;
  onRequestDelete: (castId: number, entry: NGUserEntry) => void;
  onEntryNotesDirtyChange: (editorId: string, dirty: boolean) => void;
  onUpdateNotes: (castId: number, entryIndex: number, notes: string) => Promise<void>;
  onRequestProfileLink: (accountId: string | undefined, fallbackLabel: string) => void;
}

function CastNgEntryRow({ castId, entry, entryIndex, isSaving, notesDiscardGeneration, onRequestDelete, onEntryNotesDirtyChange, onUpdateNotes, onRequestProfileLink }: CastNgEntryRowProps) {
  // 登録内容から表示名、リンク可否、操作ラベルを導出する。
  const fallbackLabel = entry.username ?? messages.NgUserManagementPage.ngUserFallback;
  const displayAccountId = entry.accountId
    ? formatXAccountIdForDisplay(entry.accountId)
    : null;
  const accountLabel = displayAccountId ?? fallbackLabel;
  const hasProfileLink = buildXProfileUrl(entry.accountId) !== null;
  const openProfileAriaLabel = messages.NgUserManagementPage.openXAccountAriaLabel({ accountId: accountLabel });
  const deleteNgRegistrationAriaLabel = messages.NgUserManagementPage.deleteNgRegistrationAriaLabel({ label: accountLabel });

  // この行の型付き対象を、各DOMイベントから直接親の操作へ渡す。
  function handleProfileLinkClick(): void {
    onRequestProfileLink(entry.accountId, fallbackLabel);
  }

  function handleDeleteClick(): void {
    void (async () => {
      if (!await flushPendingPageCommits()) return;
      onRequestDelete(castId, entry);
    })();
  }

  function handleDetailsSave(notes: string): Promise<void> {
    return onUpdateNotes(castId, entryIndex, notes);
  }

  return (
    <div className={styles.ngDetailItem}>
      <div className={styles.ngDetailSummary}>
        <div className={styles.ngCastGrid__text}>
          <span className={styles.ngCastGrid__textName}>{entry.username ?? messages.common.unnamed}</span>
          <span className={styles.ngCastGrid__textId}>{displayAccountId ?? messages.NgUserManagementPage.noId}</span>
        </div>
        {hasProfileLink && (
          <button type="button" className={styles.ngLinkButton} aria-label={openProfileAriaLabel} onClick={handleProfileLinkClick}><ExternalLink size={14} /></button>
        )}
        <button type="button" className={styles.ngCastGrid__remove} aria-label={deleteNgRegistrationAriaLabel} onClick={handleDeleteClick}><X size={14} aria-hidden="true" /></button>
      </div>
      <EntryDetailsEditor notes={entry.notes} disabled={isSaving} discardGeneration={notesDiscardGeneration} onSave={handleDetailsSave} onDirtyChange={onEntryNotesDirtyChange} />
    </div>
  );
}

/** キャストの検索・選択と、選択中キャストのNG登録を表示する。 */
export function CastNgPanel({ controller, notesDiscardGeneration, onEntryNotesDirtyChange, onRequestProfileLink }: CastNgPanelProps) {
  // controllerが管理する表示状態。
  const { filteredCasts, selectedCastId, selectedCast, search, form, isSaving } = controller.state;

  // controllerが提供する検索、選択、登録、更新操作。
  const { setSearch, selectCast, updateForm, add, requestDelete, updateNotes } = controller.actions;

  // 検索と追加フォームのDOMイベントを、対応する状態更新へ接続する。
  function handleSearchChange(event: ChangeEvent<HTMLInputElement>): void {
    setSearch(event.target.value);
  }

  function handleUsernameChange(event: ChangeEvent<HTMLInputElement>): void {
    updateForm({ username: event.target.value });
  }

  function handleAccountIdChange(event: ChangeEvent<HTMLInputElement>): void {
    updateForm({ accountId: event.target.value });
  }

  function handleNotesChange(event: ChangeEvent<HTMLInputElement>): void {
    updateForm({ notes: event.target.value });
  }

  function handleAddInputKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void add();
  }

  function handleAddClick(): void {
    void add();
  }

  async function selectCastWithGuard(castId: number): Promise<void> {
    if (isSaving || castId === selectedCastId || !await flushPendingPageCommits()) return;
    selectCast(castId);
  }

  function handleCastSelect(castId: number): void {
    void selectCastWithGuard(castId);
  }

  return (
    <div className={shared.managementDetailLayout}>
      <div className={shared.managementListPanel}>
        <div className={shared.managementListPanel__search}>
          <Search size={14} className={shared.managementListPanel__searchIcon} />
          <input type="search" className={shared.managementListPanel__searchInput} placeholder={messages.common.searchPlaceholder} aria-label={messages.common.searchPlaceholder} value={search} maxLength={NG_SEARCH_MAX_LENGTH} onChange={handleSearchChange} />
        </div>
        <div className={`${shared.managementListPanel__items} ${shared.customScrollbar}`}>
          {filteredCasts.length === 0 ? (
            <div className={shared.managementListPanel__empty}>{messages.NgUserManagementPage.noCasts}</div>
          ) : (
            filteredCasts.map((cast) => (<CastListItem key={cast.id} cast={cast} isSelected={selectedCastId === cast.id} onSelect={handleCastSelect} />))
          )}
        </div>
      </div>

      {selectedCast ? (
        <div className={`${shared.managementDetailPanel} ${shared.customScrollbar}`}>
          <div className={styles.ngDetailHeader}>
            <span className={shared.managementDetailLabel}>{messages.NgUserManagementPage.castNgHeading({ castName: selectedCast.name })}</span>
          </div>
          <div className={`${styles.ngPage__addRow} ${styles.ngPage__addRowSpaced}`}>
            <input type="text" className={`${shared.formInput} ${styles.ngPage__addInputName}`} placeholder={messages.NgUserManagementPage.usernamePlaceholder} aria-label={messages.NgUserManagementPage.usernamePlaceholder} value={form.username} maxLength={NG_DISPLAY_NAME_MAX_LENGTH} onChange={handleUsernameChange} />
            <input type="text" className={`${shared.formInput} ${styles.ngPage__addInputId}`} placeholder={messages.NgUserManagementPage.xIdPlaceholder} aria-label={messages.NgUserManagementPage.xIdPlaceholder} value={form.accountId} maxLength={X_ACCOUNT_ID_INPUT_MAX_LENGTH} onChange={handleAccountIdChange} onKeyDown={handleAddInputKeyDown} />
            <input type="text" className={`${shared.formInput} ${styles.ngPage__addInputNotes}`} placeholder={messages.NgUserManagementPage.optionalReasonAndNotes} aria-label={messages.NgUserManagementPage.optionalReasonAndNotes} value={form.notes} maxLength={NG_NOTES_MAX_LENGTH} onChange={handleNotesChange} onKeyDown={handleAddInputKeyDown} />
            <button type="button" className={`${shared.btnPrimary} ${shared.btnFixedH}`} disabled={isSaving} onClick={handleAddClick}>{isSaving ? messages.common.saving : messages.common.add}</button>
          </div>
          <div className={shared.managementDetailDivider} />
          {(selectedCast.ng_entries?.length ?? 0) === 0 ? (
            <div className={styles.ngDetailEmpty}>{messages.NgUserManagementPage.noNgRegistrations}</div>
          ) : (
            <div className={styles.ngDetailList}>
              {selectedCast.ng_entries?.map((entry, entryIndex) => {
                // X IDは同一キャスト内で一意なため、並び順が変わっても編集行を維持できる。
                const entryKey = `${selectedCast.id}-${entry.accountId}`;
                return (
                  <CastNgEntryRow key={entryKey} castId={selectedCast.id} entry={entry} entryIndex={entryIndex} isSaving={isSaving} notesDiscardGeneration={notesDiscardGeneration} onRequestDelete={requestDelete} onEntryNotesDirtyChange={onEntryNotesDirtyChange} onUpdateNotes={updateNotes} onRequestProfileLink={onRequestProfileLink} />
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className={shared.managementDetailEmpty}>
          <span>{messages.NgUserManagementPage.selectCastPrompt}</span>
        </div>
      )}
    </div>
  );
}

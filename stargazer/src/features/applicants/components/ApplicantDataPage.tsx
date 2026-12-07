// 応募者データの一覧表示・絞り込み・削除・再取込を管理するページ。

import { X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppDialog } from '@/components/AppDialog';
import { ApplicantDisplayColumnDialog } from '@/components/ApplicantDisplayColumnDialog';
import { AppSelect, type AppSelectOption } from '@/components/AppSelect';
import { ConfirmDialog, NoticeDialog } from '@/components/ConfirmModal';
import dialogStyles from '@/components/ConfirmModal.module.css';
import { COPY_FEEDBACK_DURATION_MS } from '@/config/constants';
import { useApplicantMutations } from '@/features/applicants/hooks/useApplicantMutations';
import { type ApplicantFilterMode, buildApplicantListViewModel, EMPTY_APPLICANT_ROW_DATA } from '@/features/applicants/utils/applicantListModel';
import { openExternalUrl } from '@/lib/tauri';
import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import shared from '@/styles/shared.module.css';
import type { CastBean, UserBean } from '@/types/entities';
import type { ImportPageInitialData } from '@/types/import';
import type { PageType } from '@/types/navigation';
import { type ApplicantDisplayColumn, getApplicantDisplayColumnValue } from '@/utils/applicantDisplayColumns';
import { buildXProfileUrl, formatXAccountIdForDisplay } from '@/utils/xId';
import styles from './ApplicantDataPage.module.css';

export interface ApplicantImportFormSlotProps {
  onImportUsers: (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => void;
  initialData?: ImportPageInitialData;
  onDraftChange?: (hasDraft: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}

interface ApplicantDataPageProps {
  onImportUsers: (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => void;
  initialImportData?: ImportPageInitialData;
  onDraftChange?: (hasDraft: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  hasUnsavedImportDraft?: boolean;
  renderImportForm: (props: ApplicantImportFormSlotProps) => React.ReactNode;
}

const UNRESOLVED_PREFERENCE_VALUE = '__unresolved__';
const REMOVE_PREFERENCE_VALUE = '__remove__';

function formatCastList(casts: string[]): string {
  return casts.filter(Boolean).join('、') || messages.common.emptyMarker;
}

function getCastGridStyle(columnCount: number): React.CSSProperties {
  const visibleColumnCount = Math.max(1, Math.min(columnCount, 3));
  return { gridTemplateColumns: `repeat(${visibleColumnCount}, minmax(0, 1fr))` };
}

function getPreferenceLabel(user: UserBean, index: number): string {
  return user.preference_mode === 'flat'
    ? messages.ApplicantDataPage.preferencePosition({ position: index + 1 })
    : messages.ApplicantDataPage.preferenceRank({ rank: index + 1 });
}

interface PendingXProfile {
  label: string;
  url: string;
}

interface XProfileButtonProps {
  accountId: string;
  onRequestOpen: (target: PendingXProfile) => void;
}

/** 有効なX IDだけを、確認ダイアログを開くプロフィール操作として表示する。 */
function XProfileButton({ accountId, onRequestOpen }: XProfileButtonProps) {
  const label = formatXAccountIdForDisplay(accountId);
  const profileUrl = buildXProfileUrl(accountId);
  if (!profileUrl) return <>{label || messages.ApplicantDataPage.xIdMissing}</>;

  const handleClick = () => onRequestOpen({ label, url: profileUrl });

  return (
    <button type="button" className={styles.applicantXProfileLink} aria-label={messages.ApplicantDataPage.openXProfileAriaLabel({ id: label })} aria-haspopup="dialog" onClick={handleClick}>{label}</button>
  );
}

interface DetailModalProps {
  user: UserBean;
  isCaution: boolean;
  ngCastNames: string[];
  unavailablePreferenceIndexes: number[];
  casts: CastBean[];
  extraFields: UserBean['raw_extra'];
  isSaving: boolean;
  readOnly: boolean;
  onSave: (updatedUser: UserBean) => Promise<boolean>;
  onRequestXProfileOpen: (target: PendingXProfile) => void;
  onClose: () => void;
}

function ApplicantDetailModal({ user, isCaution, ngCastNames, unavailablePreferenceIndexes, casts, extraFields, isSaving, readOnly, onSave, onRequestXProfileOpen, onClose }: DetailModalProps) {
  // 詳細ダイアログの警告状態と希望形式を応募者データから導出する。
  const hasNgCasts = ngCastNames.length > 0;
  const hasUnavailablePreferences = unavailablePreferenceIndexes.length > 0;
  const isFlatPreference = user.preference_mode === 'flat';
  const unavailablePreferenceIndexSet = useMemo(() => new Set(unavailablePreferenceIndexes), [unavailablePreferenceIndexes]);
  const [preferenceSelections, setPreferenceSelections] = useState<Record<number, string>>(() => Object.fromEntries(unavailablePreferenceIndexes.map((index) => [index, UNRESOLVED_PREFERENCE_VALUE])));
  const [copiedDetailKey, setCopiedDetailKey] = useState<string | null>(null);
  const [copyStatusMessage, setCopyStatusMessage] = useState('');
  const [copyAlertMessage, setCopyAlertMessage] = useState<string | null>(null);
  const copyResetTimerRef = useRef<number | null>(null);
  const castById = useMemo(() => new Map(casts.map((cast) => [cast.id, cast])), [casts]);
  const castOptions: AppSelectOption[] = useMemo(() => [{ value: UNRESOLVED_PREFERENCE_VALUE, label: messages.ApplicantDataPage.selectReplacementCast }, { value: REMOVE_PREFERENCE_VALUE, label: messages.ApplicantDataPage.removePreference }, ...casts.map((cast) => ({ value: String(cast.id), label: cast.name }))], [casts]);
  const selectedCastIds = Array.from(
    { length: Math.max(user.casts.length, user.cast_ids?.length ?? 0) },
    (_, index) => {
      if (!unavailablePreferenceIndexSet.has(index)) return user.cast_ids?.[index] ?? null;
      const selection = preferenceSelections[index];
      if (selection === undefined || selection === UNRESOLVED_PREFERENCE_VALUE || selection === REMOVE_PREFERENCE_VALUE) {
        return null;
      }
      return Number(selection);
    },
  );
  const hasDuplicateSelection = unavailablePreferenceIndexes.some((index) => {
    const castId = selectedCastIds[index];
    return castId !== null && selectedCastIds.some((otherCastId, otherIndex) => otherIndex !== index && otherCastId === castId);
  });
  const hasUnresolvedSelection = unavailablePreferenceIndexes.some((index) => preferenceSelections[index] === undefined || preferenceSelections[index] === UNRESOLVED_PREFERENCE_VALUE);
  const canSave = !readOnly && hasUnavailablePreferences && !hasUnresolvedSelection && !hasDuplicateSelection && !isSaving;
  const titleBadgeLabel = hasUnavailablePreferences
    ? messages.ApplicantDataPage.castCorrectionRequired
    : hasNgCasts
      ? messages.ApplicantDataPage.hasNgCast
      : isCaution
        ? messages.ApplicantDataPage.cautionUser
        : null;
  const handleOpenChange = (open: boolean) => {
    if (!open && !isSaving) onClose();
  };
  useEffect(() => () => {
    if (copyResetTimerRef.current !== null) window.clearTimeout(copyResetTimerRef.current);
  }, []);
  const handlePreferenceChange = (index: number, value: string) => {
    setPreferenceSelections((current) => ({ ...current, [index]: value }));
  };
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) return;
    const nextCasts = Array.from({ length: selectedCastIds.length }, (_, index) => user.casts[index] ?? '');
    const nextCastIds = [...selectedCastIds];
    for (const index of unavailablePreferenceIndexes) {
      const castId = nextCastIds[index];
      nextCasts[index] = castId === null ? '' : (castById.get(castId)?.name ?? '');
    }
    const activeFlatPreferences = nextCastIds.flatMap((castId, index) => (
      castId === null || nextCasts[index] === ''
        ? []
        : [{ castId, castName: nextCasts[index] }]
    ));
    const updatedUser = isFlatPreference
      ? { ...user, casts: activeFlatPreferences.map(({ castName }) => castName), cast_ids: activeFlatPreferences.map(({ castId }) => castId) }
      : { ...user, casts: nextCasts, cast_ids: nextCastIds };
    if (await onSave(updatedUser)) onClose();
  };
  const handleCopyDetailValue = async (key: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedDetailKey(key);
      setCopyStatusMessage(messages.ApplicantDataPage.copyStatus({ label }));
      if (copyResetTimerRef.current !== null) window.clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = window.setTimeout(() => {
        copyResetTimerRef.current = null;
        setCopiedDetailKey(null);
        setCopyStatusMessage('');
      }, COPY_FEEDBACK_DURATION_MS);
    } catch {
      setCopyAlertMessage(messages.ApplicantDataPage.copyFailed);
    }
  };
  const title = (
    <>
      {user.name || messages.common.unnamed}
      {titleBadgeLabel && (
        <span className={`${styles.applicantDetailTitleBadge} ${
          hasUnavailablePreferences ? styles.applicantCastIssueText : styles.cautionReason
        }`}>{titleBadgeLabel}</span>
      )}
    </>
  );

  const renderPreferenceValue = (index: number) => {
    const castName = user.casts[index] || messages.common.emptyMarker;
    if (!unavailablePreferenceIndexSet.has(index) || readOnly) return castName;
    const labelId = `applicant-preference-label-${user.id ?? 'unknown'}-${index}`;
    return (
      <div className={styles.applicantPreferenceEditor}>
        <span id={labelId} className={styles.applicantPreferenceOriginal}>{messages.ApplicantDataPage.currentInvalidPreference({ name: castName })}</span>
        <AppSelect value={preferenceSelections[index] ?? UNRESOLVED_PREFERENCE_VALUE} onValueChange={(value) => handlePreferenceChange(index, value)} options={castOptions} disabled={isSaving} className={styles.applicantPreferenceSelect} ariaLabelledBy={labelId} />
      </div>
    );
  };
  const preferenceIndexes = Array.from({ length: Math.max(user.casts.length, user.cast_ids?.length ?? 0) }, (_, index) => index).filter((index) => Boolean(user.casts[index]) || unavailablePreferenceIndexSet.has(index));
  const renderCopyableValue = (key: string, label: string, value: string, content: React.ReactNode = value) => {
    const isCopied = copiedDetailKey === key;
    return (
      <div className={styles.applicantDetailValue}>
        <div className={`${styles.applicantDetailValueContent} ${shared.customScrollbar}`}>{content}</div>
        {value !== '' && (
          <button type="button" className={styles.applicantDetailCopyButton} aria-label={(
              isCopied
                ? messages.ApplicantDataPage.copyCompleteAriaLabel
                : messages.ApplicantDataPage.copyValueAriaLabel
            )({ label })} onClick={() => { void handleCopyDetailValue(key, label, value); }}>
            {isCopied ? messages.ApplicantDataPage.copyComplete : messages.ApplicantDataPage.copyValue}
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      <AppDialog open onOpenChange={handleOpenChange} title={title} showClose className={styles.applicantDetailModal} titleClassName={styles.applicantDetailTitle} closeOnInteractOutside={!isSaving}>
        <form className={styles.applicantDetailForm} onSubmit={handleSubmit}>
          <p className={styles.applicantDetailCopyStatus} role="status" aria-live="polite" aria-atomic="true">{copyStatusMessage}</p>
          <div className={`${styles.applicantDetailModalBody} ${shared.customScrollbar}`}>
            {hasUnavailablePreferences && !readOnly && (
              <p className={styles.applicantPreferenceHelp} role="alert">{messages.ApplicantDataPage.preferenceCorrectionHelp}</p>
            )}
            <dl className={styles.applicantRow__detailGrid}>
              <dt>{messages.ApplicantDataPage.xIdLabel}</dt>
              <dd><XProfileButton accountId={user.x_id} onRequestOpen={onRequestXProfileOpen} /></dd>

              {user.vrc_url && (
                <>
                  <dt>{messages.ApplicantDataPage.vrcUrlLabel}</dt>
                  <dd>
                    {renderCopyableValue(
                      'vrc-url',
                      messages.ApplicantDataPage.vrcUrlLabel,
                      user.vrc_url,
                      <a href={user.vrc_url} target="_blank" rel="noreferrer">{user.vrc_url}</a>,
                    )}
                  </dd>
                </>
              )}

              {isFlatPreference && !hasUnavailablePreferences ? (
                /* 正常な一覧形式の希望キャストを1項目で表示する。 */
                <>
                  <dt>{messages.ApplicantDataPage.preferredCasts}</dt>
                  <dd>{formatCastList(user.casts)}</dd>
                </>
              ) : (
                /* 修正対象を含む希望は、対象位置ごとに選び直せるよう表示する。 */
                preferenceIndexes.map((index) => (
                  <React.Fragment key={index}>
                    <dt>{getPreferenceLabel(user, index)}</dt>
                    <dd>{renderPreferenceValue(index)}</dd>
                  </React.Fragment>
                ))
              )}

              {extraFields.map((field, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 追加列は同一見出し名の重複を許容するため、列位置を含めて一意キーを構成する。
                <React.Fragment key={`${field.key}-${index}`}>
                  <dt>{field.key}</dt>
                  <dd>{renderCopyableValue(`extra-${index}`, field.key, field.value)}</dd>
                </React.Fragment>
              ))}

              {hasNgCasts && (
                <>
                  <dt>{messages.ApplicantDataPage.ngCasts}</dt>
                  <dd className={styles.cautionReason}>{messages.ApplicantDataPage.ngReason({ names: ngCastNames.join('、') })}</dd>
                </>
              )}
            </dl>

            {hasDuplicateSelection && (
              <p className={styles.applicantPreferenceError} role="alert">{messages.ApplicantDataPage.duplicatePreference}</p>
            )}
          </div>
          {hasUnavailablePreferences && !readOnly && (
            <footer className={`${dialogStyles.modalButtons} ${styles.applicantPreferenceActions}`}>
              <button type="button" className={dialogStyles.modalBtnCancel} onClick={onClose} disabled={isSaving}>{messages.common.cancel}</button>
              <button type="submit" className={`${shared.btnPrimary} ${dialogStyles.modalBtnAction}`} disabled={!canSave}>{isSaving ? messages.ApplicantDataPage.savingPreferences : messages.ApplicantDataPage.savePreferences}</button>
            </footer>
          )}
        </form>
      </AppDialog>
      {copyAlertMessage && (
        <NoticeDialog title={messages.ApplicantDataPage.pageTitle} message={copyAlertMessage} closeLabel={messages.common.close} onClose={() => setCopyAlertMessage(null)} />
      )}
    </>
  );
}

interface RowProps {
  user: UserBean;
  isCaution: boolean;
  hasIdentityIssue: boolean;
  ngCastNames: string[];
  unavailablePreferenceIndexes: number[];
  isFlatList: boolean;
  flatCastColumnIndexes: number[];
  flatCastGridStyle: React.CSSProperties;
  displayColumns: readonly ApplicantDisplayColumn[];
  readOnly: boolean;
  onSelect: (user: UserBean) => void;
  onRemove: (user: UserBean) => void;
  onRequestXProfileOpen: (target: PendingXProfile) => void;
}

const ApplicantRow = React.memo<RowProps>(({ user, isCaution, hasIdentityIssue, ngCastNames, unavailablePreferenceIndexes, isFlatList, flatCastColumnIndexes, flatCastGridStyle, displayColumns, readOnly, onSelect, onRemove, onRequestXProfileOpen }) => {
  // 行の警告表示と行内操作を、この応募者へ束縛する。
  const hasAttention = isCaution || ngCastNames.length > 0;
  const unavailablePreferenceIndexSet = new Set(unavailablePreferenceIndexes);
  const rowClassName = `${styles.applicantRow}${
    hasAttention ? ` ${styles.applicantRowAttention}` : ''
  }${hasIdentityIssue ? ` ${styles.applicantRowIdentityIssue}` : ''
  }`;
  const displayXId = formatXAccountIdForDisplay(user.x_id);
  const applicantLabel = user.name || displayXId || messages.common.unnamed;
  const handleSelect = () => onSelect(user);
  const handleDelete = () => onRemove(user);
  const renderCastValue = (index: number, emptyMarker = true) => {
    const castName = user.casts[index] ?? '';
    if (!unavailablePreferenceIndexSet.has(index)) {
      return castName || (emptyMarker ? messages.common.emptyMarker : '');
    }
    if (readOnly) {
      return <span className={styles.applicantCastIssueValue}>{castName || messages.common.emptyMarker}</span>;
    }
    return <button type="button" className={styles.applicantCastIssueButton} onClick={handleSelect} aria-label={messages.ApplicantDataPage.correctPreferenceAriaLabel({ name: castName || messages.common.emptyMarker })}>{castName || messages.common.emptyMarker}</button>;
  };

  return (
    <tr className={rowClassName}>
      <td className={styles.applicantListNameCell}><button type="button" className={styles.applicantDetailButton} aria-label={messages.ApplicantDataPage.openDetailsAriaLabel({ label: applicantLabel })} onClick={handleSelect}>{user.name || messages.common.unnamed}</button></td>
      <td className={styles.applicantListIdCell}><XProfileButton accountId={user.x_id} onRequestOpen={onRequestXProfileOpen} /></td>
      {isFlatList ? (
        /* 希望キャストを一覧形式の1列で表示 */
        <td className={styles.applicantListFlatCastCell}>
          <div className={styles.applicantListCastGrid} style={flatCastGridStyle}>
            {flatCastColumnIndexes.map((index) => {
              const cast = user.casts[index] ?? '';
              const castClassName = `${styles.applicantListCastGridItem}${
                cast || unavailablePreferenceIndexSet.has(index) ? '' : ` ${styles.applicantListCastGridItemEmpty}`
              }${unavailablePreferenceIndexSet.has(index) ? ` ${styles.applicantListCastGridItemIssue}` : ''
              }`;
              return (
                <span key={index} className={castClassName}>{renderCastValue(index, false)}</span>
              );
            })}
          </div>
        </td>
      ) : (
        /* 希望キャストを順位別の3列で表示 */
        [0, 1, 2].map((index) => (
          <td key={index} className={`${styles.applicantListCastCell}${
            unavailablePreferenceIndexSet.has(index) ? ` ${styles.applicantListCastCellIssue}` : ''
          }`}>{renderCastValue(index)}</td>
        ))
      )}
      <td className={styles.applicantListNgCell}><NgCastCell ngCastNames={ngCastNames} /></td>
      {displayColumns.map((column) => {
        const value = getApplicantDisplayColumnValue(user, column);
        return (
          <td key={column.id} className={styles.applicantListOptionalCell}>
            {value.trim() ? value : messages.common.emptyMarker}
          </td>
        );
      })}
      <td className={styles.applicantListActionCell}><button type="button" className={styles.applicantDeleteButton} onClick={handleDelete} disabled={readOnly} aria-label={messages.ApplicantDataPage.deleteApplicantAriaLabel({ label: applicantLabel })}><X size={14} aria-hidden="true" /></button></td>
    </tr>
  );
});

interface NgCastCellProps {
  ngCastNames: string[];
}

function NgCastCell({ ngCastNames }: NgCastCellProps) {
  if (ngCastNames.length === 0) {
    return <span className={styles.ngCastNone}>{messages.common.emptyMarker}</span>;
  }
  if (ngCastNames.length === 1) {
    return <span className={styles.ngCastSingle}>{ngCastNames[0]}</span>;
  }
  return <span className={styles.ngCastSummary}>{messages.ApplicantDataPage.ngCastSummary({ count: ngCastNames.length })}</span>;
}

export function ApplicantDataPage({ onImportUsers, initialImportData, onDraftChange, onBusyChange, hasUnsavedImportDraft = false, renderImportForm }: ApplicantDataPageProps) {
  // 応募者一覧の表示・削除と、後続工程の失効処理に必要な共有状態を取得する。
  const { applicants, casts, applicantDisplayColumns, selectedApplicantDisplayColumnIds, selectedApplicantDisplayColumns, setSelectedApplicantDisplayColumnIds, matchingSettings, currentSessionTimestamp, isLotteryInputReadOnly, hasSavedSessionResult } = useAppContext();
  const isSessionReadOnly = isLotteryInputReadOnly || hasSavedSessionResult;

  // 一覧の絞り込み、選択対象、各ダイアログの表示状態を保持する。
  const [filterMode, setFilterMode] = useState<ApplicantFilterMode>('all');
  const [selectedUser, setSelectedUser] = useState<UserBean | null>(null);
  const [showImportForm, setShowImportForm] = useState(false);
  const [confirmCloseImportForm, setConfirmCloseImportForm] = useState(false);
  const [displayColumnDialogOpen, setDisplayColumnDialogOpen] = useState(false);
  const [displayColumnAlertMessage, setDisplayColumnAlertMessage] = useState<string | null>(null);
  const [xProfileAlertMessage, setXProfileAlertMessage] = useState<string | null>(null);
  const [pendingXProfile, setPendingXProfile] = useState<PendingXProfile | null>(null);
  const [isImportReading, setIsImportReading] = useState(false);
  const isXProfileOpeningRef = useRef(false);

  const { alertMessage, removeTarget, showClearConfirm, isPreferenceSaving, isMutatingApplicants, saveApplicantPreferences, handleRemoveClick, handleOpenClearConfirm, handleConfirmRemove, handleConfirmClearAll, handleDismissAlert, handleCancelRemove, handleCancelClearAll } = useApplicantMutations({ selectedUser, setSelectedUser, setShowImportForm });

  // TSV読込とDB更新のどちらかが続く間、親画面の遷移ロックを維持する。
  const isBusy = isImportReading || isMutatingApplicants;
  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    setSelectedUser(null);
    setFilterMode('all');
    setPendingXProfile(null);
    setDisplayColumnDialogOpen(false);
  }, [currentSessionTimestamp]);

  // 応募者一覧の警告・絞り込み・希望列構造を純粋モデルから取得する。
  const { rowDataMap, cautionCount, castIssueCount, filteredUsers, isFlatList, flatCastColumnIndexes } = useMemo(() => buildApplicantListViewModel(applicants, casts, filterMode, matchingSettings.caution.cautionUsers, matchingSettings.caution.candidateThreshold), [applicants, casts, filterMode, matchingSettings.caution.cautionUsers, matchingSettings.caution.candidateThreshold]);
  const flatCastGridStyle = getCastGridStyle(flatCastColumnIndexes.length);
  // 行コンポーネントへ渡す選択操作の参照を安定させる。
  const handleSelect = useCallback((user: UserBean) => setSelectedUser(user), []);
  const handleXProfileOpenError = useCallback(() => setXProfileAlertMessage(messages.ApplicantDataPage.openXProfileFailed), []);
  const handleRequestXProfileOpen = useCallback((target: PendingXProfile) => {
    if (!isXProfileOpeningRef.current) setPendingXProfile(target);
  }, []);
  const handleConfirmXProfileOpen = () => {
    if (pendingXProfile === null || isXProfileOpeningRef.current) return;
    const { url } = pendingXProfile;
    isXProfileOpeningRef.current = true;
    setPendingXProfile(null);
    void openExternalUrl(url).catch(handleXProfileOpenError)
      .finally(() => { isXProfileOpeningRef.current = false; });
  };
  const handleCancelXProfileOpen = () => {
    if (!isXProfileOpeningRef.current) setPendingXProfile(null);
  };
  if (applicants.length === 0) {
    return (
      <div className={shared.pageWrapper}>
        <div className={`${shared.pageHeader} ${shared.pageHeaderTight}`}>
          <h1 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleLg}`}>{messages.ApplicantDataPage.pageTitle}</h1>
          <p className={shared.pageHeaderSubtitle}>{messages.ApplicantDataPage.emptyDescription}</p>
        </div>
        <section className={shared.sectionBlock} aria-label={messages.ApplicantDataPage.importSectionAriaLabel}>
          {isSessionReadOnly ? (
            <p>{messages.ApplicantDataPage.savedResultReadOnly}</p>
          ) : (
            <fieldset className={styles.applicantImportFieldset}>{renderImportForm({ onImportUsers, initialData: initialImportData, onDraftChange, onBusyChange: setIsImportReading })}</fieldset>
          )}
        </section>
      </div>
    );
  }

  const selectedRowData = selectedUser
    ? (rowDataMap.get(selectedUser) ?? EMPTY_APPLICANT_ROW_DATA)
    : null;

  // 現在の表示状態に応じたclassとUI操作をまとめる。
  const pageClassName = `${shared.pageWrapper} ${shared.pageWrapperFlex} ${styles.applicantListPage}${
    showImportForm ? '' : ` ${styles.applicantListPageStatic}`
  }`;
  const getFilterTabClassName = (mode: ApplicantFilterMode) => (
    `${styles.applicantFilterTab}${
      filterMode === mode ? ` ${styles.applicantFilterTabActive}` : ''
    }`
  );
  const handleShowCautionFilter = () => setFilterMode('caution');
  const handleShowCastIssueFilter = () => setFilterMode('castIssue');
  const handleShowAllFilter = () => setFilterMode('all');
  const handleToggleImportForm = () => {
    if (showImportForm && hasUnsavedImportDraft) {
      setConfirmCloseImportForm(true);
      return;
    }
    setShowImportForm((open) => !open);
  };
  const handleConfirmCloseImportForm = () => {
    setConfirmCloseImportForm(false);
    setShowImportForm(false);
    onDraftChange?.(false);
  };
  const handleCancelCloseImportForm = () => setConfirmCloseImportForm(false);
  const handleCloseDetail = () => setSelectedUser(null);
  const handleOpenDisplayColumns = () => setDisplayColumnDialogOpen(true);
  const handleCloseDisplayColumns = () => setDisplayColumnDialogOpen(false);
  const handleApplyDisplayColumns = async (columnIds: readonly string[]) => {
    const saving = setSelectedApplicantDisplayColumnIds(columnIds);
    setDisplayColumnDialogOpen(false);
    const saved = await saving;
    if (!saved) setDisplayColumnAlertMessage(messages.ApplicantDisplayColumns.saveFailed);
  };
  const importFormButtonLabel = showImportForm
    ? messages.ApplicantDataPage.closeImport
    : messages.ApplicantDataPage.reimport;
  const displayColumnButtonLabel = selectedApplicantDisplayColumns.length === 0
    ? messages.ApplicantDisplayColumns.addButton
    : messages.ApplicantDisplayColumns.changeButton;
  const applicantTableBaseWidth = isFlatList ? 1006 : 1126;
  const applicantTableMinWidth = applicantTableBaseWidth + selectedApplicantDisplayColumns.length * 240;

  // 選択中の応募者だけ、詳細ダイアログ用の追加項目を展開する。
  return (
    <div className={pageClassName}>
      <div className={styles.applicantListHeader}>
        <div className={styles.applicantListHeader__stats}>
          <span className={styles.applicantListHeader__count}>{messages.ApplicantDataPage.applicantCount({ count: applicants.length })}</span>
          {cautionCount > 0 && (
            <button type="button" className={styles.applicantCautionBadge} aria-pressed={filterMode === 'caution'} onClick={handleShowCautionFilter}>{messages.ApplicantDataPage.cautionCount({ count: cautionCount })}</button>
          )}
          {castIssueCount > 0 && (
            <button type="button" className={styles.applicantCastIssueFilterBadge} aria-pressed={filterMode === 'castIssue'} onClick={handleShowCastIssueFilter}>{messages.ApplicantDataPage.castIssueCount({ count: castIssueCount })}</button>
          )}
        </div>

        {/* biome-ignore lint/a11y/useSemanticElements: fieldset既定スタイルを使わずにフィルタバーのレイアウトを保ったままWAI-ARIAのgroupとして構造化するため。 */}
        <div className={styles.applicantFilterTabs} role="group" aria-label={messages.ApplicantDataPage.filterAriaLabel}>
          <button type="button" className={getFilterTabClassName('all')} aria-pressed={filterMode === 'all'} onClick={handleShowAllFilter}>{messages.ApplicantDataPage.allFilter({ count: applicants.length })}</button>
          {cautionCount > 0 && (
            <button type="button" className={getFilterTabClassName('caution')} aria-pressed={filterMode === 'caution'} onClick={handleShowCautionFilter}>{messages.ApplicantDataPage.cautionFilter({ count: cautionCount })}</button>
          )}
          {castIssueCount > 0 && (
            <button type="button" className={getFilterTabClassName('castIssue')} aria-pressed={filterMode === 'castIssue'} onClick={handleShowCastIssueFilter}>{messages.ApplicantDataPage.castIssueFilter({ count: castIssueCount })}</button>
          )}
        </div>

        <div className={styles.applicantListHeader__actions}>
          <div className={styles.applicantListDisplayColumnControl}>
            <button type="button" className={`${shared.btnSecondary} ${styles.applicantListHeader__actionButton}`} aria-haspopup="dialog" onClick={handleOpenDisplayColumns}>{displayColumnButtonLabel}</button>
            <span className={styles.applicantListDisplayColumnSummary} aria-live="polite">{messages.ApplicantDisplayColumns.selectedCount({ count: selectedApplicantDisplayColumns.length })}</span>
          </div>
          {!isSessionReadOnly && (
            <button type="button" className={`${shared.btnSecondary} ${styles.applicantListHeader__actionButton}`} aria-expanded={showImportForm} aria-controls="applicant-reimport-form" onClick={handleToggleImportForm}>{importFormButtonLabel}</button>
          )}
          <button type="button" className={`${shared.btnDanger} ${styles.applicantListHeader__actionButton}`} onClick={handleOpenClearConfirm} disabled={isSessionReadOnly}>{messages.ApplicantDataPage.deleteAllButton}</button>
        </div>
      </div>

      {showImportForm && (
        <section id="applicant-reimport-form" className={`${shared.sectionBlock} ${styles.applicantReimportSection}`} aria-label={messages.ApplicantDataPage.reimportSectionAriaLabel}>
          <fieldset className={styles.applicantImportFieldset}>{renderImportForm({ onImportUsers, onDraftChange, onBusyChange: setIsImportReading })}</fieldset>
        </section>
      )}

      {confirmCloseImportForm && (
        <ConfirmDialog title={messages.DataManagementPage.discardImportDraftTitle} message={messages.DataManagementPage.discardImportDraftMessage} confirmLabel={messages.DataManagementPage.discardImportDraftConfirm} cancelLabel={messages.common.cancel} intent="danger" onConfirm={handleConfirmCloseImportForm} onCancel={handleCancelCloseImportForm} />
      )}

      <div className={`${shared.tableContainer} ${shared.customScrollbar} ${styles.applicantListTableContainer}`}>
        <table className={styles.applicantListTable} style={{ minWidth: applicantTableMinWidth }}>
          <colgroup>
            <col className={styles.applicantListNameColumn} />
            <col className={styles.applicantListIdColumn} />
            {isFlatList ? (
              <col className={styles.applicantListFlatCastColumn} />
            ) : (
              [0, 1, 2].map((index) => <col key={index} className={styles.applicantListCastColumn} />)
            )}
            <col className={styles.applicantListNgColumn} />
            {selectedApplicantDisplayColumns.map((column) => (<col key={column.id} className={styles.applicantListOptionalColumn} />))}
            <col className={styles.applicantListActionColumn} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className={styles.applicantListNameCell}>{messages.ApplicantDataPage.userNameHeader}</th>
              <th scope="col" className={styles.applicantListIdCell}>{messages.ApplicantDataPage.xIdLabel}</th>
              {isFlatList ? (
                /* 一覧形式の希望キャスト見出しを表示 */
                <th scope="col" className={styles.applicantListFlatCastCell}>{messages.ApplicantDataPage.preferredCasts}</th>
              ) : (
                /* 順位別の希望キャスト見出しを表示 */
                <>
                  <th scope="col" className={styles.applicantListCastCell}>{messages.ApplicantDataPage.preferredCastColumn({ rank: 1 })}</th>
                  <th scope="col" className={styles.applicantListCastCell}>{messages.ApplicantDataPage.preferredCastColumn({ rank: 2 })}</th>
                  <th scope="col" className={styles.applicantListCastCell}>{messages.ApplicantDataPage.preferredCastColumn({ rank: 3 })}</th>
                </>
              )}
              <th scope="col" className={styles.applicantListNgCell}>{messages.ApplicantDataPage.ngCasts}</th>
              {selectedApplicantDisplayColumns.map((column) => (
                <th key={column.id} scope="col" className={styles.applicantListOptionalHeader}>{column.label}</th>
              ))}
              <th scope="col" className={styles.applicantListActionCell} aria-label={messages.ApplicantDataPage.actionsAriaLabel}></th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.length === 0 && (
              <tr><td colSpan={(isFlatList ? 5 : 7) + selectedApplicantDisplayColumns.length} className={styles.applicantEmptyCell}>{messages.ApplicantDataPage.noMatchingData}</td></tr>
            )}
            {filteredUsers.map((user, index) => {
              const rd = rowDataMap.get(user) ?? EMPTY_APPLICANT_ROW_DATA;
              return (
                <ApplicantRow key={user.id ?? `${user.x_id}-${index}`} user={user} isCaution={rd.isCaution} hasIdentityIssue={rd.hasIdentityIssue} ngCastNames={rd.ngCastNames} unavailablePreferenceIndexes={rd.unavailablePreferenceIndexes} isFlatList={isFlatList} flatCastColumnIndexes={flatCastColumnIndexes} flatCastGridStyle={flatCastGridStyle} displayColumns={selectedApplicantDisplayColumns} readOnly={isSessionReadOnly} onSelect={handleSelect} onRemove={handleRemoveClick} onRequestXProfileOpen={handleRequestXProfileOpen} />
              );
            })}
          </tbody>
        </table>
      </div>

      {displayColumnDialogOpen && (
        <ApplicantDisplayColumnDialog columns={applicantDisplayColumns} selectedColumnIds={selectedApplicantDisplayColumnIds} onApply={handleApplyDisplayColumns} onClose={handleCloseDisplayColumns} />
      )}

      {selectedUser && selectedRowData && (
        <ApplicantDetailModal key={selectedUser.id ?? selectedUser.x_id} user={selectedUser} isCaution={selectedRowData.isCaution} ngCastNames={selectedRowData.ngCastNames} unavailablePreferenceIndexes={selectedRowData.unavailablePreferenceIndexes} casts={casts} extraFields={selectedUser.raw_extra} isSaving={isPreferenceSaving} readOnly={isSessionReadOnly} onSave={saveApplicantPreferences} onRequestXProfileOpen={handleRequestXProfileOpen} onClose={handleCloseDetail} />
      )}

      {pendingXProfile && (
        <ConfirmDialog title={messages.ApplicantDataPage.openXProfileDialogTitle} message={messages.ApplicantDataPage.openXProfileConfirmMessage({ id: pendingXProfile.label })} confirmLabel={messages.common.openLink} cancelLabel={messages.common.cancel} onConfirm={handleConfirmXProfileOpen} onCancel={handleCancelXProfileOpen} />
      )}

      {alertMessage && (
        <NoticeDialog title={messages.ApplicantDataPage.pageTitle} message={alertMessage} closeLabel={messages.common.close} onClose={handleDismissAlert} />
      )}
      {xProfileAlertMessage && (
        <NoticeDialog title={messages.ApplicantDataPage.xIdLabel} message={xProfileAlertMessage} closeLabel={messages.common.close} onClose={() => setXProfileAlertMessage(null)} />
      )}
      {displayColumnAlertMessage && (
        <NoticeDialog title={messages.ApplicantDisplayColumns.saveFailedTitle} message={displayColumnAlertMessage} closeLabel={messages.common.close} onClose={() => setDisplayColumnAlertMessage(null)} />
      )}
      {removeTarget !== null && (
        <ConfirmDialog title={messages.ApplicantDataPage.deleteDialogTitle} message={messages.ApplicantDataPage.deleteDialogMessage({ label: removeTarget.name || formatXAccountIdForDisplay(removeTarget.x_id) })} confirmLabel={messages.common.delete} cancelLabel={messages.common.cancel} intent="danger" onConfirm={handleConfirmRemove} onCancel={handleCancelRemove} />
      )}
      {showClearConfirm && (
        <ConfirmDialog title={messages.ApplicantDataPage.deleteAllDialogTitle} message={messages.ApplicantDataPage.deleteAllDialogMessage({ count: applicants.length })} confirmLabel={messages.ApplicantDataPage.deleteAll} cancelLabel={messages.common.cancel} intent="danger" onConfirm={handleConfirmClearAll} onCancel={handleCancelClearAll} />
      )}
    </div>
  );
}

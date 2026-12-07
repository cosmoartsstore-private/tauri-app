import { type Dispatch, type SetStateAction, useCallback, useState } from 'react';
import { deleteApplicant, flushApplicantWrites, loadApplicants, persistApplicants, updateApplicantCastPreferences } from '@/lib/db/repositories/applicantRepository';
import { captureSessionWriteActivity, getRequiredSessionContext, isCurrentSessionContext, isSessionRecoveryActive, isSessionWriteActivityUnchanged, runAsSessionRecovery, waitForEventWritesToSettle } from '@/lib/db/repositories/commandContext';
import { getLotteryResults } from '@/lib/db/repositories/lotteryRepository';
import { getSessionWorkflowSnapshot } from '@/lib/db/repositories/sessionWorkflowRepository';
import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import type { UserBean } from '@/types/entities';
import { restoreLotteryWinners } from '@/utils/lotteryResultFormat';

interface UseApplicantMutationsParams {
  selectedUser: UserBean | null;
  setSelectedUser: Dispatch<SetStateAction<UserBean | null>>;
  setShowImportForm: Dispatch<SetStateAction<boolean>>;
}

/** 応募者の更新を、依存結果の失効・失敗時再同期・処理中状態まで一体で調停する。 */
export function useApplicantMutations({ setSelectedUser, setShowImportForm }: UseApplicantMutationsParams) {
  const { setApplicants, setCurrentWinners, resetMatching, beginSessionUiMutation, getSessionUiMutationGeneration, hydrateSessionWorkflow, isCurrentSessionUiMutation, isLotteryInputReadOnly, hasSavedSessionResult } = useAppContext();
  const isSessionReadOnly = isLotteryInputReadOnly || hasSavedSessionResult;

  // 確認対象と、保存・復旧結果を通知するダイアログ状態。
  const [removeTarget, setRemoveTarget] = useState<UserBean | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [isPreferenceSaving, setIsPreferenceSaving] = useState(false);
  const [activeMutationCount, setActiveMutationCount] = useState(0);

  // 並行した更新が残っている間は、先に完了した処理からbusyを解除しない。
  const beginApplicantMutation = () => setActiveMutationCount((count) => count + 1);
  const finishApplicantMutation = () => setActiveMutationCount((count) => Math.max(0, count - 1));

  // 別操作が再読込中に始まった場合は、その書込みも含む最終状態を読み直す。
  const reconcilePersistedSessionState = async (context: ReturnType<typeof getRequiredSessionContext>): Promise<boolean> => runAsSessionRecovery(context, async () => {
    while (isCurrentSessionContext(context)) {
      const generation = getSessionUiMutationGeneration();
      await Promise.all([flushApplicantWrites(context), waitForEventWritesToSettle(context)]);
      if (!isCurrentSessionContext(context)) return false;
      if (!isCurrentSessionUiMutation(generation)) continue;
      const writeActivity = captureSessionWriteActivity(context);
      if (!isSessionWriteActivityUnchanged(context, writeActivity)) continue;
      const [reloadedApplicants, lotteryRows, workflowSnapshot] = await Promise.all([loadApplicants(), getLotteryResults(), getSessionWorkflowSnapshot()]);
      if (!isCurrentSessionContext(context)) return false;
      if (!isCurrentSessionUiMutation(generation)) continue;
      if (!isSessionWriteActivityUnchanged(context, writeActivity)) continue;
      setApplicants(reloadedApplicants);
      setCurrentWinners(restoreLotteryWinners(lotteryRows, reloadedApplicants));
      setSelectedUser((current) => {
        if (current?.id === undefined) return current;
        return reloadedApplicants.find((user) => user.id === current.id) ?? null;
      });
      hydrateSessionWorkflow(workflowSnapshot);
      resetMatching();
      return true;
    }
    return false;
  });

  // 再読込みの成否を通知へ伝える。確認できなかった保存状態を復元済みと案内しない。
  const recoverFailedApplicantMutation = async (context: ReturnType<typeof getRequiredSessionContext>): Promise<boolean> => {
    try {
      return await reconcilePersistedSessionState(context);
    } catch {
      return false;
    }
  };

  // 削除は保存成功後に反映する。並行操作の失敗で未保存の削除が一覧へ残ることを防ぐ。
  const removeApplicant = async () => {
    if (isSessionReadOnly) {
      setRemoveTarget(null);
      setAlertMessage(messages.ApplicantDataPage.savedResultReadOnly);
      return;
    }
    if (removeTarget === null) return;
    const target = removeTarget;
    if (target.id === undefined) {
      setRemoveTarget(null);
      setAlertMessage(messages.ApplicantDataPage.targetUnavailable);
      return;
    }
    const targetId = target.id;
    let context: ReturnType<typeof getRequiredSessionContext>;
    try {
      context = getRequiredSessionContext();
    } catch {
      setRemoveTarget(null);
      setAlertMessage(messages.ApplicantDataPage.sessionUnavailable);
      return;
    }
    if (isSessionRecoveryActive(context)) {
      setRemoveTarget(null);
      setAlertMessage(messages.ApplicantDataPage.recoveryInProgress);
      return;
    }
    const generation = beginSessionUiMutation();
    setRemoveTarget(null);
    beginApplicantMutation();
    resetMatching();
    try {
      await deleteApplicant(targetId, context);
      if (!isCurrentSessionContext(context)) return;
      setApplicants((current) => current.filter((user) => user.id !== targetId));
      setCurrentWinners([]);
      setSelectedUser((current) => current?.id === targetId ? null : current);
    } catch {
      const recovered = await recoverFailedApplicantMutation(context);
      if (isCurrentSessionContext(context) && isCurrentSessionUiMutation(generation)) {
        setAlertMessage(recovered ? messages.ApplicantDataPage.deleteFailed : messages.ApplicantDataPage.deleteRecoveryFailed);
      }
    } finally {
      finishApplicantMutation();
    }
  };

  // 希望は保存成功後に反映し、当選者集合と当選者固有の情報を維持する。
  const saveApplicantPreferences = async (updatedUser: UserBean): Promise<boolean> => {
    if (isSessionReadOnly) {
      setAlertMessage(messages.ApplicantDataPage.savedResultReadOnly);
      return false;
    }
    if (
      updatedUser.id === undefined
      || updatedUser.cast_ids === undefined
      || updatedUser.casts.length !== updatedUser.cast_ids.length
    ) {
      setAlertMessage(messages.ApplicantDataPage.targetUnavailable);
      return false;
    }
    let context: ReturnType<typeof getRequiredSessionContext>;
    try {
      context = getRequiredSessionContext();
    } catch {
      setAlertMessage(messages.ApplicantDataPage.sessionUnavailable);
      return false;
    }
    if (isSessionRecoveryActive(context)) {
      setAlertMessage(messages.ApplicantDataPage.recoveryInProgress);
      return false;
    }

    const applicantId = updatedUser.id;
    const generation = beginSessionUiMutation();
    beginApplicantMutation();
    setIsPreferenceSaving(true);
    resetMatching();
    try {
      await updateApplicantCastPreferences(applicantId, updatedUser.cast_ids, context);
      if (!isCurrentSessionContext(context)) return false;
      setApplicants((users) => users.map((user) => user.id === applicantId ? updatedUser : user));
      setCurrentWinners((users) => users.map((user) => user.id === applicantId ? { ...user, casts: updatedUser.casts, cast_ids: updatedUser.cast_ids } : user));
      setSelectedUser((current) => current?.id === applicantId ? updatedUser : current);
      return isCurrentSessionUiMutation(generation);
    } catch {
      const recovered = await recoverFailedApplicantMutation(context);
      if (isCurrentSessionContext(context) && isCurrentSessionUiMutation(generation)) {
        setAlertMessage(recovered ? messages.ApplicantDataPage.preferenceSaveFailed : messages.ApplicantDataPage.preferenceRecoveryFailed);
      }
      return false;
    } finally {
      setIsPreferenceSaving(false);
      finishApplicantMutation();
    }
  };

  // 全件削除の保存が成功してから、応募者・依存結果を消去して取込み画面へ戻す。
  const clearApplicants = async () => {
    if (isSessionReadOnly) {
      setShowClearConfirm(false);
      setAlertMessage(messages.ApplicantDataPage.savedResultReadOnly);
      return;
    }
    let context: ReturnType<typeof getRequiredSessionContext>;
    try {
      context = getRequiredSessionContext();
    } catch {
      setShowClearConfirm(false);
      setAlertMessage(messages.ApplicantDataPage.sessionUnavailable);
      return;
    }
    if (isSessionRecoveryActive(context)) {
      setShowClearConfirm(false);
      setAlertMessage(messages.ApplicantDataPage.recoveryInProgress);
      return;
    }
    const generation = beginSessionUiMutation();
    setShowClearConfirm(false);
    beginApplicantMutation();
    resetMatching();
    try {
      await persistApplicants([], context);
      if (!isCurrentSessionContext(context)) return;
      setApplicants([]);
      setCurrentWinners([]);
      setSelectedUser(null);
      setShowImportForm(true);
    } catch {
      const recovered = await recoverFailedApplicantMutation(context);
      if (isCurrentSessionContext(context) && isCurrentSessionUiMutation(generation)) {
        setAlertMessage(recovered ? messages.ApplicantDataPage.deleteAllFailed : messages.ApplicantDataPage.deleteAllRecoveryFailed);
      }
    } finally {
      finishApplicantMutation();
    }
  };

  // 一覧と確認ダイアログから呼ぶ、対象を型付きで束縛した操作。
  const handleRemoveClick = useCallback((user: UserBean) => {
    if (isSessionReadOnly) {
      setAlertMessage(messages.ApplicantDataPage.savedResultReadOnly);
      return;
    }
    setRemoveTarget(user);
  }, [isSessionReadOnly]);
  const handleOpenClearConfirm = () => {
    if (isSessionReadOnly) {
      setAlertMessage(messages.ApplicantDataPage.savedResultReadOnly);
      return;
    }
    setShowClearConfirm(true);
  };
  const handleConfirmRemove = () => { void removeApplicant(); };
  const handleConfirmClearAll = () => { void clearApplicants(); };
  const handleDismissAlert = () => setAlertMessage(null);
  const handleCancelRemove = () => setRemoveTarget(null);
  const handleCancelClearAll = () => setShowClearConfirm(false);

  return {
    alertMessage,
    removeTarget,
    showClearConfirm,
    isPreferenceSaving,
    isMutatingApplicants: activeMutationCount > 0,
    saveApplicantPreferences,
    handleRemoveClick,
    handleOpenClearConfirm,
    handleConfirmRemove,
    handleConfirmClearAll,
    handleDismissAlert,
    handleCancelRemove,
    handleCancelClearAll,
  };
}

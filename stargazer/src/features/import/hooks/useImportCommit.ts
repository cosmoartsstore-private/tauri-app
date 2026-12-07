import { useRef, useState } from 'react';
import { loadApplicants, persistApplicants } from '@/lib/db/repositories/applicantRepository';
import { captureSessionWriteActivity, getRequiredSessionContext, isCurrentSessionContext, isSessionRecoveryActive, isSessionWriteActivityUnchanged } from '@/lib/db/repositories/commandContext';
import { getSessionWorkflowSnapshot } from '@/lib/db/repositories/sessionWorkflowRepository';
import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import type { UserBean } from '@/types/entities';
import type { PageType } from '@/types/navigation';
import { DEFAULT_SESSION_WORKFLOW_STATE } from '@/types/sessionWorkflow';
import { attachCastIdsToUsers } from '@/utils/castReferences';
import { findXIdIdentityIssues } from '@/utils/xId';

export interface PendingImport {
  users: UserBean[];
  nextPage?: PageType;
}

export interface UseImportCommitOptions {
  onAlert: (message: string) => void;
  requestSessionReload: () => void;
}

export interface ImportCommitState {
  isMutationLoading: boolean;
  pendingImport: PendingImport | null;
  importUsers: (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => void;
  importNewUsers: (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => void;
  confirmImportOverwrite: () => void;
  cancelImportOverwrite: () => void;
}

/** 取込の上書き確認、セッション保存、世代検証後の画面再同期を管理する。 */
export function useImportCommit({ onAlert, requestSessionReload }: UseImportCommitOptions): ImportCommitState {
  const { setActivePage, casts, applicants, setApplicants, currentWinners, setCurrentWinners, hydrateSessionWorkflow, ensureWritableSession, startNewImportSession, isLotteryInputReadOnly, hasSavedSessionResult, resetMatching, beginSessionUiMutation, isCurrentSessionUiMutation } = useAppContext();
  const [isMutationLoading, setIsMutationLoading] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const importRunningRef = useRef(false);

  // 保存後も同じ接続・UI操作・書込み世代である場合だけ、再読込結果を画面へ反映する。
  const applyImport = async (users: UserBean[], nextPage: PageType = 'import', createNewSession = false) => {
    // React stateの反映前に連続実行されても、取込処理は一つだけ開始する。
    if (importRunningRef.current) return;
    importRunningRef.current = true;
    let failureMessage: string | undefined;
    try {
      setIsMutationLoading(true);
      failureMessage = messages.AppContainer.importFailed;
      const identityIssues = findXIdIdentityIssues(users.map((user, index) => ({ rowNumber: index + 1, xId: user.x_id })));
      const destinationPage = identityIssues.length > 0 ? 'import' : nextPage;
      const usersWithCastIds = attachCastIdsToUsers(users, casts);
      if (createNewSession) {
        await startNewImportSession(usersWithCastIds);
        setCurrentWinners([]);
        resetMatching();
        setActivePage(destinationPage);
        return;
      }
      await ensureWritableSession();
      const context = getRequiredSessionContext();
      if (isSessionRecoveryActive(context)) {
        onAlert(messages.AppContainer.saveStatePending);
        return;
      }
      const mutationGeneration = beginSessionUiMutation();
      await persistApplicants(usersWithCastIds, context);
      if (!isCurrentSessionContext(context)) return;
      if (!isCurrentSessionUiMutation(mutationGeneration)) {
        requestSessionReload();
        return;
      }
      const writeActivity = captureSessionWriteActivity(context);
      if (!isSessionWriteActivityUnchanged(context, writeActivity)) {
        requestSessionReload();
        return;
      }

      let loadedApplicants: Awaited<ReturnType<typeof loadApplicants>>;
      let workflowSnapshot: Awaited<ReturnType<typeof getSessionWorkflowSnapshot>>;
      try {
        [loadedApplicants, workflowSnapshot] = await Promise.all([loadApplicants(), getSessionWorkflowSnapshot()]);
      } catch (error) {
        if (
          isCurrentSessionContext(context)
          && isCurrentSessionUiMutation(mutationGeneration)
        ) {
          setApplicants([]);
          setCurrentWinners([]);
          resetMatching();
          hydrateSessionWorkflow({ state: { ...DEFAULT_SESSION_WORKFLOW_STATE }, isLotteryResultCurrent: false });
          requestSessionReload();
        }
        failureMessage = messages.AppContainer.savedButRefreshFailed;
        throw error;
      }
      if (!isCurrentSessionContext(context)) return;
      if (
        !isCurrentSessionUiMutation(mutationGeneration)
        || !isSessionWriteActivityUnchanged(context, writeActivity)
      ) {
        requestSessionReload();
        return;
      }
      setApplicants(loadedApplicants);
      setCurrentWinners([]);
      hydrateSessionWorkflow({ ...workflowSnapshot, isLotteryResultCurrent: false });
      resetMatching();
      setActivePage(destinationPage);
    } catch {
      onAlert(failureMessage ?? messages.AppContainer.importFailed);
    } finally {
      importRunningRef.current = false;
      setIsMutationLoading(false);
    }
  };

  const importUsers = (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => {
    if (isLotteryInputReadOnly || hasSavedSessionResult) {
      onAlert(messages.AppContainer.sessionReadOnly);
      return;
    }
    if (settingsWarning) onAlert(settingsWarning);
    if (applicants.length > 0 || currentWinners.length > 0) {
      setPendingImport({ users, nextPage });
      return;
    }
    void applyImport(users, nextPage);
  };

  const importNewUsers = (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => {
    if (settingsWarning) onAlert(settingsWarning);
    void applyImport(users, nextPage ?? 'import', true);
  };

  const confirmImportOverwrite = () => {
    if (!pendingImport) return;
    const next = pendingImport;
    setPendingImport(null);
    void applyImport(next.users, next.nextPage);
  };

  const cancelImportOverwrite = () => setPendingImport(null);

  return { isMutationLoading, pendingImport, importUsers, importNewUsers, confirmImportOverwrite, cancelImportOverwrite };
}

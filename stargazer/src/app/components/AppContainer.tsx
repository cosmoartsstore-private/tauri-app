// アプリ全体のサイドバー、テーマ、データ読込状態、各機能画面の切替を構成する。

import { getCurrentWindow } from '@tauri-apps/api/window';
import { CalendarDays, HelpCircle, Menu, Settings, Users, X } from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAppDataHydration } from '@/app/hooks/useAppDataHydration';
import type { PageType } from '@/app/routes/appNavigation';
import { APPLICATION_PAGES, getDataManagementSidebarTarget, getVisiblePage, isPageActive, isSidebarPageDisabled } from '@/app/routes/appNavigation';
import { DataManagementPage } from '@/app/routes/DataManagementPage';
import { InternalManagementPage } from '@/app/routes/InternalManagementPage';
import { ConfirmDialog, NoticeDialog } from '@/components/ConfirmModal';
import { LoadingOverlay } from '@/components/LoadingOverlay';
import { buildThemeCssVariables } from '@/config/themeCustomization';
import type { ThemeId } from '@/config/themes';
import { EventManagementPage } from '@/features/event-management/components/EventManagementPage';
import { GuidePage } from '@/features/guide/components/GuidePage';
import { useImportCommit } from '@/features/import/hooks/useImportCommit';
import { flushDeviceSettingsWrites } from '@/lib/deviceSettingsStorage';
import { flushPendingPageCommits, registerPendingPageCommit } from '@/lib/pageCommitRegistry';
import { getInitialThemeCustomization, getInitialThemeId, persistTheme, persistThemeCustomization } from '@/lib/themeSettingsStorage';
import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import styles from './AppContainer.module.css';
import { ClickEffect } from './ClickEffect';
import { HeaderLogo } from './HeaderLogo';
import { ThemeSelector } from './ThemeSelector';

interface SidebarItem {
  text: string;
  page: PageType;
  icon: React.ReactNode;
}

interface PendingEventBoundaryRequest {
  action: () => Promise<boolean>;
  resolve: (result: boolean) => void;
}

type EventBoundaryKind = 'switch' | 'rename';

interface SidebarButtonProps {
  item: SidebarItem;
  isActive: boolean;
  disabled: boolean;
  onSelect: (page: PageType) => void;
}

type GlobalDialogKind = 'dataLoadError' | 'alert' | 'import' | 'exit' | 'sessionBoundary' | 'eventBoundary' | 'theme';

const GLOBAL_DIALOG_KINDS: GlobalDialogKind[] = [
  'dataLoadError',
  'alert',
  'import',
  'sessionBoundary',
  'eventBoundary',
  'theme',
  'exit',
];

const MOBILE_SIDEBAR_QUERY = '(max-width: 768px)';

const SidebarButton = ({ item, isActive, disabled, onSelect }: SidebarButtonProps) => {
  const handleClick = () => {
    if (!disabled) onSelect(item.page);
  };
  // 編集欄からのクリックはblurによるbusy反映を待たず、遷移側の明示commitへ渡す。
  const handleMouseDown = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!disabled) event.preventDefault();
  };
  const className = [
    styles.sidebarButton,
    isActive ? styles.active : '',
    disabled ? styles.sidebarButtonDisabled : '',
  ].filter(Boolean).join(' ');
  const ariaLabel = disabled
    ? messages.AppContainer.disabledPage({ pageName: item.text })
    : item.text;

  return (
    <button type="button" className={className} onMouseDown={handleMouseDown} onClick={handleClick} disabled={disabled} aria-disabled={disabled} aria-current={isActive ? 'page' : undefined} aria-label={ariaLabel}>
      {item.icon}
      <span className={styles.sidebarButtonLabel}>{item.text}</span>
    </button>
  );
};

export function AppContainer() {
  // 全体レイアウトが調停する画面遷移とイベント選択を取得する。
  const { activePage, setActivePage, currentEventName, currentSessionTimestamp, initializationError, discardCurrentSession, closeCurrentEventForExit, discardInProgressWorkAndClose } = useAppContext();
  // 全体レイアウトと確認ダイアログの状態。
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [alert, setAlert] = useState<{ message: string; title: string } | null>(null);
  const alertMessage = alert?.message ?? null;
  const setAlertMessage = useCallback((message: string | null) => {
    setAlert(message === null ? null : { message, title: messages.AppContainer.dataManagement });
  }, []);
  const [dataManagementPage, setDataManagementPage] = useState<PageType>('dataManagement');
  const [hasUnsavedDataManagementWork, setHasUnsavedDataManagementWork] = useState(false);
  const [isDataManagementBusy, setIsDataManagementBusy] = useState(false);
  const [isInternalManagementBusy, setIsInternalManagementBusy] = useState(false);
  const [isEventManagementBusy, setIsEventManagementBusy] = useState(false);
  const [isCloseChecking, setIsCloseChecking] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [isExitClosing, setIsExitClosing] = useState(false);
  const [sessionBoundaryRequested, setSessionBoundaryRequested] = useState(false);
  const [isSessionDiscarding, setIsSessionDiscarding] = useState(false);
  const [pendingEventBoundaryRequest, setPendingEventBoundaryRequest] = useState<PendingEventBoundaryRequest | null>(null);
  const [themeDialogRequested, setThemeDialogRequested] = useState(false);
  const [globalDialogOrder, setGlobalDialogOrder] = useState<GlobalDialogKind[]>([]);
  const [isMobileSidebar, setIsMobileSidebar] = useState(() => window.matchMedia(MOBILE_SIDEBAR_QUERY).matches);
  const unsavedWorkRef = useRef(false);
  const closeCheckRunningRef = useRef(false);
  const dataOperationBusyRef = useRef(false);
  const exitClosingRef = useRef(false);
  const sessionDiscardingRef = useRef(false);
  const previousEventNameRef = useRef<string | null>(null);
  const previousSessionTimestampRef = useRef<string | null>(null);
  const currentSessionTimestampRef = useRef(currentSessionTimestamp);
  const closeCurrentEventForExitRef = useRef(closeCurrentEventForExit);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainContentScrollRef = useRef<HTMLDivElement>(null);
  const wasMobileMenuOpenRef = useRef(false);
  // テーマは実際にbodyへ適用するAppContainerが所有する。
  const [themeId, setThemeIdState] = useState(getInitialThemeId);
  const [themeCustomization, setThemeCustomizationState] = useState(getInitialThemeCustomization);
  const themeIdRef = useRef(themeId);
  const themeCustomizationRef = useRef(themeCustomization);
  const themeSaveGenerationRef = useRef(0);
  const customizationSaveGenerationRef = useRef(0);
  const themeNeedsSaveRef = useRef(false);
  const customizationNeedsSaveRef = useRef(false);
  const themeCssVariables = useMemo(() => buildThemeCssVariables(themeId, themeCustomization), [themeId, themeCustomization]);

  const showThemeSaveFailure = () => {
    setAlert({ message: messages.AppContainer.themeSaveFailed, title: messages.ThemeSelector.dialogTitle });
    // 現在の入力に対する保存失敗は、テーマ画面を閉じる前に通知する。
    setGlobalDialogOrder(current => ['alert', ...current.filter(kind => kind !== 'alert')]);
  };

  const setThemeId = (id: ThemeId) => {
    themeIdRef.current = id;
    setThemeIdState(id);
    themeNeedsSaveRef.current = true;
    const generation = ++themeSaveGenerationRef.current;
    void persistTheme(id).then(saved => {
      if (generation !== themeSaveGenerationRef.current) return;
      themeNeedsSaveRef.current = !saved;
      if (!saved) showThemeSaveFailure();
    });
  };

  const setThemeCustomization: typeof setThemeCustomizationState = (stateOrUpdater) => {
    const next = typeof stateOrUpdater === 'function' ? stateOrUpdater(themeCustomizationRef.current) : stateOrUpdater;
    themeCustomizationRef.current = next;
    setThemeCustomizationState(next);
    customizationNeedsSaveRef.current = true;
    const generation = ++customizationSaveGenerationRef.current;
    void persistThemeCustomization(next).then(saved => {
      if (generation !== customizationSaveGenerationRef.current) return;
      customizationNeedsSaveRef.current = !saved;
      if (!saved) showThemeSaveFailure();
    });
  };

  // 入力ごとの保存と、遷移・終了時の再試行が同じ確定値を使用する。
  useEffect(() => registerPendingPageCommit(async () => {
    await flushDeviceSettingsWrites();
    if (themeNeedsSaveRef.current) {
      const generation = themeSaveGenerationRef.current;
      const saved = await persistTheme(themeIdRef.current);
      if (generation === themeSaveGenerationRef.current) themeNeedsSaveRef.current = !saved;
    }
    if (customizationNeedsSaveRef.current) {
      const generation = customizationSaveGenerationRef.current;
      const saved = await persistThemeCustomization(themeCustomizationRef.current);
      if (generation === customizationSaveGenerationRef.current) customizationNeedsSaveRef.current = !saved;
    }
    await flushDeviceSettingsWrites();
    const saved = !themeNeedsSaveRef.current && !customizationNeedsSaveRef.current;
    if (!saved) showThemeSaveFailure();
    return saved;
  }), []);

  useEffect(() => {
    if (initializationError !== null) setAlertMessage(initializationError);
  }, [initializationError]);

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_SIDEBAR_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobileSidebar(event.matches);
      if (!event.matches) setIsMenuOpen(false);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  // モバイルサイドバーを開いたときは内部へフォーカスを移し、閉じた後は開閉ボタンへ戻す。
  useEffect(() => {
    if (!isMobileSidebar) {
      wasMobileMenuOpenRef.current = false;
      return;
    }
    if (isMenuOpen) {
      wasMobileMenuOpenRef.current = true;
      sidebarRef.current?.querySelector<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')?.focus();
      return;
    }
    if (
      wasMobileMenuOpenRef.current
      || sidebarRef.current?.contains(document.activeElement)
    ) {
      menuToggleRef.current?.focus();
    }
    wasMobileMenuOpenRef.current = false;
  }, [isMenuOpen, isMobileSidebar]);

  useEffect(() => {
    if (!isMobileSidebar || !isMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setIsMenuOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isMenuOpen, isMobileSidebar]);

  useEffect(() => {
    document.body.dataset.theme = themeId;
    for (const [key, value] of Object.entries(themeCssVariables)) {
      document.body.style.setProperty(key, value);
    }
    return () => {
      delete document.body.dataset.theme;
      for (const key of Object.keys(themeCssVariables)) {
        document.body.style.removeProperty(key);
      }
    };
  }, [themeId, themeCssVariables]);

  const { isSharedDataLoading, isSessionDataLoading, dataLoadError, retryDataLoad, requestSessionReload } = useAppDataHydration();
  const { isMutationLoading, pendingImport, importUsers: handleImportUsers, importNewUsers: handleImportNewUsers, confirmImportOverwrite: handleConfirmImportOverwrite, cancelImportOverwrite: handleCancelImportOverwrite } = useImportCommit({ onAlert: setAlertMessage, requestSessionReload });
  const isDataLoading = isSharedDataLoading
    || isSessionDataLoading
    || isMutationLoading
    || isDataManagementBusy
    || isInternalManagementBusy
    || isEventManagementBusy
    || isCloseChecking;
  dataOperationBusyRef.current = isSharedDataLoading
    || isSessionDataLoading
    || isMutationLoading
    || isDataManagementBusy
    || isInternalManagementBusy
    || isEventManagementBusy;
  const isDataBlocked = isDataLoading || dataLoadError !== null;

  useEffect(() => {
    const requestedDialogs: GlobalDialogKind[] = [];
    if (dataLoadError !== null) requestedDialogs.push('dataLoadError');
    if (alertMessage !== null) requestedDialogs.push('alert');
    if (pendingImport !== null) requestedDialogs.push('import');
    if (sessionBoundaryRequested) requestedDialogs.push('sessionBoundary');
    if (pendingEventBoundaryRequest !== null) requestedDialogs.push('eventBoundary');
    if (themeDialogRequested) requestedDialogs.push('theme');
    if (exitConfirmOpen) requestedDialogs.push('exit');

    setGlobalDialogOrder((current) => {
      const retained = current.filter((kind) => requestedDialogs.includes(kind));
      const next = [...retained, ...GLOBAL_DIALOG_KINDS.filter((kind) => (requestedDialogs.includes(kind) && !retained.includes(kind)))];
      return next.length === current.length
        && next.every((kind, index) => kind === current[index])
        ? current
        : next;
    });
  }, [
    alertMessage,
    dataLoadError,
    exitConfirmOpen,
    pendingEventBoundaryRequest,
    pendingImport,
    sessionBoundaryRequested,
    themeDialogRequested,
  ]);

  const isGlobalDialogRequested = (kind: GlobalDialogKind): boolean => {
    switch (kind) {
      case 'dataLoadError': return dataLoadError !== null;
      case 'alert': return alertMessage !== null;
      case 'import': return pendingImport !== null;
      case 'exit': return exitConfirmOpen;
      case 'sessionBoundary': return sessionBoundaryRequested;
      case 'eventBoundary': return pendingEventBoundaryRequest !== null;
      case 'theme': return themeDialogRequested;
    }
  };
  // 通常は発生順で表示する。終了要求だけは、保留操作を実行せずに応答できるよう先に出す。
  const activeGlobalDialog = exitConfirmOpen
    ? 'exit'
    : globalDialogOrder.find(isGlobalDialogRequested) ?? null;

  useEffect(() => {
    unsavedWorkRef.current = hasUnsavedDataManagementWork;
    currentSessionTimestampRef.current = currentSessionTimestamp;
    closeCurrentEventForExitRef.current = closeCurrentEventForExit;
  }, [closeCurrentEventForExit, currentSessionTimestamp, hasUnsavedDataManagementWork]);

  useEffect(() => {
    if (APPLICATION_PAGES.includes(activePage)) {
      setDataManagementPage(activePage);
    }
  }, [activePage]);

  useEffect(() => {
    const eventChanged = previousEventNameRef.current !== currentEventName;
    const sessionClosed = previousSessionTimestampRef.current !== null
      && currentSessionTimestamp === null;
    previousEventNameRef.current = currentEventName;
    previousSessionTimestampRef.current = currentSessionTimestamp;
    if (!eventChanged && !sessionClosed) return;
    // 同じ作業セッションを伴うイベント改名では、表示中のワークフローを維持する。
    if (eventChanged && currentSessionTimestamp !== null && !sessionClosed) return;
    setDataManagementPage('dataManagement');
    setHasUnsavedDataManagementWork(false);
    if (currentEventName !== null && APPLICATION_PAGES.includes(activePage)) {
      setActivePage('dataManagement');
    }
  }, [activePage, currentEventName, currentSessionTimestamp, setActivePage]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow().onCloseRequested(async (event) => {
      event.preventDefault();
      if (closeCheckRunningRef.current) return;
      if (dataOperationBusyRef.current) return;
      closeCheckRunningRef.current = true;
      setIsCloseChecking(true);
      try {
        if (!await flushPendingPageCommits()) return;
        if (!unsavedWorkRef.current && currentSessionTimestampRef.current === null) {
          try {
            await closeCurrentEventForExitRef.current();
            await getCurrentWindow().destroy();
          } catch {
            setAlertMessage(messages.AppContainer.exitSaveFailed);
          }
          return;
        }
        setExitConfirmOpen(true);
      } finally {
        closeCheckRunningRef.current = false;
        setIsCloseChecking(false);
      }
    }).then((dispose) => {
      if (disposed) dispose();
      else unlisten = dispose;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // レイアウト部品から呼ばれる操作を、型付き引数で画面状態へ接続する。
  const handleToggleMenu = () => setIsMenuOpen((current) => !current);
  const handleCloseMenu = () => setIsMenuOpen(false);
  const handleCloseAlert = () => setAlertMessage(null);
  const handleSidebarPageSelect = (page: PageType) => {
    void (async () => {
      if (!await flushPendingPageCommits()) return;
      if (page === 'dataManagement') {
        const targetPage = getDataManagementSidebarTarget(dataManagementPage);
        setDataManagementPage(targetPage);
        setActivePage(targetPage);
      } else {
        setActivePage(page);
      }
      handleCloseMenu();
    })();
  };
  const handleDataManagementNavigate = (page: PageType) => {
    void (async () => {
      if (!await flushPendingPageCommits()) return;
      if (
        page === 'dataManagement'
        && (currentSessionTimestamp !== null || unsavedWorkRef.current)
      ) {
        setSessionBoundaryRequested(true);
        return;
      }
      setDataManagementPage(page);
      setActivePage(page);
    })();
  };
  const handleConfirmSessionBoundary = async () => {
    if (sessionDiscardingRef.current) return;
    sessionDiscardingRef.current = true;
    setIsSessionDiscarding(true);
    try {
      if (!await flushPendingPageCommits()) return;
      if (currentSessionTimestamp !== null) await discardCurrentSession();
      setHasUnsavedDataManagementWork(false);
      setDataManagementPage('dataManagement');
      setActivePage('dataManagement');
      setSessionBoundaryRequested(false);
    } catch {
      setAlertMessage(messages.AppContainer.sessionCleanupFailed);
      setSessionBoundaryRequested(false);
    } finally {
      sessionDiscardingRef.current = false;
      setIsSessionDiscarding(false);
    }
  };
  const handleCancelSessionBoundary = () => {
    if (!sessionDiscardingRef.current) setSessionBoundaryRequested(false);
  };
  const handleConfirmExit = async () => {
    if (exitClosingRef.current) return;
    exitClosingRef.current = true;
    setIsExitClosing(true);
    try {
      if (!await flushPendingPageCommits()) {
        setExitConfirmOpen(false);
        exitClosingRef.current = false;
        setIsExitClosing(false);
        return;
      }
      await discardInProgressWorkAndClose();
      await getCurrentWindow().destroy();
    } catch {
      setAlertMessage(messages.AppContainer.exitCleanupFailed);
      setExitConfirmOpen(false);
      exitClosingRef.current = false;
      setIsExitClosing(false);
    }
  };
  const handleCancelExit = () => {
    if (!exitClosingRef.current) setExitConfirmOpen(false);
  };
  const handleRequestEventBoundaryChange = (kind: EventBoundaryKind, action: () => Promise<boolean>): Promise<boolean> => {
    const requiresConfirmation = unsavedWorkRef.current
      || (kind === 'switch' && currentSessionTimestamp !== null);
    if (!requiresConfirmation) {
      return action();
    }
    if (pendingEventBoundaryRequest !== null) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      setPendingEventBoundaryRequest({ action, resolve });
    });
  };
  const handleConfirmEventBoundaryChange = () => {
    if (
      pendingEventBoundaryRequest === null
      || exitConfirmOpen
    ) return;
    const request = pendingEventBoundaryRequest;
    setPendingEventBoundaryRequest(null);
    void request.action().then(request.resolve, () => request.resolve(false));
  };
  const handleCancelEventBoundaryChange = () => {
    pendingEventBoundaryRequest?.resolve(false);
    setPendingEventBoundaryRequest(null);
  };

  // サイドバーの表示項目と、イベント状態を反映した実表示ページ。
  const sidebarButtons: SidebarItem[] = [{ text: messages.AppContainer.dataManagement, page: 'dataManagement', icon: <Users size={18} /> }, { text: messages.AppContainer.internalManagement, page: 'internalManagement', icon: <Settings size={18} /> }, { text: messages.AppContainer.eventManagement, page: 'eventManagement', icon: <CalendarDays size={18} /> }, { text: messages.AppContainer.guide, page: 'guide', icon: <HelpCircle size={18} /> }];
  const visiblePage = getVisiblePage(activePage, currentEventName);
  useLayoutEffect(() => {
    const scrollContainer = mainContentScrollRef.current;
    if (scrollContainer === null) return;
    scrollContainer.scrollTop = 0;
    scrollContainer.scrollLeft = 0;
  }, [visiblePage]);
  const isDataManagementVisible = APPLICATION_PAGES.includes(visiblePage);
  const renderNonDataManagementPage = () => {
    switch (visiblePage) {
      // 内部管理配下のページは、InternalManagementPage 内のタブとして切り替える。
      case 'internalManagement':
      case 'cast':
      case 'ngManagement':
      case 'tweet':
      case 'attendance':
        return <InternalManagementPage onBusyChange={setIsInternalManagementBusy} />;
      case 'eventManagement':
        return (
          <EventManagementPage onRequestEventBoundaryChange={handleRequestEventBoundaryChange} onBusyChange={setIsEventManagementBusy} />
        );
      case 'guide':
        return <GuidePage />;
      default:
        return null;
    }
  };

  return (
    <>
      <ClickEffect />
      <div className={styles.appContainer} data-theme={themeId} style={themeCssVariables as React.CSSProperties}>
        <div className={styles.mobileHeader} data-context="mobile-header">
          <HeaderLogo />
          <button ref={menuToggleRef} type="button" className={styles.menuToggle} aria-label={isMenuOpen ? messages.AppContainer.closeMenu : messages.AppContainer.openMenu} aria-expanded={isMenuOpen} aria-controls="app-sidebar" onClick={handleToggleMenu}>{isMenuOpen ? <X size={24} /> : <Menu size={24} />}</button>
        </div>
        <aside ref={sidebarRef} id="app-sidebar" className={`${styles.sidebar} ${isMenuOpen ? styles.open : ''}`} inert={(isMobileSidebar && !isMenuOpen) || isDataBlocked ? true : undefined}>
          <div className={styles.sidebarInner}>
            <div className={styles.sidebarTitle}><HeaderLogo /></div>
            <nav className={styles.sidebarNavigation} aria-label={messages.AppContainer.navigationLabel}>
              {sidebarButtons.map((item) => {
                const disabled = isDataBlocked
                  || isSidebarPageDisabled(item.page, currentEventName);
                return <SidebarButton key={item.page} item={item} isActive={!disabled && isPageActive(visiblePage, item.page)} disabled={disabled} onSelect={handleSidebarPageSelect} />;
              })}
            </nav>
            <div className={`${styles.sidebarBlock} ${styles.sidebarBlockPush}`} />
            <div className={`${styles.sidebarBlock} ${styles.sidebarThemeSlider}`}><ThemeSelector themeId={themeId} setThemeId={setThemeId} customization={themeCustomization} setCustomization={setThemeCustomization} dialogOpen={themeDialogRequested && activeGlobalDialog === 'theme'} onDialogOpenChange={setThemeDialogRequested} /></div>
          </div>
        </aside>
        {isMobileSidebar && isMenuOpen && <button type="button" className={styles.overlay} aria-label={messages.AppContainer.closeMenu} onClick={handleCloseMenu} />}
        {activeGlobalDialog === 'dataLoadError' && dataLoadError !== null && (
          <NoticeDialog title={messages.AppContainer.dataManagement} message={dataLoadError === 'session'
              ? messages.AppContainer.sessionLoadFailed
              : messages.AppContainer.sharedDataLoadFailed} closeLabel={messages.AppContainer.retryDataLoad} onClose={retryDataLoad} />
        )}
        {activeGlobalDialog === 'alert' && alert !== null && (
          <NoticeDialog title={alert.title} message={alert.message} closeLabel={messages.common.close} onClose={handleCloseAlert} />
        )}
        {activeGlobalDialog === 'import' && pendingImport !== null && (
          <ConfirmDialog title={messages.AppContainer.importOverwriteTitle} message={messages.AppContainer.importOverwriteMessage} confirmLabel={messages.AppContainer.importOverwriteConfirm} cancelLabel={messages.common.cancel} onConfirm={handleConfirmImportOverwrite} onCancel={handleCancelImportOverwrite} />
        )}
        {activeGlobalDialog === 'exit' && exitConfirmOpen && (
          <ConfirmDialog title={messages.AppContainer.exitWarningTitle} message={messages.AppContainer.exitWarningMessage} confirmLabel={isExitClosing ? messages.AppContainer.exitClosing : messages.AppContainer.exitWarningConfirm} cancelLabel={messages.AppContainer.exitWarningCancel} confirmDisabled={isExitClosing} intent="danger" onConfirm={() => { void handleConfirmExit(); }} onCancel={handleCancelExit} />
        )}
        {activeGlobalDialog === 'sessionBoundary' && sessionBoundaryRequested && (
          <ConfirmDialog title={messages.AppContainer.sessionCleanupTitle} message={messages.AppContainer.sessionCleanupMessage} confirmLabel={isSessionDiscarding
              ? messages.AppContainer.sessionCleanupRunning
              : messages.AppContainer.sessionCleanupConfirm} cancelLabel={messages.common.cancel} confirmDisabled={isSessionDiscarding} intent="danger" onConfirm={() => { void handleConfirmSessionBoundary(); }} onCancel={handleCancelSessionBoundary} />
        )}
        {activeGlobalDialog === 'eventBoundary' && pendingEventBoundaryRequest !== null && (
          <ConfirmDialog title={messages.AppContainer.eventChangeUnsavedTitle} message={messages.AppContainer.eventChangeUnsavedMessage} confirmLabel={messages.AppContainer.eventChangeUnsavedConfirm} cancelLabel={messages.common.cancel} confirmDisabled={exitConfirmOpen} intent="danger" onConfirm={handleConfirmEventBoundaryChange} onCancel={handleCancelEventBoundaryChange} />
        )}
        <main className={styles.mainContent} inert={isMobileSidebar && isMenuOpen ? true : undefined}>
          {isDataLoading && <LoadingOverlay message={messages.AppContainer.dataLoading} />}
          <div ref={mainContentScrollRef} className={styles.mainContentScroll} inert={isDataBlocked ? true : undefined}>
            {currentEventName !== null && (
              <div hidden={!isDataManagementVisible}><DataManagementPage key={currentEventName} page={dataManagementPage} onNavigate={handleDataManagementNavigate} onImportUsers={handleImportUsers} onImportNewUsers={handleImportNewUsers} onUnsavedChange={setHasUnsavedDataManagementWork} onBusyChange={setIsDataManagementBusy} /></div>
            )}
            {!isDataManagementVisible && renderNonDataManagementPage()}
          </div>
        </main>
        <div id="modal-root" />
      </div>
    </>
  );
}

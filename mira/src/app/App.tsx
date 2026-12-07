import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Navbar } from '@/app/components/Navbar';
import { ReviewToast } from '@/app/components/ReviewToast';
import { SnapshotModal } from '@/app/components/SnapshotModal';
import { StartupReminder } from '@/app/components/StartupReminder';
import { useReminderPolling } from '@/app/hooks/useReminderPolling';
import { cancelTransition, playTransition } from '@/app/lib/transitionAnimation';
import { CalendarPage } from '@/features/calendar/components/CalendarPage';
import { HomePage } from '@/features/home/components/HomePage';
import { SettingsPage } from '@/features/settings/components/SettingsPage';
import {
  getSettings,
  getStartupInfo,
  markReviewSeen,
  registerToStellarecord,
} from '@/lib/commands';
import { getPendingMarkReviewSeen, setPendingMarkReviewSeen } from '@/lib/reviewSeenStorage';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import {
  activeTab,
  focusedDate,
  notifications,
  settings,
  stellaConnected,
} from '@/stores/store';
import { useStore } from '@/stores/useStore';
import type { ScheduleNotification, SnapshotSummary, TabId } from '@/types/mira';
import { formatDate } from '@/utils/datetime';
import { errMessage } from '@/utils/error';

const MAX_STARTUP_ATTEMPTS = 3;
const PENDING_MARK_REVIEW_SEEN_MAX = 100;

const TAB_TITLE_LABELS: Record<TabId, string> = {
  home: '今日',
  calendar: 'カレンダー',
  settings: '設定',
  debug: 'デバッグ',
};

// DEV 時のみ DebugPage を動的ロードし、本番ビルドから完全に tree-shake する。
const LazyDebugPage = import.meta.env.DEV ? lazy(() => import('@/features/debug/components/DebugPage')) : null;

function buildWindowTitle(tab: TabId, focused: string | null): string {
  if (tab === 'home' && focused) {
    const d = new Date(`${focused}T00:00:00`);
    if (!Number.isNaN(d.getTime())) {
      return `Mira - ${formatDate(d)}`;
    }
  }
  return `Mira - ${TAB_TITLE_LABELS[tab]}`;
}

function enqueuePendingMarkReviewSeen(key: string): void {
  try {
    const list = getPendingMarkReviewSeen();
    if (!list.includes(key)) {
      list.push(key);
      while (list.length > PENDING_MARK_REVIEW_SEEN_MAX) {
        list.shift();
      }
      setPendingMarkReviewSeen(list);
    }
  } catch (err) {
    console.error('[markReviewSeen] enqueue failed:', err);
  }
}

function markReviewSeenWithRetry(key: string): void {
  markReviewSeen(key).catch((e: unknown) => {
    enqueuePendingMarkReviewSeen(key);
    showToast({
      kind: 'error',
      title: MESSAGES.review.seenFailedTitle,
      body: MESSAGES.review.seenFailedBody(errMessage(e)),
    });
  });
}

let flushMarkReviewSeenInFlight: Promise<void> | null = null;

function flushPendingMarkReviewSeen(): Promise<void> {
  if (flushMarkReviewSeenInFlight) return flushMarkReviewSeenInFlight;
  const run = runFlushPendingMarkReviewSeen().finally(() => {
    if (flushMarkReviewSeenInFlight === run) flushMarkReviewSeenInFlight = null;
  });
  flushMarkReviewSeenInFlight = run;
  return run;
}

async function runFlushPendingMarkReviewSeen(): Promise<void> {
  const list = getPendingMarkReviewSeen();
  if (list.length === 0) return;

  const remaining: string[] = [];
  for (const key of list) {
    try {
      await markReviewSeen(key);
    } catch (err) {
      console.error('[markReviewSeen] retry failed:', key, err);
      remaining.push(key);
    }
  }
  while (remaining.length > PENDING_MARK_REVIEW_SEEN_MAX) {
    remaining.shift();
  }
  setPendingMarkReviewSeen(remaining);
}

interface ActiveSnapshotModal {
  key: string;
  summary: SnapshotSummary;
}

export function App() {
  const currentTab = useStore(activeTab);
  const currentFocused = useStore(focusedDate);
  const userSettings = useStore(settings);

  const [startupReady, setStartupReady] = useState(false);
  const [reminderPollingActive, setReminderPollingActive] = useState(false);
  const [startupAttempt, setStartupAttempt] = useState(1);
  const [displayedTab, setDisplayedTab] = useState<TabId>(currentTab);
  const [startupNotifs, setStartupNotifs] = useState<ScheduleNotification[] | null>(null);
  const [reviewToastKey, setReviewToastKey] = useState<string | null>(null);
  const [snapshotModal, setSnapshotModal] = useState<ActiveSnapshotModal | null>(null);

  const displayedTabRef = useRef<TabId>(displayedTab);
  displayedTabRef.current = displayedTab;
  const inFlightTabRef = useRef<TabId | null>(null);
  const tabTransitionSeqRef = useRef(0);

  useReminderPolling(reminderPollingActive);

  // グローバル未処理エラー捕捉
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      console.error('[unhandled] promise rejection:', e.reason);
      showToast({
        kind: 'error',
        title: MESSAGES.errors.unexpectedErrorTitle,
        body: MESSAGES.errors.unexpectedErrorBody,
      });
    };
    const onError = (e: ErrorEvent) => {
      console.error('[unhandled] window error:', e.error ?? e.message);
      showToast({
        kind: 'error',
        title: MESSAGES.errors.unexpectedErrorTitle,
        body: MESSAGES.errors.unexpectedErrorBody,
      });
    };
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('error', onError);
    return () => {
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('error', onError);
    };
  }, []);

  // ウィンドウタイトルを activeTab / focusedDate に同期
  useEffect(() => {
    document.title = buildWindowTitle(currentTab, currentFocused);
  }, [currentTab, currentFocused]);

  // フォント・適用範囲設定を DOM へ反映
  useEffect(() => {
    const fontScope = userSettings.font_scope || 'content_only';
    document.documentElement.style.setProperty(
      '--memo-font',
      `"${userSettings.font_family}", "Yu Mincho", "ヒラギノ明朝 ProN", "游明朝", serif`,
    );
    const link = document.querySelector<HTMLLinkElement>('link[data-mira-memo-font]');
    if (link) {
      const familyParam = userSettings.font_family.replaceAll(' ', '+');
      const nextHref = `https://fonts.googleapis.com/css2?family=${familyParam}&display=swap`;
      if (link.href !== nextHref) link.href = nextHref;
    }
    document.documentElement.classList.toggle('font-scope-all', fontScope === 'all');
    document.documentElement.classList.toggle('font-scope-content', fontScope === 'content_only');
  }, [userSettings]);

  // 起動シーケンス: 未送信レビュー既読の再送 → 起動情報・設定取得（最大3回リトライ）→ リマインダー開始
  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    void (async () => {
      void flushPendingMarkReviewSeen();

      for (let attempt = 1; attempt <= MAX_STARTUP_ATTEMPTS; attempt++) {
        if (cancelled) return;
        setStartupAttempt(attempt);
        try {
          const [startupInfo, loadedSettings] = await Promise.all([
            getStartupInfo(),
            getSettings(),
          ]);
          if (cancelled) return;

          stellaConnected.set(startupInfo.stella_connected);
          notifications.set(startupInfo.pending_notifications);
          settings.set(loadedSettings);
          setStartupReady(true);

          if (startupInfo.pending_notifications.length > 0) {
            const notifs = startupInfo.pending_notifications;
            timers.push(
              setTimeout(() => {
                if (!cancelled) setStartupNotifs(notifs);
              }, 1200),
            );
          }

          if (startupInfo.pending_review) {
            const key = startupInfo.pending_review;
            timers.push(
              setTimeout(() => {
                if (!cancelled) setReviewToastKey(key);
              }, 1800),
            );
          }

          setReminderPollingActive(true);
          registerToStellarecord().catch((e: unknown) => {
            if (cancelled) return;
            showToast({
              kind: 'error',
              title: MESSAGES.errors.stellaAutoRegisterFailedTitle,
              body: MESSAGES.errors.stellaAutoRegisterFailedBody(errMessage(e)),
            });
          });
          return;
        } catch {
          if (attempt >= MAX_STARTUP_ATTEMPTS) {
            if (!cancelled) setStartupReady(true);
            return;
          }
          const wait = 1000 * 2 ** (attempt - 1);
          await new Promise((r) => {
            timers.push(setTimeout(r, wait));
          });
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const t of timers) clearTimeout(t);
    };
  }, []);

  // タブ切替時のスライドカバー演出とページ差替
  // 遷移アニメーション中に元のタブへ戻した場合も進行中の遷移を確実に上書きする。
  useEffect(() => {
    if (!startupReady) return;
    if (displayedTabRef.current === currentTab && inFlightTabRef.current === null) return;

    const seq = ++tabTransitionSeqRef.current;
    const commitTab = () => {
      if (tabTransitionSeqRef.current !== seq) return;
      if (currentTab !== 'home') {
        focusedDate.set(null);
      }
      setDisplayedTab(currentTab);
    };

    if (settings.get().transition_enabled) {
      inFlightTabRef.current = currentTab;
      void playTransition(currentTab, commitTab).finally(() => {
        if (tabTransitionSeqRef.current === seq) {
          inFlightTabRef.current = null;
        }
      });
    } else {
      if (inFlightTabRef.current !== null) {
        cancelTransition();
        inFlightTabRef.current = null;
      }
      commitTab();
    }
  }, [currentTab, startupReady]);

  // アンマウント時に進行中の遷移演出が残っていれば中断する
  useEffect(() => {
    return () => {
      tabTransitionSeqRef.current += 1;
      inFlightTabRef.current = null;
      cancelTransition();
    };
  }, []);

  const handleOpenReviewSummary = useCallback(
    (key: string, summary: SnapshotSummary, showQ4Hint: boolean) => {
      setSnapshotModal({ key, summary });
      if (showQ4Hint) {
        showToast({
          kind: 'info',
          title: MESSAGES.review.annualShownTitle,
          body: MESSAGES.review.annualQ4HintBody,
          durationMs: 6000,
        });
      }
    },
    [],
  );

  const overlayLayer =
    typeof document !== 'undefined' ? document.getElementById('overlay-layer') : null;

  const renderPage = () => {
    if (!startupReady) {
      return (
        <div className="empty-state startup-loading">
          <div className="empty-state-icon">✦</div>
          <p className="empty-state-message">
            起動情報を読み込み中… (試行 {startupAttempt}/{MAX_STARTUP_ATTEMPTS})
          </p>
        </div>
      );
    }
    if (displayedTab === 'home') return <HomePage />;
    if (displayedTab === 'calendar') return <CalendarPage />;
    if (displayedTab === 'settings') return <SettingsPage />;
    if (displayedTab === 'debug' && LazyDebugPage) {
      return (
        <Suspense fallback={<div className="loading">{MESSAGES.loading}</div>}>
          <LazyDebugPage />
        </Suspense>
      );
    }
    return <HomePage />;
  };

  return (
    <>
      <Navbar />
      <main className="page-container">{renderPage()}</main>

      {overlayLayer &&
        createPortal(
          <div id="transition-cover" className="transition-cover">
            <div className="transition-content">
              <div className="transition-logo">Mira</div>
              <div className="transition-divider" />
              <div className="transition-label" />
            </div>
          </div>,
          overlayLayer,
        )}

      {startupNotifs && (
        <StartupReminder
          notifications={startupNotifs}
          onDone={() => setStartupNotifs(null)}
        />
      )}

      {reviewToastKey && (
        <ReviewToast
          reviewKey={reviewToastKey}
          onOpenSummary={handleOpenReviewSummary}
          onDismissAndMark={markReviewSeenWithRetry}
          onDone={() => setReviewToastKey(null)}
        />
      )}

      {snapshotModal && (
        <SnapshotModal
          summary={snapshotModal.summary}
          onCloseStart={() => markReviewSeenWithRetry(snapshotModal.key)}
          onExited={() => setSnapshotModal(null)}
        />
      )}
    </>
  );
}

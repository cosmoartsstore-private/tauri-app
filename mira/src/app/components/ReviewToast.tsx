import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getSnapshotSummary } from '@/lib/commands';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import type { SnapshotSummary } from '@/types/mira';
import { errMessage } from '@/utils/error';

interface ReviewToastProps {
  reviewKey: string;
  onOpenSummary: (key: string, summary: SnapshotSummary, showQ4Hint: boolean) => void;
  onDismissAndMark: (key: string) => void;
  onDone: () => void;
}

// pending_review キー (snapshot_xxxx-Qn / annual_yyyy) に応じたトースト表示。
export function ReviewToast({
  reviewKey,
  onOpenSummary,
  onDismissAndMark,
  onDone,
}: ReviewToastProps) {
  const [visible, setVisible] = useState(false);
  const handledRef = useRef(false);
  const removeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const isSnapshot = reviewKey.startsWith('snapshot_');
  const isAnnual = reviewKey.startsWith('annual_');

  const dismissVisual = useCallback(() => {
    setVisible(false);
    if (removeTimerRef.current !== null) clearTimeout(removeTimerRef.current);
    removeTimerRef.current = setTimeout(() => {
      removeTimerRef.current = null;
      onDoneRef.current();
    }, 400);
  }, []);

  useEffect(() => {
    if (!isSnapshot && !isAnnual) {
      onDoneRef.current();
      return;
    }
    const rafId = requestAnimationFrame(() => setVisible(true));
    return () => {
      cancelAnimationFrame(rafId);
      if (removeTimerRef.current !== null) {
        clearTimeout(removeTimerRef.current);
        removeTimerRef.current = null;
      }
    };
  }, [isAnnual, isSnapshot]);

  if (!isSnapshot && !isAnnual) return null;

  const label = isSnapshot
    ? `この四半期のスナップショットが届いています (${reviewKey.slice('snapshot_'.length)})`
    : `年間レビューが届いています (${reviewKey.slice('annual_'.length)})`;

  const showQ4Hint = isAnnual && new Date().getMonth() === 0;

  const handleOpen = () => {
    if (handledRef.current) return;
    handledRef.current = true;
    dismissVisual();
    void (async () => {
      try {
        const summary = await getSnapshotSummary(reviewKey);
        onOpenSummary(reviewKey, summary, showQ4Hint);
      } catch (e: unknown) {
        // 取得失敗時は強制既読化せず、次回起動時に再試行できるようにする
        showToast({
          kind: 'error',
          title: MESSAGES.review.fetchFailedTitle,
          body: MESSAGES.review.fetchFailedBody(errMessage(e)),
        });
      }
    })();
  };

  return createPortal(
    <div className={visible ? 'review-toast reminder-toast visible' : 'review-toast reminder-toast'}>
      <button type="button" className="review-toast-trigger" onClick={handleOpen}>
        <span className="reminder-toast-icon">&#x2728;</span>
        <span className="reminder-toast-body">
          <span className="reminder-toast-title">{label}</span>
          <span className="reminder-toast-sub">タップで詳細を表示・閉じると以降表示しません</span>
        </span>
      </button>
      <button
        type="button"
        className="reminder-toast-close"
        aria-label={MESSAGES.ui.actionClose}
        onClick={() => {
          if (handledRef.current) return;
          handledRef.current = true;
          onDismissAndMark(reviewKey);
          dismissVisual();
        }}
      >
        &times;
      </button>
    </div>,
    document.body,
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { inertBackground, trapFocus } from '@/lib/focusTrap';
import { MESSAGES } from '@/messages/ja';
import type { SnapshotSummary } from '@/types/mira';
import { formatNumber } from '@/utils/datetime';

interface SnapshotModalProps {
  summary: SnapshotSummary;
  onCloseStart: () => void;
  onExited: () => void;
}

// スナップショット集計を表示するモーダル。
export function SnapshotModal({ summary, onCloseStart, onExited }: SnapshotModalProps) {
  const [visible, setVisible] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const closedRef = useRef(false);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trapRef = useRef<{ release: () => void } | null>(null);
  const inertRef = useRef<{ release: () => void } | null>(null);
  const backdropPressedRef = useRef(false);
  const onCloseStartRef = useRef(onCloseStart);
  const onExitedRef = useRef(onExited);
  onCloseStartRef.current = onCloseStart;
  onExitedRef.current = onExited;

  const close = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    onCloseStartRef.current();
    setVisible(false);
    trapRef.current?.release();
    trapRef.current = null;
    inertRef.current?.release();
    inertRef.current = null;
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      onExitedRef.current();
    }, 300);
  }, []);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;

    inertRef.current = inertBackground([overlay]);
    trapRef.current = trapFocus(overlay, closeBtnRef.current ?? undefined);
    const rafId = requestAnimationFrame(() => setVisible(true));

    const keyHandler = (e: KeyboardEvent) => {
      if (closedRef.current) return;
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        close();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.stopImmediatePropagation();
      }
    };
    document.addEventListener('keydown', keyHandler, true);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', keyHandler, true);
      if (exitTimerRef.current !== null) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      trapRef.current?.release();
      trapRef.current = null;
      inertRef.current?.release();
      inertRef.current = null;
    };
  }, [close]);

  return createPortal(
    <div
      ref={overlayRef}
      className={visible ? 'snapshot-modal-overlay visible' : 'snapshot-modal-overlay'}
      role="dialog"
      aria-modal="true"
      aria-label={summary.label}
      onMouseDown={(e) => {
        backdropPressedRef.current = e.button === 0 && e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (backdropPressedRef.current && e.button === 0 && e.target === e.currentTarget) close();
        backdropPressedRef.current = false;
      }}
    >
      <div className="snapshot-modal">
        <div className="snapshot-modal-head">
          <div className="snapshot-modal-title">{summary.label}</div>
          <button
            ref={closeBtnRef}
            type="button"
            className="snapshot-modal-close"
            aria-label={MESSAGES.ui.closeModal}
            onClick={(e) => {
              e.stopPropagation();
              close();
            }}
          >
            &times;
          </button>
        </div>
        <div className="snapshot-modal-period">
          {summary.period_start} 〜 {summary.period_end}
        </div>
        <div className="snapshot-modal-stats">
          <div className="snapshot-stat">
            <div className="lbl">予定</div>
            <div className="val">
              <span className="num">{formatNumber(summary.event_count)}</span>件
            </div>
          </div>
          <div className="snapshot-stat">
            <div className="lbl">メモ日数</div>
            <div className="val">
              <span className="num">{formatNumber(summary.memo_day_count)}</span>日
            </div>
          </div>
          <div className="snapshot-stat">
            <div className="lbl">文字数</div>
            <div className="val">
              <span className="num">{formatNumber(summary.memo_char_total)}</span>字
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

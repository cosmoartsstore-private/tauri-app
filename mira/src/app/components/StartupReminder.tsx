import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dismissNotification } from '@/lib/commands';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import type { ScheduleNotification } from '@/types/mira';
import { formatTime as formatNotifTime } from '@/utils/datetime';
import { errMessage } from '@/utils/error';

interface StartupReminderProps {
  notifications: ScheduleNotification[];
  onDone: () => void;
}

export function StartupReminder({ notifications, onDone }: StartupReminderProps) {
  const [visible, setVisible] = useState(false);
  const handledRef = useRef(false);
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const removeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const visibleItems = notifications.slice(0, 5);

  const dismiss = useCallback(() => {
    if (autoTimerRef.current !== null) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    if (removeTimerRef.current !== null) {
      clearTimeout(removeTimerRef.current);
      removeTimerRef.current = null;
    }
    setVisible(false);
    removeTimerRef.current = setTimeout(() => {
      removeTimerRef.current = null;
      onDoneRef.current();
    }, 400);
  }, []);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => setVisible(true));
    autoTimerRef.current = setTimeout(dismiss, 8000);
    return () => {
      cancelAnimationFrame(rafId);
      if (autoTimerRef.current !== null) {
        clearTimeout(autoTimerRef.current);
        autoTimerRef.current = null;
      }
      if (removeTimerRef.current !== null) {
        clearTimeout(removeTimerRef.current);
        removeTimerRef.current = null;
      }
    };
  }, [dismiss]);

  const handleCloseClick = () => {
    if (handledRef.current) return;
    handledRef.current = true;
    // × ボタン押下時は表示中の全件を恒久 dismiss（失敗時はエラー通知）
    for (const n of visibleItems) {
      if (typeof n.source_ref === 'string' && n.source_ref.length > 0) {
        dismissNotification(n.source_ref).catch((e: unknown) => {
          showToast({
            kind: 'error',
            title: MESSAGES.errors.dismissNotificationFailedTitle,
            body: MESSAGES.errors.dismissNotificationFailedBody(n.title, errMessage(e)),
          });
        });
      }
    }
    dismiss();
  };

  if (visibleItems.length === 0) return null;

  return createPortal(
    <div className={visible ? 'startup-reminder visible' : 'startup-reminder'}>
      <div className="startup-reminder-title">{MESSAGES.ui.startupReminderTitle}</div>
      <button
        type="button"
        className="reminder-close"
        aria-label={MESSAGES.ui.closeReminder}
        onClick={handleCloseClick}
      >
        ✕
      </button>
      {visibleItems.map((notif) => (
        <div key={`${notif.id}-${notif.source_ref}`} className="reminder-item">
          <span className="time">{formatNotifTime(notif.scheduled_at)}</span>
          {notif.title}
        </div>
      ))}
    </div>,
    document.body,
  );
}

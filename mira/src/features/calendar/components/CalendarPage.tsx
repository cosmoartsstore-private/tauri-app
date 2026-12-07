import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { REMIND_OPTIONS } from '@/config/constants';
import {
  addEvent,
  refreshNotifications,
  removeEvent,
  updateCalendarEvent,
} from '@/features/calendar/api/calendarApi';
import { getJapaneseHolidays } from '@/features/calendar/utils/holidays';
import { getMonthData } from '@/lib/commands';
import { confirmDialog } from '@/lib/confirmDialog';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import {
  activeTab,
  currentMonth,
  currentWeekStart,
  focusedDate,
  notifications,
  settings,
} from '@/stores/store';
import { useStore } from '@/stores/useStore';
import type { CalendarEvent } from '@/types/mira';
import { getMondayOfWeek } from '@/utils/datetime';
import { errMessage } from '@/utils/error';
import { createGeneration } from '@/utils/generation';

const MAX_VISIBLE_EVENTS_PER_DAY = 3;
const MONTH_NAMES = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];
const WEEKDAYS: { label: string; cls?: 'saturday' | 'sunday' }[] = [
  { label: '月' },
  { label: '火' },
  { label: '水' },
  { label: '木' },
  { label: '金' },
  { label: '土', cls: 'saturday' },
  { label: '日', cls: 'sunday' },
];

type PopupState =
  | { kind: 'add'; day: number; date: string }
  | { kind: 'detail'; day: number; event: CalendarEvent }
  | { kind: 'edit'; day: number; event: CalendarEvent }
  | { kind: 'list'; day: number; events: CalendarEvent[] };

function isPastDateTime(scheduledAt: string): boolean {
  const normalized = scheduledAt.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() < Date.now();
}

function openDayDetail(dateStr: string): void {
  currentWeekStart.set(getMondayOfWeek(dateStr));
  focusedDate.set(dateStr);
  activeTab.set('home');
}

function shiftMonth(offset: number): void {
  const { year, month } = currentMonth.get();
  let newMonth = month + offset;
  let newYear = year;
  if (newMonth > 12) {
    newMonth = 1;
    newYear++;
  } else if (newMonth < 1) {
    newMonth = 12;
    newYear--;
  }
  currentMonth.set({ year: newYear, month: newMonth });
}

async function refreshNotificationsStore(): Promise<void> {
  try {
    const list = await refreshNotifications();
    notifications.set(list);
  } catch {
    /* 通知再取得失敗時は既存状態を維持する */
  }
}

interface AddEventPopupProps {
  date: string;
  defaultRemind: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function normalizeRemindOption(value: number): number {
  return (REMIND_OPTIONS as readonly number[]).includes(value) ? value : REMIND_OPTIONS[0];
}

function AddEventPopup({ date, defaultRemind, onClose, onSaved }: AddEventPopupProps) {
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('12:00');
  const [remind, setRemind] = useState(() => normalizeRemindOption(defaultRemind));
  const [isRecurring, setIsRecurring] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const recurringId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || isSubmitting) return;
    const scheduledAt = `${date} ${time}:00`;
    if (!isRecurring && isPastDateTime(scheduledAt)) {
      showToast({
        title: MESSAGES.warns.eventPastAddTitle,
        body: MESSAGES.warns.eventPastBody,
        kind: 'warn',
      });
    }
    setIsSubmitting(true);
    void (async () => {
      try {
        await addEvent(trimmed, scheduledAt, remind, isRecurring, isRecurring ? 'weekly' : null);
        onClose();
        await onSaved();
      } catch (err) {
        showToast({
          title: MESSAGES.errors.eventAddFailed,
          body: errMessage(err),
          kind: 'error',
        });
        setIsSubmitting(false);
      }
    })();
  };

  return (
    <form className="cal-popup" onSubmit={handleSubmit}>
      <div className="cal-popup-title">予定を追加</div>
      <input
        ref={inputRef}
        className="cal-popup-input"
        type="text"
        value={title}
        placeholder={MESSAGES.placeholders.eventTitle}
        aria-label={MESSAGES.ariaLabels.eventTitle}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="cal-popup-row">
        <input
          className="cal-popup-time"
          type="time"
          value={time}
          aria-label={MESSAGES.ariaLabels.eventStartTime}
          onChange={(e) => setTime(e.target.value)}
        />
        <select
          className="cal-popup-remind"
          value={remind}
          aria-label={MESSAGES.ariaLabels.eventReminder}
          onChange={(e) => setRemind(Number(e.target.value))}
        >
          {REMIND_OPTIONS.map((m) => (
            <option key={m} value={m}>
              {m === 60 ? '1時間前' : `${m}分前`}
            </option>
          ))}
        </select>
      </div>
      <label className="cal-popup-recurring" htmlFor={recurringId}>
        <input
          id={recurringId}
          className="cal-popup-recurring-input"
          type="checkbox"
          checked={isRecurring}
          onChange={(e) => setIsRecurring(e.target.checked)}
        />
        <span>毎週繰り返す</span>
      </label>
      <button
        className="cal-popup-detail-link"
        type="button"
        onClick={() => {
          onClose();
          openDayDetail(date);
        }}
      >
        この日を開く →
      </button>
      <div className="cal-popup-actions">
        <button type="button" className="cal-popup-cancel" onClick={onClose}>
          {MESSAGES.ui.actionCancel}
        </button>
        <button type="submit" className="cal-popup-save" disabled={isSubmitting}>
          {MESSAGES.ui.actionAdd}
        </button>
      </div>
    </form>
  );
}

interface EditEventPopupProps {
  event: CalendarEvent;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function EditEventPopup({ event, onClose, onSaved }: EditEventPopupProps) {
  const initialDate = event.scheduled_at.split(/[ T]/)[0] ?? '';
  const initialTime = event.scheduled_at.split(/[ T]/)[1]?.slice(0, 5) || '12:00';
  const [title, setTitle] = useState(event.title);
  const [dateVal, setDateVal] = useState(initialDate);
  const [timeVal, setTimeVal] = useState(initialTime);
  const [remind, setRemind] = useState(() => normalizeRemindOption(event.remind_minutes_before));
  const [isRecurring, setIsRecurring] = useState(event.recurrence_kind === 'weekly');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const recurringId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || isSubmitting) return;
    if (!dateVal || !timeVal) {
      showToast({ title: MESSAGES.errors.eventDateTimeRequired, kind: 'error' });
      return;
    }
    const scheduledAt = `${dateVal} ${timeVal}:00`;
    if (!isRecurring && isPastDateTime(scheduledAt)) {
      showToast({
        title: MESSAGES.warns.eventPastUpdateTitle,
        body: MESSAGES.warns.eventPastBody,
        kind: 'warn',
      });
    }
    setIsSubmitting(true);
    void (async () => {
      try {
        await updateCalendarEvent(
          event.id,
          trimmed,
          scheduledAt,
          isRecurring ? 'weekly' : 'none',
          remind,
        );
        onClose();
        await onSaved();
      } catch (err) {
        showToast({
          title: MESSAGES.errors.eventUpdateFailed,
          body: errMessage(err),
          kind: 'error',
        });
        setIsSubmitting(false);
      }
    })();
  };

  return (
    <form className="cal-popup cal-popup-edit-form" onSubmit={handleSubmit}>
      <div className="cal-popup-title">予定を編集</div>
      <input
        ref={inputRef}
        className="cal-popup-input"
        type="text"
        value={title}
        placeholder={MESSAGES.placeholders.eventTitle}
        aria-label={MESSAGES.ariaLabels.eventTitle}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="cal-popup-row">
        <input
          className="cal-popup-date"
          type="date"
          value={dateVal}
          aria-label={MESSAGES.ariaLabels.eventDate}
          onChange={(e) => setDateVal(e.target.value)}
        />
      </div>
      <div className="cal-popup-row">
        <input
          className="cal-popup-time"
          type="time"
          value={timeVal}
          aria-label={MESSAGES.ariaLabels.eventStartTime}
          onChange={(e) => setTimeVal(e.target.value)}
        />
        <select
          className="cal-popup-remind"
          value={remind}
          aria-label={MESSAGES.ariaLabels.eventReminder}
          onChange={(e) => setRemind(Number(e.target.value))}
        >
          {REMIND_OPTIONS.map((m) => (
            <option key={m} value={m}>
              {m === 60 ? '1時間前' : `${m}分前`}
            </option>
          ))}
        </select>
      </div>
      <label className="cal-popup-recurring" htmlFor={recurringId}>
        <input
          id={recurringId}
          className="cal-popup-recurring-input"
          type="checkbox"
          checked={isRecurring}
          onChange={(e) => setIsRecurring(e.target.checked)}
        />
        <span>毎週繰り返す</span>
      </label>
      <div className="cal-popup-actions">
        <button type="button" className="cal-popup-cancel" onClick={onClose}>
          {MESSAGES.ui.actionCancel}
        </button>
        <button type="submit" className="cal-popup-save" disabled={isSubmitting}>
          {MESSAGES.ui.actionUpdate}
        </button>
      </div>
    </form>
  );
}

// 月別カレンダー（月曜始まり）。アクティブ日・祝日・予定の表示と追加/編集/削除を行う。
export function CalendarPage() {
  const { year, month } = useStore(currentMonth);
  const userSettings = useStore(settings);

  const [loadedMonth, setLoadedMonth] = useState<{
    year: number;
    month: number;
    activeDays: number[];
    events: CalendarEvent[];
  } | null>(null);
  const [popup, setPopup] = useState<PopupState | null>(null);
  const loadGenRef = useRef(createGeneration());
  const popupContainerRef = useRef<HTMLDivElement>(null);

  const loadMonth = useCallback(async (y: number, m: number) => {
    const gen = loadGenRef.current.next();
    try {
      const data = await getMonthData(y, m);
      if (!loadGenRef.current.isCurrent(gen)) return;
      setLoadedMonth({ year: y, month: m, activeDays: data.active_days, events: data.events });
    } catch {
      if (!loadGenRef.current.isCurrent(gen)) return;
      setLoadedMonth({ year: y, month: m, activeDays: [], events: [] });
    }
  }, []);

  useEffect(() => {
    setPopup(null);
    void loadMonth(year, month);
  }, [year, month, loadMonth]);

  // ポップアップの外側左押下（mousedown）および Esc で閉じる（確認ダイアログ上の操作は無視）
  // click ではなく mousedown を使うことで、ポップアップ内ボタン（「編集」や一覧行）による
  // React 同期アンマウント後の誤閉じを防ぐ。
  useEffect(() => {
    if (!popup) return;
    const ctrl = new AbortController();
    document.addEventListener(
      'mousedown',
      (ev: MouseEvent) => {
        if (ev.button !== 0) return;
        const target = ev.target;
        if (target instanceof Element && target.closest('.mira-confirm-overlay')) return;
        if (popupContainerRef.current && target instanceof Node) {
          if (popupContainerRef.current.contains(target)) return;
        }
        setPopup(null);
      },
      { signal: ctrl.signal },
    );
    document.addEventListener(
      'keydown',
      (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape' || ev.isComposing || ev.keyCode === 229) return;
        if (document.querySelector('.mira-confirm-overlay')) return;
        ev.stopImmediatePropagation();
        ev.preventDefault();
        setPopup(null);
      },
      { capture: true, signal: ctrl.signal },
    );
    return () => {
      ctrl.abort();
    };
  }, [popup]);

  const handleSaved = useCallback(async () => {
    const { year: y, month: m } = currentMonth.get();
    await loadMonth(y, m);
    await refreshNotificationsStore();
  }, [loadMonth]);

  const handleDeleteEvent = (targetPopup: PopupState, evt: CalendarEvent) => {
    void (async () => {
      const ok = await confirmDialog(`予定「${evt.title}」を削除しますか？`);
      if (!ok) return;
      try {
        await removeEvent(evt.id);
        setPopup((prev) => (prev === targetPopup ? null : prev));
        await handleSaved();
      } catch (err) {
        showToast({
          title: MESSAGES.errors.eventDeleteFailed,
          body: errMessage(err),
          kind: 'error',
        });
      }
    })();
  };

  const isCurrentMonthLoaded = loadedMonth?.year === year && loadedMonth?.month === month;
  const activeDays = isCurrentMonthLoaded ? loadedMonth.activeDays : [];
  const events = isCurrentMonthLoaded ? loadedMonth.events : [];

  const { offset, daysInMonth, activeSet, holidayMap, eventsByDay } = useMemo(() => {
    let firstOffset = new Date(year, month - 1, 1).getDay() - 1;
    if (firstOffset < 0) firstOffset = 6;
    const count = new Date(year, month, 0).getDate();
    const holidays = getJapaneseHolidays(year, month);
    const hMap = new Map(holidays.map((h) => [h.day, h.name]));
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
    const eMap = new Map<number, CalendarEvent[]>();
    for (const evt of events) {
      if (!evt.scheduled_at.startsWith(monthPrefix)) continue;
      const dayPart = evt.scheduled_at.split(/[-T ]/)[2];
      if (!dayPart) continue;
      const d = Number.parseInt(dayPart, 10);
      if (Number.isNaN(d)) continue;
      const list = eMap.get(d);
      if (list) list.push(evt);
      else eMap.set(d, [evt]);
    }
    return {
      offset: firstOffset,
      daysInMonth: count,
      activeSet: new Set(activeDays),
      holidayMap: hMap,
      eventsByDay: eMap,
    };
  }, [activeDays, events, month, year]);

  const today = new Date();
  const emptySlots = Array.from({ length: offset }, (_, i) => i);
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  return (
    <div id="page-calendar" className="calendar-page" role="tabpanel">
      <div className="page-head">
        <h1>カレンダー</h1>
        <span className="sub">過去の記録を辿る</span>
      </div>

      <div className="cal-month-nav">
        <button type="button" className="cal-arrow" onClick={() => shiftMonth(-1)}>
          ‹
        </button>
        <div className="cal-month-name">
          <span className="year">{year}年</span>
          {MONTH_NAMES[month - 1] ?? `${month}月`}
        </div>
        <button type="button" className="cal-arrow" onClick={() => shiftMonth(1)}>
          ›
        </button>
      </div>

      <div className="calendar-grid">
        {WEEKDAYS.map((wd) => (
          <div key={wd.label} className={wd.cls ? `cal-head ${wd.cls}` : 'cal-head'}>
            {wd.label}
          </div>
        ))}

        {emptySlots.map((slot) => (
          <div key={`empty-${slot}`} className="cal-day empty" />
        ))}

        {days.map((d) => {
          const isActive = activeSet.has(d);
          const holidayName = holidayMap.get(d);
          const dow = new Date(year, month - 1, d).getDay();
          const dayEvents = eventsByDay.get(d) ?? [];
          const isTodayCell =
            today.getFullYear() === year && today.getMonth() + 1 === month && today.getDate() === d;
          const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

          const cellCls = [
            'cal-day',
            !isActive && !holidayName && dayEvents.length === 0 ? 'no-data' : '',
            dow === 0 ? 'sunday' : '',
            dow === 6 ? 'saturday' : '',
            holidayName ? 'holiday' : '',
            isTodayCell ? 'today' : '',
          ]
            .filter(Boolean)
            .join(' ');

          const visible = dayEvents.slice(0, MAX_VISIBLE_EVENTS_PER_DAY);
          const hidden = dayEvents.slice(MAX_VISIBLE_EVENTS_PER_DAY);
          const isPopupDay = popup?.day === d;

          return (
            <div key={dateStr} className={cellCls}>
              <button
                type="button"
                className="cal-day-hit"
                aria-label={`${year}年${month}月${d}日に予定を追加`}
                onClick={(e) => {
                  e.stopPropagation();
                  setPopup({ kind: 'add', day: d, date: dateStr });
                }}
              />
              <div className="num">{d}</div>
              {holidayName && <div className="holiday-name">{holidayName}</div>}
              {isActive && <div className="dot" />}

              {visible.map((evt) => {
                const time = evt.scheduled_at.split(/[ T]/)[1]?.slice(0, 5) || '';
                return (
                  <button
                    key={evt.id}
                    type="button"
                    className="cal-event-tag"
                    title={`${evt.title} (${evt.remind_minutes_before}分前通知)`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPopup({ kind: 'detail', day: d, event: evt });
                    }}
                  >
                    {time} {evt.title}
                  </button>
                );
              })}

              {hidden.length > 0 && (
                <button
                  type="button"
                  className="cal-event-tag cal-event-more"
                  title="クリックで全予定を表示"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPopup({ kind: 'list', day: d, events: dayEvents });
                  }}
                >
                  +{hidden.length} 件
                </button>
              )}

              {isPopupDay && popup && (
                <div ref={popupContainerRef}>
                  {popup.kind === 'add' && (
                    <AddEventPopup
                      date={popup.date}
                      defaultRemind={userSettings.remind_minutes_before_default}
                      onClose={() => setPopup((prev) => (prev === popup ? null : prev))}
                      onSaved={handleSaved}
                    />
                  )}

                  {popup.kind === 'detail' && (
                    <div className="cal-popup">
                      <div className="cal-popup-title">{popup.event.title}</div>
                      <div className="cal-popup-detail">
                        {popup.event.scheduled_at.split(/[ T]/)[1]?.slice(0, 5) || ''} ・{' '}
                        {popup.event.remind_minutes_before}分前通知
                        {popup.event.recurrence_kind === 'weekly' ? ' ・ 毎週' : ''}
                      </div>
                      <div className="cal-popup-actions">
                        <button
                          type="button"
                          className="cal-popup-edit"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPopup({ kind: 'edit', day: d, event: popup.event });
                          }}
                        >
                          {MESSAGES.ui.actionEdit}
                        </button>
                        <button
                          type="button"
                          className="cal-popup-delete"
                          onClick={() => handleDeleteEvent(popup, popup.event)}
                        >
                          {MESSAGES.ui.actionDelete}
                        </button>
                      </div>
                    </div>
                  )}

                  {popup.kind === 'edit' && (
                    <EditEventPopup
                      key={popup.event.id}
                      event={popup.event}
                      onClose={() => setPopup((prev) => (prev === popup ? null : prev))}
                      onSaved={handleSaved}
                    />
                  )}

                  {popup.kind === 'list' && (
                    <div className="cal-popup cal-popup-list">
                      <div className="cal-popup-title">
                        この日の予定 ({popup.events.length} 件)
                      </div>
                      <div className="cal-popup-list-body">
                        {popup.events.map((evt) => {
                          const time = evt.scheduled_at.split(/[ T]/)[1]?.slice(0, 5) || '';
                          return (
                            <button
                              key={evt.id}
                              type="button"
                              className="cal-popup-list-row"
                              data-evt-id={String(evt.id)}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPopup({ kind: 'detail', day: d, event: evt });
                              }}
                            >
                              <span className="cal-popup-list-time">{time}</span>
                              <span className="cal-popup-list-title">{evt.title}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="cal-popup-actions">
                        <button
                          type="button"
                          className="cal-popup-cancel"
                          onClick={() => setPopup(null)}
                        >
                          {MESSAGES.ui.actionClose}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="cal-legend">
        活動した日
        <span className="legend-dot" />・ 祝日
        <span className="legend-dot holiday" />・ 予定
        <span className="legend-dot event" />
      </div>
    </div>
  );
}

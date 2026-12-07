import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getDayFocusData, getStartupInfo, getWeekLaneData } from '@/lib/commands';
import { MESSAGES } from '@/messages/ja';
import {
  currentWeekStart,
  focusedDate,
  getMonday,
  notifications,
  settings,
  stellaConnected,
} from '@/stores/store';
import { useStore } from '@/stores/useStore';
import type {
  DayFocusData,
  ManualMarker,
  MarkerSpan,
  VisitBlock,
  WeekLaneData,
} from '@/types/mira';
import { formatHourMinute, parseHourFraction } from '@/utils/datetime';
import { errMessage } from '@/utils/error';
import { createGeneration } from '@/utils/generation';
import { MemoPanel } from './MemoPanel';
import { type PhotoCaption, PhotoLightbox } from './PhotoLightbox';

const ZOOM_STEPS = [1, 2, 3, 4, 6, 8, 12, 24] as const;

interface LightboxState {
  photos: string[];
  startIndex: number;
  captions: PhotoCaption[];
}

function isToday(dateStr: string): boolean {
  const today = new Date();
  const [y, m, d] = dateStr.split('-').map(Number);
  return today.getFullYear() === y && today.getMonth() + 1 === m && today.getDate() === d;
}

function hexToRgba(hex: string, alpha: number): string {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return `rgba(168, 152, 128, ${alpha})`;
  }
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(168, 152, 128, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function shiftWeek(offset: number): void {
  if (focusedDate.get()) focusedDate.set(null);
  const [y, m, d] = currentWeekStart.get().split('-').map(Number);
  const date = new Date(y, m - 1, d + offset * 7);
  const ny = date.getFullYear();
  const nm = String(date.getMonth() + 1).padStart(2, '0');
  const nd = String(date.getDate()).padStart(2, '0');
  currentWeekStart.set(`${ny}-${nm}-${nd}`);
}

interface PositionedVisit {
  visit: VisitBlock;
  origIdx: number;
  topPct: number;
  heightPct: number;
  compact: boolean;
}

function computeVisibleRange(
  data: WeekLaneData | null,
  cfgStartRaw: number,
  cfgEndRaw: number,
): { hourStart: number; hourEnd: number; totalHours: number } {
  let cfgStart = cfgStartRaw;
  let cfgEnd = cfgEndRaw;
  if (cfgEnd <= cfgStart) {
    cfgStart = 0;
    cfgEnd = 24;
  }
  if (!data) {
    return { hourStart: cfgStart, hourEnd: cfgEnd, totalHours: cfgEnd - cfgStart };
  }
  let hourStart = Math.max(data.hour_start, cfgStart);
  let hourEnd = Math.min(data.hour_end, cfgEnd);
  if (hourEnd <= hourStart) {
    hourStart = cfgStart;
    hourEnd = cfgEnd;
  }
  return { hourStart, hourEnd, totalHours: hourEnd - hourStart };
}

function layoutLaneVisits(
  visits: VisitBlock[],
  hourStart: number,
  hourEnd: number,
  totalHours: number,
): { items: PositionedVisit[]; outOfRange: number } {
  let outOfRange = 0;
  let prevBottomHour = 0;
  const items: PositionedVisit[] = [];

  for (let vi = 0; vi < visits.length; vi++) {
    const visit = visits[vi];
    if (visit.end_hour <= hourStart || visit.start_hour >= hourEnd) {
      outOfRange += 1;
      continue;
    }
    const visualStart = Math.max(visit.start_hour, prevBottomHour, hourStart);
    const visualEnd = Math.min(Math.max(visit.end_hour, visualStart), hourEnd);
    const rawTop = ((visualStart - hourStart) / totalHours) * 100;
    const rawHeight = ((visualEnd - visualStart) / totalHours) * 100;
    const topPct = Math.max(0, rawTop);
    const heightPct = Math.max(0.15, Math.min(rawHeight, 100 - topPct));
    items.push({
      visit,
      origIdx: vi,
      topPct,
      heightPct,
      compact: rawHeight < 3,
    });
    prevBottomHour = Math.max(visualEnd, visualStart + (0.15 / 100) * totalHours);
  }
  return { items, outOfRange };
}

// HomePage: 週タイムラインと日別フォーカス詳細を切り替えるメインページ。
export function HomePage() {
  const connected = useStore(stellaConnected);
  const weekStart = useStore(currentWeekStart);
  const focused = useStore(focusedDate);
  const notifList = useStore(notifications);
  const userSettings = useStore(settings);

  const [reconnecting, setReconnecting] = useState(false);
  const [weekData, setWeekData] = useState<WeekLaneData | null>(null);
  const [weekLoading, setWeekLoading] = useState(false);
  const [weekError, setWeekError] = useState(false);
  const [laneSwitching, setLaneSwitching] = useState(false);

  const [focusData, setFocusData] = useState<DayFocusData | null>(null);
  const [focusLoading, setFocusLoading] = useState(false);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [selectedVisitIdx, setSelectedVisitIdx] = useState<number | null>(null);
  const [visibleHours, setVisibleHours] = useState(6);
  const [laneViewportHeight, setLaneViewportHeight] = useState(0);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const laneBodyRef = useRef<HTMLDivElement>(null);
  const loadGenRef = useRef(createGeneration());
  const memoGenRef = useRef(createGeneration());
  const flushMemoRef = useRef<() => Promise<void>>(() => Promise.resolve());

  // 週ラベル計算
  const { subLabel, weekLabel } = useMemo(() => {
    const [y, m, d] = weekStart.split('-').map(Number);
    const start = new Date(y, m - 1, d);
    const end = new Date(y, m - 1, d + 6);
    const fmt = (dt: Date) => `${dt.getMonth() + 1}/${dt.getDate()}`;
    return {
      subLabel: `${fmt(start)} 〜 ${fmt(end)} ${MESSAGES.ui.weekRangeSuffix}`,
      weekLabel: `${start.getFullYear()}年 ${fmt(start)} 〜 ${fmt(end)}`,
    };
  }, [weekStart]);

  // 週間レーンのデータ取得（120ms のフェード演出＋世代ガード）
  // view_hour_start/end を広げた場合も再取得し、バックエンドのクランプ範囲を最新化する。
  const viewHoursKey = `${userSettings.view_hour_start}:${userSettings.view_hour_end}`;
  useEffect(() => {
    if (!connected || !viewHoursKey) return;
    const gen = loadGenRef.current.next();
    let cancelled = false;
    setLaneSwitching(true);

    const timer = setTimeout(() => {
      if (cancelled || !loadGenRef.current.isCurrent(gen)) return;
      setWeekLoading(true);
      setWeekError(false);

      void (async () => {
        try {
          const data = await getWeekLaneData(weekStart);
          if (cancelled || !loadGenRef.current.isCurrent(gen)) return;
          setWeekData(data);
        } catch {
          if (cancelled || !loadGenRef.current.isCurrent(gen)) return;
          setWeekData(null);
          setWeekError(true);
        } finally {
          if (!cancelled && loadGenRef.current.isCurrent(gen)) {
            setWeekLoading(false);
            setLaneSwitching(false);
          }
        }
      })();
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connected, weekStart, viewHoursKey]);

  // 日別詳細データの取得（切替・解除前に未保存メモを flush）
  useEffect(() => {
    if (!connected) return;
    setSelectedVisitIdx(null);
    if (!focused) {
      void flushMemoRef.current().catch(() => {
        /* notifyMemoSaveError で通知済み */
      });
      setFocusData(null);
      setFocusError(null);
      setFocusLoading(false);
      if (laneBodyRef.current) laneBodyRef.current.scrollTop = 0;
      return;
    }

    let cancelled = false;
    void (async () => {
      await flushMemoRef.current().catch(() => {
        /* notifyMemoSaveError で通知済み */
      });
      if (cancelled) return;
      const gen = memoGenRef.current.next();
      setFocusLoading(true);
      setFocusError(null);
      try {
        const data = await getDayFocusData(focused);
        if (cancelled || !memoGenRef.current.isCurrent(gen)) return;
        setFocusData(data);
      } catch (e) {
        if (cancelled || !memoGenRef.current.isCurrent(gen)) return;
        setFocusData(null);
        setFocusError(errMessage(e));
      } finally {
        if (!cancelled && memoGenRef.current.isCurrent(gen)) {
          setFocusLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [connected, focused]);

  // フォーカスモード時のレーン高さを計測（ズーム倍率計算用）
  useLayoutEffect(() => {
    const el = laneBodyRef.current;
    if (!connected || !el || !focused) return;
    const measure = () => setLaneViewportHeight(el.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [connected, focused]);

  // Shift + ホイールでのズーム調整（passive: false が必要。Windows では Shift+縦ホイールが deltaX へ入る場合がある）
  useEffect(() => {
    const el = laneBodyRef.current;
    if (!el || !connected) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.shiftKey || !focusedDate.get()) return;
      const raw = e.deltaY !== 0 ? e.deltaY : e.deltaX;
      if (raw === 0) return;
      e.preventDefault();
      const delta = raw > 0 ? 1 : -1;
      setVisibleHours((prev) => {
        const currentIdx = ZOOM_STEPS.indexOf(prev as (typeof ZOOM_STEPS)[number]);
        const idx = currentIdx === -1 ? 4 : currentIdx;
        const nextIdx = idx + delta;
        if (nextIdx < 0 || nextIdx >= ZOOM_STEPS.length) return prev;
        return ZOOM_STEPS[nextIdx];
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [connected]);

  // キーボード操作（Esc でフォーカス解除、週表示時は左右矢印で週移動）
  useEffect(() => {
    if (!connected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && focusedDate.get()) {
        focusedDate.set(null);
        return;
      }
      if (!focusedDate.get()) {
        const target = e.target;
        if (
          target instanceof Element &&
          target.closest('input, textarea, select, [role="tablist"]')
        ) {
          return;
        }
        if (e.key === 'ArrowLeft') shiftWeek(-1);
        if (e.key === 'ArrowRight') shiftWeek(1);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [connected]);

  const { hourStart, hourEnd, totalHours } = useMemo(
    () => computeVisibleRange(weekData, userSettings.view_hour_start, userSettings.view_hour_end),
    [weekData, userSettings.view_hour_end, userSettings.view_hour_start],
  );

  const hourMarks = useMemo(() => {
    const marks: number[] = [];
    for (let h = hourStart; h < hourEnd; h += 2) marks.push(h);
    return marks;
  }, [hourEnd, hourStart]);

  const zoomedContentHeight =
    focused && visibleHours > 0 && totalHours > 0 && laneViewportHeight > 0
      ? `${laneViewportHeight * (totalHours / visibleHours)}px`
      : undefined;

  const laneBodyStyle: CSSProperties | undefined = useMemo(() => {
    if (!focused || visibleHours <= 0) return undefined;
    const scale = Math.min(1.6, Math.max(0.85, 6 / visibleHours));
    return { '--zoom-scale': String(scale) } as CSSProperties;
  }, [focused, visibleHours]);

  const selectedVisit: VisitBlock | null = useMemo(() => {
    if (selectedVisitIdx === null || !focusData) return null;
    return focusData.visits[selectedVisitIdx] ?? null;
  }, [focusData, selectedVisitIdx]);

  const handleMarkersUpdated = useCallback(
    (targetDate: string, memoMarkers: MarkerSpan[], manualMarkers: ManualMarker[]) => {
      setFocusData((prev) =>
        prev && prev.date === targetDate
          ? { ...prev, memo_markers: memoMarkers, manual_markers: manualMarkers }
          : prev,
      );
    },
    [],
  );

  const handleManualMarkerAdded = useCallback((targetDate: string, marker: ManualMarker) => {
    setFocusData((prev) =>
      prev && prev.date === targetDate
        ? { ...prev, manual_markers: [...prev.manual_markers, marker] }
        : prev,
    );
  }, []);

  const handleManualMarkerRemoved = useCallback((targetDate: string, markerId: number) => {
    setFocusData((prev) =>
      prev && prev.date === targetDate
        ? { ...prev, manual_markers: prev.manual_markers.filter((m) => m.id !== markerId) }
        : prev,
    );
  }, []);

  const handleOpenLightbox = useCallback(
    (photos: string[], startIndex: number, captions: PhotoCaption[]) => {
      setLightbox({ photos, startIndex, captions });
    },
    [],
  );

  const handleReconnect = () => {
    void (async () => {
      setReconnecting(true);
      try {
        const info = await getStartupInfo();
        stellaConnected.set(info.stella_connected);
        notifications.set(info.pending_notifications);
      } catch {
        /* 接続失敗時は未接続状態のまま再試行可能にする */
      }
      setReconnecting(false);
    })();
  };

  if (!connected) {
    return (
      <div id="page-home" className="home-page" role="tabpanel">
        <div className="empty-state">
          <div className="empty-state-icon">✦</div>
          <p className="empty-state-message">{MESSAGES.ui.stellaCheckingConnection}</p>
          <p className="empty-state-hint">{MESSAGES.ui.stellaCheckHint}</p>
          <button
            type="button"
            className="empty-state-retry"
            disabled={reconnecting}
            onClick={handleReconnect}
          >
            {reconnecting ? MESSAGES.ui.stellaReconnecting : MESSAGES.ui.stellaReconnect}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      id="page-home"
      className={focused ? 'home-page focus-mode' : 'home-page'}
      role="tabpanel"
    >
      <div className="page-head">
        <h1>{MESSAGES.ui.todayHeading}</h1>
        <span className="sub">{subLabel}</span>
      </div>

      <div className="week-nav">
        <button type="button" className="cal-arrow" onClick={() => shiftWeek(-1)}>
          ‹
        </button>
        <div className="week-label">{weekLabel}</div>
        <button type="button" className="cal-arrow" onClick={() => shiftWeek(1)}>
          ›
        </button>
        <button
          type="button"
          className="today-btn"
          onClick={() => {
            if (focusedDate.get()) focusedDate.set(null);
            currentWeekStart.set(getMonday());
          }}
        >
          {MESSAGES.ui.thisWeek}
        </button>
      </div>

      <button type="button" className="back-btn" onClick={() => focusedDate.set(null)}>
        {MESSAGES.ui.backToWeek}
      </button>

      <div className="home-layout">
        <div className={laneSwitching ? 'lane-wrap lane-switching' : 'lane-wrap'}>
          <div className="lane-header">
            {!weekLoading && weekData && (
              <>
                <div className="lane-corner" />
                {weekData.lanes.map((lane) => {
                  const isFocusedDay = focused === lane.date;
                  const cls = [
                    'day-head',
                    !lane.has_activity ? 'inactive' : '',
                    isToday(lane.date) ? 'today' : '',
                    isFocusedDay ? 'focused' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  const dayNum = (lane.date.split('-')[2] ?? '').replace(/^0/, '');
                  return (
                    <button
                      key={lane.date}
                      type="button"
                      className={cls}
                      data-date={lane.date}
                      disabled={!lane.has_activity}
                      onClick={() => {
                        if (lane.has_activity) focusedDate.set(lane.date);
                      }}
                    >
                      <span className="wd">{lane.weekday}</span>
                      <span className="num">{dayNum}</span>
                    </button>
                  );
                })}
              </>
            )}
          </div>

          <div ref={laneBodyRef} className="lane-body" style={laneBodyStyle}>
            {weekLoading && (
              <div className="loading" style={{ gridColumn: '1/-1' }}>
                {MESSAGES.loading}
              </div>
            )}
            {!weekLoading && weekError && (
              <div className="memo-empty" style={{ gridColumn: '1/-1' }}>
                {MESSAGES.loadError}
              </div>
            )}
            {!weekLoading && !weekError && weekData && (
              <>
                {hourMarks.map((h) => (
                  <div
                    key={`grid-${h}`}
                    className="hour-grid-line"
                    style={{ top: `${((h - hourStart) / totalHours) * 100}%` }}
                  />
                ))}

                <div
                  className="time-axis"
                  style={zoomedContentHeight ? { height: zoomedContentHeight } : undefined}
                >
                  {hourMarks.map((h) => {
                    const displayHour = h >= 24 ? h - 24 : h;
                    return (
                      <div
                        key={`mark-${h}`}
                        className="hour-mark"
                        style={{ top: `${((h - hourStart) / totalHours) * 100}%` }}
                      >
                        {displayHour}:00
                      </div>
                    );
                  })}
                </div>

                {weekData.lanes.map((lane) => {
                  const isFocusedDay = focused === lane.date;
                  const colCls = [
                    'day-lane',
                    isToday(lane.date) ? 'today' : '',
                    isFocusedDay ? 'focused' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  const { items, outOfRange } = layoutLaneVisits(
                    lane.visits,
                    hourStart,
                    hourEnd,
                    totalHours,
                  );
                  const dayNotifs = notifList.filter((n) => n.scheduled_at.startsWith(lane.date));

                  return (
                    <div
                      key={lane.date}
                      className={colCls}
                      data-date={lane.date}
                      style={{
                        cursor: lane.has_activity ? 'pointer' : undefined,
                        position: outOfRange > 0 ? 'relative' : undefined,
                        height: isFocusedDay ? zoomedContentHeight : undefined,
                      }}
                    >
                      {lane.has_activity && !isFocusedDay && (
                        <button
                          type="button"
                          className="day-lane-hit"
                          aria-label={`${lane.date}のタイムラインを開く`}
                          onClick={() => focusedDate.set(lane.date)}
                        />
                      )}
                      {items.map(({ visit, origIdx, topPct, heightPct, compact }) => {
                        const canSelectVisit = Boolean(
                          isFocusedDay &&
                            focusData &&
                            focusData.date === lane.date &&
                            origIdx >= 0 &&
                            origIdx < focusData.visits.length,
                        );
                        const isSelected = canSelectVisit && selectedVisitIdx === origIdx;
                        const blockCls = [
                          'visit-block',
                          compact ? 'visit-compact' : '',
                          isSelected ? 'visit-selected' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');
                        return (
                          <button
                            key={`${lane.date}-${origIdx}`}
                            type="button"
                            className={blockCls}
                            data-visit-idx={String(origIdx)}
                            title={`${visit.world_name} (${visit.duration_min}min)`}
                            style={{
                              top: `${topPct}%`,
                              height: `${heightPct}%`,
                              backgroundColor: hexToRgba(visit.color_hex, 0.3),
                              borderLeftColor: visit.color_hex,
                              animationDelay: `${0.05 + origIdx * 0.04}s`,
                            }}
                            onClick={(e) => {
                              if (!isFocusedDay) {
                                if (lane.has_activity) focusedDate.set(lane.date);
                                return;
                              }
                              e.stopPropagation();
                              if (!canSelectVisit) return;
                              setSelectedVisitIdx((prev) => (prev === origIdx ? null : origIdx));
                            }}
                          >
                            <span className="v-name">{visit.world_name}</span>
                            <span className="v-time">
                              {formatHourMinute(visit.start_hour)} –{' '}
                              {formatHourMinute(visit.end_hour)}
                            </span>
                          </button>
                        );
                      })}

                      {outOfRange > 0 && (
                        <div
                          className="lane-out-of-range"
                          title="タイムライン表示範囲外の訪問。設定で開始/終了時刻を変更すると表示できます。"
                          style={{
                            position: 'absolute',
                            bottom: '2px',
                            right: '2px',
                            fontSize: '10px',
                            padding: '1px 4px',
                            borderRadius: '3px',
                            background: 'rgba(140,90,90,0.18)',
                            color: '#a55',
                            pointerEvents: 'none',
                          }}
                        >
                          外 +{outOfRange}件
                        </div>
                      )}

                      {dayNotifs.map((notif) => {
                        const notifHour = parseHourFraction(notif.scheduled_at);
                        if (Number.isNaN(notifHour)) return null;
                        const top =
                          notifHour >= hourStart && notifHour <= hourEnd
                            ? `${((notifHour - hourStart) / totalHours) * 100}%`
                            : '2px';
                        if (lane.has_activity && !isFocusedDay) {
                          return (
                            <button
                              key={`${notif.id}-${notif.source_ref}`}
                              type="button"
                              className="notif-pin"
                              title={`${notif.title} (${notif.event_type})`}
                              style={{ top }}
                              onClick={() => focusedDate.set(lane.date)}
                            >
                              {notif.title}
                            </button>
                          );
                        }
                        return (
                          <div
                            key={`${notif.id}-${notif.source_ref}`}
                            className="notif-pin"
                            title={`${notif.title} (${notif.event_type})`}
                            style={{ top }}
                          >
                            {notif.title}
                          </div>
                        );
                      })}

                      {isFocusedDay &&
                        totalHours > 0 &&
                        hourMarks.map((h) => (
                          <div
                            key={`fgrid-${h}`}
                            className="focus-grid-line"
                            style={{ top: `${((h - hourStart) / totalHours) * 100}%` }}
                          />
                        ))}
                    </div>
                  );
                })}
              </>
            )}
          </div>

          <div className="lane-foot">{MESSAGES.ui.laneFootHint}</div>
          <div className="lane-zoom">
            <span className="zoom-label">{visibleHours}h</span>
            <span className="zoom-hint">{MESSAGES.ui.zoomHint}</span>
          </div>
        </div>

        <MemoPanel
          date={focused}
          focusData={focusData}
          isLoading={focusLoading}
          loadError={focusError}
          selectedVisit={selectedVisit}
          maxLength={userSettings.memo_max_length}
          onOpenLightbox={handleOpenLightbox}
          onMarkersUpdated={handleMarkersUpdated}
          onManualMarkerAdded={handleManualMarkerAdded}
          onManualMarkerRemoved={handleManualMarkerRemoved}
          flushRef={flushMemoRef}
        />
      </div>

      {lightbox && (
        <PhotoLightbox
          photos={lightbox.photos}
          startIndex={lightbox.startIndex}
          captions={lightbox.captions}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

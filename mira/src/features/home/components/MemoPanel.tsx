import { convertFileSrc } from '@tauri-apps/api/core';
import {
  type MutableRefObject,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { addManualMarker, removeManualMarker, saveDayMemo } from '@/features/home/api/journalApi';
import { getDayFocusData } from '@/lib/commands';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import { focusedDate } from '@/stores/store';
import type {
  DayFocusData,
  ManualMarker,
  MarkerSpan,
  PhotoEntry,
  VisitBlock,
} from '@/types/mira';
import { formatDuration } from '@/utils/datetime';
import { errMessage } from '@/utils/error';
import { buildPhotoCaption, type PhotoCaption } from './PhotoLightbox';

interface UnderlineMark {
  start: number;
  end: number;
  kind: string;
  title: string;
  markerId?: number;
}

type MarkerSegment =
  | { type: 'text'; key: string; text: string }
  | { type: 'mark'; key: string; text: string; kind: string; title: string; markerId?: number };

interface MarkerContextMenuState {
  x: number;
  y: number;
  start: number;
  end: number;
  clickedMarkerId: number | null;
}

const MARKER_COLORS = [
  { key: 'red', label: '赤' },
  { key: 'blue', label: '青' },
  { key: 'green', label: '緑' },
  { key: 'orange', label: '橙' },
] as const;

const MEMO_SAVE_TOAST_THROTTLE_MS = 5000;
const MAX_VISIBLE_PHOTOS = 7;

// Unicode スカラー位置基準でメモ本文を通常テキストとマーカー下線のセグメント列へ分割する。
function buildMarkerSegments(
  text: string,
  autoMarkers: MarkerSpan[],
  manualMarkers: ManualMarker[],
): MarkerSegment[] {
  if (!text) return [];
  const chars = Array.from(text);
  const textLenChar = chars.length;
  const charSlice = (start: number, end: number): string => chars.slice(start, end).join('');

  const marks: UnderlineMark[] = [];
  for (const m of autoMarkers) {
    if (m.start >= m.end) continue;
    if (m.start < textLenChar && m.end <= textLenChar) {
      marks.push({ start: m.start, end: m.end, kind: m.kind, title: m.text });
    }
  }
  for (const m of manualMarkers) {
    if (m.start >= m.end) continue;
    if (m.start < textLenChar && m.end <= textLenChar) {
      marks.push({ start: m.start, end: m.end, kind: m.color, title: '', markerId: m.id });
    }
  }

  if (marks.length === 0) {
    return [{ type: 'text', key: 'plain', text }];
  }

  // start 昇順 + 同 start なら end 降順 (広い範囲を優先)
  const sorted = marks.sort((a, b) => a.start - b.start || b.end - a.end);
  const deduped: UnderlineMark[] = [];
  for (const m of sorted) {
    if (!deduped.some((d) => d.start === m.start && d.end === m.end)) {
      deduped.push(m);
    }
  }

  const segments: MarkerSegment[] = [];
  let cursor = 0;
  for (const m of deduped) {
    if (m.start < cursor || m.end <= cursor) continue;
    if (m.start > cursor) {
      segments.push({
        type: 'text',
        key: `t-${cursor}-${m.start}`,
        text: charSlice(cursor, m.start),
      });
    }
    segments.push({
      type: 'mark',
      key: `m-${m.start}-${m.end}-${m.kind}-${m.markerId ?? 'auto'}`,
      text: charSlice(m.start, m.end),
      kind: m.kind,
      title: m.title,
      markerId: m.markerId,
    });
    cursor = m.end;
  }
  if (cursor < textLenChar) {
    segments.push({
      type: 'text',
      key: `t-${cursor}-${textLenChar}`,
      text: charSlice(cursor, textLenChar),
    });
  }
  return segments;
}

// container 内の選択範囲を Unicode スカラー値オフセットへ変換する（Rust 側 marker.rs の char 単位と一致）。
function getSelectionOffsets(container: HTMLElement, range: Range): { start: number; end: number } {
  const preRange = document.createRange();
  preRange.selectNodeContents(container);
  preRange.setEnd(range.startContainer, range.startOffset);
  const start = Array.from(preRange.toString()).length;

  const preEnd = document.createRange();
  preEnd.selectNodeContents(container);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const end = Array.from(preEnd.toString()).length;

  return { start, end };
}

interface MemoPanelProps {
  date: string | null;
  focusData: DayFocusData | null;
  isLoading: boolean;
  loadError: string | null;
  selectedVisit: VisitBlock | null;
  maxLength: number;
  onOpenLightbox: (photos: string[], startIndex: number, captions: PhotoCaption[]) => void;
  onMarkersUpdated: (
    targetDate: string,
    memoMarkers: MarkerSpan[],
    manualMarkers: ManualMarker[],
  ) => void;
  onManualMarkerAdded: (targetDate: string, marker: ManualMarker) => void;
  onManualMarkerRemoved: (targetDate: string, markerId: number) => void;
  flushRef: MutableRefObject<() => Promise<void>>;
}

export function MemoPanel({
  date,
  focusData,
  isLoading,
  loadError,
  selectedVisit,
  maxLength,
  onOpenLightbox,
  onMarkersUpdated,
  onManualMarkerAdded,
  onManualMarkerRemoved,
  flushRef,
}: MemoPanelProps) {
  const effectiveMaxLen = Math.max(1, maxLength);
  const [memoText, setMemoText] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [kittoOpen, setKittoOpen] = useState(false);
  const [insertingCounts, setInsertingCounts] = useState<Record<string, number>>({});
  const [contextMenu, setContextMenu] = useState<MarkerContextMenuState | null>(null);

  const markerViewRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const memoTextRef = useRef('');
  const activeDateRef = useRef<string | null>(focusData?.date ?? null);
  activeDateRef.current = focusData?.date ?? null;
  const memoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 日付切替・IME 変換中・リトライ時でも別日の本文へ汚染されないよう不変スナップショットで保持する。
  const pendingSaveRef = useRef<{ date: string; value: string } | null>(null);
  // 実行中の saveDayMemo を保持し、直後の同一日再オープンでも保存完了を待ってから再読込させる。
  const inFlightSaveRef = useRef<Promise<void> | null>(null);
  const suspendMemoSaveRef = useRef(false);
  const lastSaveToastAtRef = useRef(0);
  const insertTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const chipRefreshGenRef = useRef(0);

  const notifyMemoSaveError = useCallback((e: unknown) => {
    const now =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    if (now - lastSaveToastAtRef.current < MEMO_SAVE_TOAST_THROTTLE_MS) return;
    lastSaveToastAtRef.current = now;
    showToast({ title: MESSAGES.ui.memoSaveFailedTitle, body: errMessage(e), kind: 'error' });
  }, []);

  const executeMemoSave = useCallback(
    (snapshot: { date: string; value: string }): Promise<boolean> => {
      const prev = inFlightSaveRef.current ?? Promise.resolve();
      const savePromise = prev.then(async () => {
        try {
          await saveDayMemo(snapshot.date, snapshot.value);
          if (pendingSaveRef.current === snapshot) {
            pendingSaveRef.current = null;
          }
          return true;
        } catch (e) {
          notifyMemoSaveError(e);
          pendingSaveRef.current ??= snapshot;
          return false;
        }
      });
      const settled = savePromise.then(() => undefined);
      inFlightSaveRef.current = settled;
      void settled.finally(() => {
        if (inFlightSaveRef.current === settled) {
          inFlightSaveRef.current = null;
        }
      });
      return savePromise;
    },
    [notifyMemoSaveError],
  );

  const flushPendingMemo = useCallback(async () => {
    if (memoSaveTimerRef.current !== null) {
      clearTimeout(memoSaveTimerRef.current);
      memoSaveTimerRef.current = null;
    }
    const target = pendingSaveRef.current;
    if (target) {
      pendingSaveRef.current = null;
      await executeMemoSave(target);
      return;
    }
    const inFlight = inFlightSaveRef.current;
    if (inFlight !== null) {
      await inFlight;
    }
  }, [executeMemoSave]);

  flushRef.current = flushPendingMemo;

  // フォーカス対象のデータが切り替わったら編集状態と本文を同期し、離脱・切替時に未保存分を必ず flush する。
  const focusDateKey = focusData?.date ?? null;
  const focusMemoInitial = focusData?.memo ?? '';
  useEffect(() => {
    if (focusDateKey === null && focusMemoInitial === '') {
      memoTextRef.current = '';
      setMemoText('');
    } else {
      memoTextRef.current = focusMemoInitial;
      setMemoText(focusMemoInitial);
    }
    setIsEditing(false);
    setKittoOpen(false);
    setInsertingCounts({});
    setContextMenu(null);
    suspendMemoSaveRef.current = false;

    return () => {
      chipRefreshGenRef.current += 1;
      for (const timer of insertTimersRef.current) {
        clearTimeout(timer);
      }
      insertTimersRef.current.clear();
      if (memoSaveTimerRef.current !== null) {
        clearTimeout(memoSaveTimerRef.current);
        memoSaveTimerRef.current = null;
      }
      const target = pendingSaveRef.current;
      if (target) {
        pendingSaveRef.current = null;
        void executeMemoSave(target);
      }
    };
  }, [focusDateKey, focusMemoInitial, executeMemoSave]);

  // 編集モードへ切り替わったらテキストエリアへフォーカスする
  useEffect(() => {
    if (isEditing) {
      textareaRef.current?.focus();
    }
  }, [isEditing]);

  // コンテキストメニューの外側クリック・Esc で閉じる（Esc は親のフォーカス解除より先に消費する）
  useEffect(() => {
    if (!contextMenu) return;
    const ctrl = new AbortController();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        setContextMenu(null);
      }
    };
    document.addEventListener('keydown', onKeyDown, { capture: true, signal: ctrl.signal });
    const timer = setTimeout(() => {
      if (ctrl.signal.aborted) return;
      document.addEventListener(
        'click',
        () => setContextMenu(null),
        { signal: ctrl.signal },
      );
    }, 0);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [contextMenu]);

  const scheduleMemoSave = useCallback(
    (targetDate: string, value: string) => {
      if (memoSaveTimerRef.current !== null) {
        clearTimeout(memoSaveTimerRef.current);
        memoSaveTimerRef.current = null;
      }
      const snapshot = { date: targetDate, value };
      pendingSaveRef.current = snapshot;
      memoSaveTimerRef.current = setTimeout(() => {
        memoSaveTimerRef.current = null;
        if (pendingSaveRef.current !== snapshot) return;
        pendingSaveRef.current = null;
        void executeMemoSave(snapshot);
      }, 1000);
    },
    [executeMemoSave],
  );

  const segments = useMemo(
    () =>
      buildMarkerSegments(
        memoText,
        focusData?.memo_markers ?? [],
        focusData?.manual_markers ?? [],
      ),
    [focusData?.manual_markers, focusData?.memo_markers, memoText],
  );

  const visiblePhotos: PhotoEntry[] = useMemo(() => {
    if (!focusData) return [];
    if (!selectedVisit) return focusData.photos;
    return focusData.photos.filter(
      (p) => p.hour >= selectedVisit.start_hour && p.hour < selectedVisit.end_hour,
    );
  }, [focusData, selectedVisit]);

  const handleMarkerContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    setContextMenu(null);
    const markerView = markerViewRef.current;
    if (!markerView || !focusData) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !markerView.contains(sel.anchorNode)) return;

    const range = sel.getRangeAt(0);
    const offsets = getSelectionOffsets(markerView, range);
    if (offsets.start >= offsets.end) return;

    const clickedEl = (e.target instanceof Element ? e.target : null)?.closest('[data-marker-id]');
    const rawId = clickedEl instanceof HTMLElement ? clickedEl.dataset.markerId : undefined;
    const clickedMarkerId = rawId !== undefined ? Number(rawId) : null;

    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      start: offsets.start,
      end: offsets.end,
      clickedMarkerId:
        clickedMarkerId !== null && !Number.isNaN(clickedMarkerId) ? clickedMarkerId : null,
    });
  };

  const handleAddMarker = (colorKey: string) => {
    if (!contextMenu || !focusData) return;
    const { start, end } = contextMenu;
    const targetDate = focusData.date;
    setContextMenu(null);
    void (async () => {
      try {
        const id = await addManualMarker(targetDate, start, end, colorKey);
        if (focusedDate.get() !== targetDate) return;
        onManualMarkerAdded(targetDate, { id, start, end, color: colorKey });
      } catch (err) {
        showToast({
          title: MESSAGES.errors.markerAddFailed,
          body: errMessage(err),
          kind: 'error',
        });
      }
    })();
  };

  const handleRemoveMarker = (markerId: number) => {
    if (!focusData) return;
    const targetDate = focusData.date;
    setContextMenu(null);
    void (async () => {
      try {
        await removeManualMarker(markerId);
      } catch (err) {
        showToast({
          title: MESSAGES.errors.markerRemoveFailed,
          body: errMessage(err),
          kind: 'error',
        });
        return;
      }
      if (focusedDate.get() !== targetDate) return;
      onManualMarkerRemoved(targetDate, markerId);
    })();
  };

  const handleInsertChip = (chipKey: string, label: string) => {
    if (!focusData) return;
    setInsertingCounts((prev) => ({ ...prev, [chipKey]: (prev[chipKey] ?? 0) + 1 }));
    const targetDate = focusData.date;
    const timer = setTimeout(() => {
      insertTimersRef.current.delete(timer);
      setInsertingCounts((prev) => {
        const nextCount = (prev[chipKey] ?? 1) - 1;
        if (nextCount <= 0) {
          const next = { ...prev };
          delete next[chipKey];
          return next;
        }
        return { ...prev, [chipKey]: nextCount };
      });
      if (activeDateRef.current !== targetDate || focusedDate.get() !== targetDate) return;
      const current = memoTextRef.current;
      const nextVal = current ? `${current}\n${label}` : label;
      if (nextVal.length > effectiveMaxLen) return;
      memoTextRef.current = nextVal;
      setMemoText(nextVal);

      if (memoSaveTimerRef.current !== null) {
        clearTimeout(memoSaveTimerRef.current);
        memoSaveTimerRef.current = null;
      }
      const insertedSnapshot = { date: targetDate, value: nextVal };
      pendingSaveRef.current = null;
      const refreshGen = ++chipRefreshGenRef.current;

      void (async () => {
        const saved = await executeMemoSave(insertedSnapshot);
        if (!saved) return;
        try {
          const fresh = await getDayFocusData(targetDate);
          if (
            chipRefreshGenRef.current !== refreshGen ||
            focusedDate.get() !== targetDate ||
            activeDateRef.current !== targetDate
          ) {
            return;
          }
          onMarkersUpdated(targetDate, fresh.memo_markers, fresh.manual_markers);
        } catch (e) {
          notifyMemoSaveError(e);
        }
      })();
    }, 300);
    insertTimersRef.current.add(timer);
  };

  const renderBody = () => {
    if (!date) {
      return (
        <div className="memo-empty">
          {MESSAGES.ui.memoEmptyPick}
          <br />
          {MESSAGES.ui.memoEmptyHint}
        </div>
      );
    }
    if (isLoading) {
      return <div className="loading">{MESSAGES.loading}</div>;
    }
    if (loadError) {
      return (
        <div className="memo-empty">
          {MESSAGES.loadError}: {loadError}
        </div>
      );
    }
    if (!focusData) return null;

    const worlds = focusData.memokitto.filter((c) => c.category === 'world');
    const people = focusData.memokitto.filter((c) => c.category === 'person');
    const kittoTotal = worlds.length + people.length;
    const photoPaths = visiblePhotos.map((p) => p.file_path);
    const photoCaptions = visiblePhotos.map((p) =>
      buildPhotoCaption({ visits: focusData.visits, date: focusData.date }, p),
    );
    const joinPlayers = selectedVisit?.players ?? [];

    return (
      <>
        <div className="memo-date">{focusData.date_label}</div>
        <div className="memo-note-card">
          {/* biome-ignore lint/a11y/useSemanticElements: マーカー装飾付きメモの表示・範囲選択領域のため div[role=textbox] を使用し、編集時に textarea へ切り替える。 */}
          <div
            ref={markerViewRef}
            className="memo-marker-view"
            role="textbox"
            aria-multiline="true"
            aria-readonly="true"
            aria-label="メモ"
            tabIndex={0}
            style={{ display: isEditing ? 'none' : undefined }}
            onClick={(e) => {
              const sel = window.getSelection();
              if (sel && !sel.isCollapsed) return;
              if (e.target instanceof HTMLElement && e.target.classList.contains('marker-underline')) {
                return;
              }
              setIsEditing(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setIsEditing(true);
            }}
            onContextMenu={handleMarkerContextMenu}
          >
            {segments.map((seg) =>
              seg.type === 'text' ? (
                seg.text
              ) : (
                <span
                  key={seg.key}
                  className="marker-underline"
                  data-kind={seg.kind}
                  data-marker-id={seg.markerId !== undefined ? String(seg.markerId) : undefined}
                  title={seg.title || undefined}
                >
                  {seg.text}
                </span>
              ),
            )}
          </div>
          <textarea
            ref={textareaRef}
            className="memo-textarea"
            placeholder={MESSAGES.ui.memoPlaceholder}
            maxLength={effectiveMaxLen}
            value={memoText}
            style={{ display: isEditing ? undefined : 'none' }}
            onBlur={() => setIsEditing(false)}
            onCompositionStart={() => {
              suspendMemoSaveRef.current = true;
              if (memoSaveTimerRef.current !== null) {
                clearTimeout(memoSaveTimerRef.current);
                memoSaveTimerRef.current = null;
              }
            }}
            onCompositionEnd={(e) => {
              suspendMemoSaveRef.current = false;
              const val = e.currentTarget.value;
              memoTextRef.current = val;
              setMemoText(val);
              scheduleMemoSave(focusData.date, val);
            }}
            onChange={(e) => {
              const val = e.target.value;
              memoTextRef.current = val;
              setMemoText(val);
              if (suspendMemoSaveRef.current) {
                pendingSaveRef.current = { date: focusData.date, value: val };
                return;
              }
              scheduleMemoSave(focusData.date, val);
            }}
          />
          <div className="memo-counter">
            {memoText.length} / {effectiveMaxLen}
          </div>
        </div>

        {kittoTotal > 0 && (
          <div className={kittoOpen ? 'kitto-sticker-board open' : 'kitto-sticker-board'}>
            <div className="kitto-board">
              <button
                type="button"
                className="kitto-lid"
                aria-expanded={kittoOpen}
                onClick={() => setKittoOpen((prev) => !prev)}
              >
                <span className="kitto-lid-label">めもきっと</span>
                <span className="kitto-lid-count">{kittoTotal}枚</span>
                <span className="kitto-lid-arrow">▶</span>
              </button>
              <div className="kitto-inside">
                {worlds.length > 0 && (
                  <div className="kitto-section">
                    <div className="kitto-section-label">ワールド</div>
                    <div className="kitto-stickers">
                      {worlds.map((c, idx) => {
                        const chipKey = `world-${idx}-${c.label}`;
                        return (
                          <button
                            key={chipKey}
                            type="button"
                            className={
                              (insertingCounts[chipKey] ?? 0) > 0
                                ? 'kitto-sticker inserting'
                                : 'kitto-sticker'
                            }
                            data-cat="world"
                            style={{ animationDelay: `${idx * 0.05}s` }}
                            onClick={() => handleInsertChip(chipKey, c.label)}
                          >
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {people.length > 0 && (
                  <div className="kitto-section">
                    <div className="kitto-section-label">人物</div>
                    <div className="kitto-stickers">
                      {people.map((c, idx) => {
                        const chipKey = `person-${idx}-${c.label}`;
                        return (
                          <button
                            key={chipKey}
                            type="button"
                            className={
                              (insertingCounts[chipKey] ?? 0) > 0
                                ? 'kitto-sticker inserting'
                                : 'kitto-sticker'
                            }
                            data-cat="person"
                            style={{ animationDelay: `${(worlds.length + idx) * 0.05}s` }}
                            onClick={() => handleInsertChip(chipKey, c.label)}
                          >
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="memo-stats">
          <div className="memo-stat">
            <div className="lbl">滞在</div>
            <div className="val">
              <span className="num">{formatDuration(focusData.total_duration_min)}</span>
            </div>
          </div>
          <div className="memo-stat">
            <div className="lbl">人物</div>
            <div className="val">
              <span className="num">{focusData.people_count}</span>人
            </div>
          </div>
          <div className="memo-stat">
            <div className="lbl">写真</div>
            <div className="val">
              <span className="num">{focusData.photo_count}</span>枚
            </div>
          </div>
        </div>

        {joinPlayers.length > 0 && (
          <div className="join-record">
            <div className="join-record-title">Join記録</div>
            <div className="join-record-list">
              {joinPlayers.map((p) => (
                <span
                  key={p.user_id}
                  className="join-record-name"
                  data-user-id={p.user_id}
                  title={p.user_id}
                >
                  {p.name}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="memo-photos">
          <div className="lbl">
            写真 <span className="count">{visiblePhotos.length}枚</span>
          </div>
          {visiblePhotos.length > 0 && (
            <div className="photo-grid">
              {visiblePhotos.slice(0, MAX_VISIBLE_PHOTOS).map((photo, idx) => (
                <button
                  key={`${photo.file_path}-${photo.hour}`}
                  type="button"
                  className="photo-thumb"
                  aria-label={`写真 ${idx + 1}`}
                  style={{ backgroundImage: `url('${convertFileSrc(photo.file_path)}')` }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenLightbox(photoPaths, idx, photoCaptions);
                  }}
                />
              ))}
              {visiblePhotos.length > MAX_VISIBLE_PHOTOS && (
                <button
                  type="button"
                  className="photo-more"
                  aria-label={`他 ${visiblePhotos.length - MAX_VISIBLE_PHOTOS} 枚の写真を表示`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenLightbox(photoPaths, MAX_VISIBLE_PHOTOS, photoCaptions);
                  }}
                >
                  +{visiblePhotos.length - MAX_VISIBLE_PHOTOS}
                </button>
              )}
            </div>
          )}
        </div>

        {contextMenu &&
          createPortal(
            <div
              className="marker-context-menu"
              role="menu"
              style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            >
              {MARKER_COLORS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="menuitem"
                  className="marker-menu-item"
                  data-color={c.key}
                  onClick={() => handleAddMarker(c.key)}
                >
                  {c.label}
                </button>
              ))}
              {contextMenu.clickedMarkerId !== null && (
                <>
                  <div className="marker-menu-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="marker-menu-item remove"
                    onClick={() => {
                      if (contextMenu.clickedMarkerId !== null) {
                        handleRemoveMarker(contextMenu.clickedMarkerId);
                      }
                    }}
                  >
                    マーカーを消す
                  </button>
                </>
              )}
            </div>,
            document.body,
          )}
      </>
    );
  };

  return (
    <div className="memo-paper">
      <div className="memo-inner">{renderBody()}</div>
    </div>
  );
}

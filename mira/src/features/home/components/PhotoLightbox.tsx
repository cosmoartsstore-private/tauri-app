import { convertFileSrc } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { inertBackground, trapFocus } from '@/lib/focusTrap';
import { MESSAGES } from '@/messages/ja';
import type { PhotoEntry, VisitBlock } from '@/types/mira';
import { formatHourMinute } from '@/utils/datetime';

// ライトボックス下部キャプション (meta = "APR 21 · TUE · 00:26 — 04:57" / title = world_name)
export interface PhotoCaption {
  meta: string;
  title: string;
}

const MONTH_ABBR_EN = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];
const WEEKDAY_ABBR_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

// 写真の hour に該当する visit を引き、Spotlight キャプション (meta + title) を組み立てる。
export function buildPhotoCaption(
  ctx: { visits: VisitBlock[]; date: string },
  photo: PhotoEntry,
): PhotoCaption {
  const [y, m, d] = ctx.date.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const month = MONTH_ABBR_EN[m - 1] ?? '';
  const day = String(d).padStart(2, '0');
  const weekday = WEEKDAY_ABBR_EN[dateObj.getDay()] ?? '';
  const visit = ctx.visits.find((v) => photo.hour >= v.start_hour && photo.hour < v.end_hour);
  if (!visit) {
    return { meta: `${month} ${day} · ${weekday}`, title: '' };
  }
  const range = `${formatHourMinute(visit.start_hour)} — ${formatHourMinute(visit.end_hour)}`;
  return { meta: `${month} ${day} · ${weekday} · ${range}`, title: visit.world_name };
}

interface PhotoLightboxProps {
  photos: string[];
  startIndex: number;
  captions?: PhotoCaption[];
  onClose: () => void;
}

// 写真の全画面ビューア。前後ナビ・キーボード操作・Esc/オーバーレイクリックで閉じる。
export function PhotoLightbox({ photos, startIndex, captions, onClose }: PhotoLightboxProps) {
  const [current, setCurrent] = useState(startIndex);
  const [visible, setVisible] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const closedRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trapRef = useRef<{ release: () => void } | null>(null);
  const inertRef = useRef<{ release: () => void } | null>(null);
  const backdropPressedRef = useRef(false);
  const photosLengthRef = useRef(photos.length);
  photosLengthRef.current = photos.length;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const close = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    setVisible(false);
    trapRef.current?.release();
    trapRef.current = null;
    inertRef.current?.release();
    inertRef.current = null;
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      imgRef.current?.removeAttribute('src');
      onCloseRef.current();
    }, 300);
  }, []);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (overlay) {
      inertRef.current = inertBackground([overlay]);
      trapRef.current = trapFocus(overlay, closeBtnRef.current ?? undefined);
    }
    const rafId = requestAnimationFrame(() => setVisible(true));
    const keyHandler = (e: KeyboardEvent) => {
      if (closedRef.current) return;
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        close();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.stopImmediatePropagation();
        setCurrent((prev) => (prev > 0 ? prev - 1 : prev));
        return;
      }
      if (e.key === 'ArrowRight') {
        e.stopImmediatePropagation();
        setCurrent((prev) => (prev < photosLengthRef.current - 1 ? prev + 1 : prev));
      }
    };
    document.addEventListener('keydown', keyHandler, true);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', keyHandler, true);
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      trapRef.current?.release();
      trapRef.current = null;
      inertRef.current?.release();
      inertRef.current = null;
    };
  }, [close]);

  const photoPath = photos[current] ?? '';
  const caption = captions?.[current];
  const hasCaption = Boolean(caption && (caption.meta || caption.title));

  return createPortal(
    <div
      ref={overlayRef}
      className={visible ? 'lightbox-overlay visible' : 'lightbox-overlay'}
      role="dialog"
      aria-modal="true"
      aria-label="写真ビュー"
      onMouseDown={(e) => {
        backdropPressedRef.current = e.button === 0 && e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (backdropPressedRef.current && e.button === 0 && e.target === e.currentTarget) close();
        backdropPressedRef.current = false;
      }}
    >
      <div className="lightbox-light" aria-hidden="true" />
      <div className="lightbox-grain" aria-hidden="true" />
      <figure className="lightbox-photo-frame">
        <img ref={imgRef} className="lightbox-img" alt="" src={convertFileSrc(photoPath)} />
      </figure>
      {hasCaption && (
        <div className="lightbox-caption">
          <div className="lightbox-caption-meta">{caption?.meta ?? ''}</div>
          <div className="lightbox-caption-title">{caption?.title ?? ''}</div>
        </div>
      )}
      <div className="lightbox-logo" aria-hidden="true">
        <span className="lightbox-logo-mark">✦</span>Mira
      </div>
      <button
        ref={closeBtnRef}
        type="button"
        className="lightbox-close"
        aria-label={MESSAGES.ui.actionClose}
        onClick={close}
      >
        ✕
      </button>
      {current > 0 && (
        <button
          type="button"
          className="lightbox-nav prev"
          aria-label="前の写真"
          onClick={(e) => {
            e.stopPropagation();
            setCurrent((prev) => Math.max(0, prev - 1));
          }}
        >
          ‹
        </button>
      )}
      {current < photos.length - 1 && (
        <button
          type="button"
          className="lightbox-nav next"
          aria-label="次の写真"
          onClick={(e) => {
            e.stopPropagation();
            setCurrent((prev) => Math.min(photos.length - 1, prev + 1));
          }}
        >
          ›
        </button>
      )}
      <div className="lightbox-counter">
        {current + 1} / {photos.length}
      </div>
    </div>,
    document.body,
  );
}

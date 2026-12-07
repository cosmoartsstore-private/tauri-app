// 汎用トースト UI ヘルパー。リマインダー用トーストと同じ CSS を共有しつつ、
// アイコンと表示時間を切り替えて成功 / 失敗 / 警告 / 情報通知に使う。

import { MESSAGES } from '@/messages/ja';
import { escapeHtml } from '@/utils/html';

export type ToastKind = 'success' | 'error' | 'warn' | 'info';

export interface ToastOptions {
  title: string;
  body?: string;
  kind?: ToastKind;
  /** ミリ秒。既定は kind 別 (success/info=3000, warn/error=5000)。0 で自動消滅無効。 */
  durationMs?: number;
}

const ICONS: Record<ToastKind, string> = {
  success: '&#x2714;',
  error: '&#x26A0;',
  warn: '&#x26A0;',
  info: '&#x2139;',
};

const DEFAULT_DURATION: Record<ToastKind, number> = {
  success: 3000,
  info: 3000,
  warn: 5000,
  error: 5000,
};

// 通知系トーストを画面右上に表示する。既存の .app-toast は置き換える。
export function showToast(opts: ToastOptions): void {
  document.querySelector('.app-toast')?.remove();

  const kind: ToastKind = opts.kind ?? 'info';
  const toast = document.createElement('div');
  toast.className = `reminder-toast app-toast app-toast-${kind}`;
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  toast.setAttribute('aria-live', kind === 'warn' || kind === 'error' ? 'assertive' : 'polite');
  toast.setAttribute('aria-atomic', 'true');
  toast.innerHTML = `
    <div class="reminder-toast-icon">${ICONS[kind]}</div>
    <div class="reminder-toast-body">
      <div class="reminder-toast-title">${escapeHtml(opts.title)}</div>
      ${opts.body ? `<div class="reminder-toast-sub">${escapeHtml(opts.body)}</div>` : ''}
    </div>
    <button type="button" class="reminder-toast-close" aria-label="${MESSAGES.ui.actionClose}">&times;</button>
  `;

  let autoTimer: ReturnType<typeof setTimeout> | null = null;
  const dismiss = () => {
    if (autoTimer !== null) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
    toast.classList.remove('visible');
    setTimeout(() => toast.remove(), 400);
  };

  toast.querySelector('.reminder-toast-close')?.addEventListener('click', (e) => {
    e.stopPropagation();
    dismiss();
  });

  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));

  const duration = opts.durationMs ?? DEFAULT_DURATION[kind];
  if (duration > 0) {
    autoTimer = setTimeout(dismiss, duration);
  }
}

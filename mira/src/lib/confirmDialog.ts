// 標準 `window.confirm` の代替。Tauri WebView2 でブロッキング系 dialog API が
// 抑制されることがあるため、自前のオーバーレイ + ボタンで Promise<boolean> を返す。
// Esc / オーバーレイクリック: キャンセル、Enter: キャンセルボタン以外にフォーカス時のみ OK。
// ボタン左右順は secondary (左) → primary (右) に統一し、OK は .confirm-ok クラスで primary 色を当てる。

import { MESSAGES } from '@/messages/ja';
import { inertBackground, trapFocus } from './focusTrap';

export function confirmDialog(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'mira-confirm-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', MESSAGES.ui.confirmDialogLabel);
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(0,0,0,0.45);z-index:9999;display:flex;align-items:center;justify-content:center;';

    const card = document.createElement('div');
    card.className = 'mira-confirm-card';
    card.style.cssText =
      'background:#fff;color:#222;padding:20px 24px;border-radius:8px;max-width:360px;box-shadow:0 8px 32px rgba(0,0,0,0.25);font-family:inherit;';

    const msg = document.createElement('div');
    msg.className = 'mira-confirm-msg';
    msg.style.cssText = 'margin-bottom:16px;line-height:1.5;';
    msg.textContent = message;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'toggle-btn confirm-cancel';
    cancelBtn.textContent = MESSAGES.ui.actionCancel;

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'toggle-btn on confirm-ok';
    okBtn.textContent = MESSAGES.ui.actionOk;

    let trapHandle: { release: () => void } | null = null;
    let inertHandle: { release: () => void } | null = null;

    // 背面 inert 解除や二重ダイアログ防止のため、resolve 前に同期的に DOM 撤去を完了する。
    const cleanup = (ans: boolean): void => {
      trapHandle?.release();
      trapHandle = null;
      inertHandle?.release();
      inertHandle = null;
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      resolve(ans);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup(false);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        cleanup(document.activeElement !== cancelBtn);
      }
    };

    cancelBtn.addEventListener('click', () => cleanup(false));
    okBtn.addEventListener('click', () => cleanup(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) cleanup(false);
    });
    document.addEventListener('keydown', onKey);

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    card.appendChild(msg);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    // overlay 表示中は背景を inert 化し、トラップは overlay 内に閉じ込める。
    inertHandle = inertBackground([overlay]);
    trapHandle = trapFocus(overlay, okBtn);
  });
}

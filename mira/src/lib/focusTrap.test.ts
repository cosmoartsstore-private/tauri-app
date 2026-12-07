// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inertBackground, trapFocus } from './focusTrap';

function markVisible(el: HTMLElement): void {
  Object.defineProperty(el, 'offsetParent', {
    configurable: true,
    get: () => document.body,
  });
}

function dispatchTab(shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  document.dispatchEvent(event);
  return event;
}

describe('inertBackground', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('除外対象と既存 inert を避けて body 直下要素へ inert / aria-hidden を付与し release で復元する', () => {
    const app = document.createElement('div');
    app.id = 'app';
    const existingInert = document.createElement('div');
    existingInert.setAttribute('inert', '');
    existingInert.setAttribute('aria-hidden', 'true');
    const overlay = document.createElement('div');
    overlay.id = 'overlay';

    document.body.append(app, existingInert, overlay);

    const handle = inertBackground([overlay]);

    expect(app.hasAttribute('inert')).toBe(true);
    expect(app.getAttribute('aria-hidden')).toBe('true');
    expect(overlay.hasAttribute('inert')).toBe(false);
    expect(overlay.hasAttribute('aria-hidden')).toBe(false);
    expect(existingInert.hasAttribute('inert')).toBe(true);

    handle.release();

    expect(app.hasAttribute('inert')).toBe(false);
    expect(app.hasAttribute('aria-hidden')).toBe(false);
    // 元から inert だった要素には触れない
    expect(existingInert.hasAttribute('inert')).toBe(true);
    expect(existingInert.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('trapFocus', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('Tab / Shift+Tab で可視フォーカス可能要素を循環させ release で元のフォーカスへ戻す', () => {
    const trigger = document.createElement('button');
    trigger.textContent = '開く';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const modal = document.createElement('div');
    const first = document.createElement('button');
    const disabled = document.createElement('button');
    disabled.disabled = true;
    const hidden = document.createElement('button');
    const middle = document.createElement('input');
    const last = document.createElement('a');
    last.href = '#end';

    markVisible(first);
    markVisible(disabled);
    // hidden は offsetParent === null のままにして非表示扱いにする
    markVisible(middle);
    markVisible(last);

    modal.append(first, disabled, hidden, middle, last);
    document.body.appendChild(modal);

    const handle = trapFocus(modal);

    // 初期フォーカスは最初の可視フォーカス可能要素
    expect(document.activeElement).toBe(first);

    // 先頭で Shift+Tab -> 末尾へ折り返す
    const wrapBack = dispatchTab(true);
    expect(wrapBack.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    // 末尾で Tab -> 先頭へ折り返す
    const wrapForward = dispatchTab(false);
    expect(wrapForward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    // 中間要素では既定動作を妨げない
    middle.focus();
    const midTab = dispatchTab(false);
    expect(midTab.defaultPrevented).toBe(false);

    // コンテナ外にフォーカスがある状態での Tab -> 先頭へ戻す
    trigger.focus();
    const outsideTab = dispatchTab(false);
    expect(outsideTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    // release で元のトリガーへフォーカス復元し、以降は Tab を奪わない
    handle.release();
    expect(document.activeElement).toBe(trigger);
    const afterRelease = dispatchTab(false);
    expect(afterRelease.defaultPrevented).toBe(false);
  });

  it('initialFocus 指定時はその要素を初期フォーカスにする', () => {
    const modal = document.createElement('div');
    const first = document.createElement('button');
    const preferred = document.createElement('input');
    markVisible(first);
    markVisible(preferred);
    modal.append(first, preferred);
    document.body.appendChild(modal);

    const handle = trapFocus(modal, preferred);
    expect(document.activeElement).toBe(preferred);
    handle.release();
  });

  it('フォーカス可能要素が無いコンテナでは Tab の既定動作を抑止する', () => {
    const emptyModal = document.createElement('div');
    emptyModal.textContent = '読み込み中';
    document.body.appendChild(emptyModal);

    const handle = trapFocus(emptyModal);
    const tabEvent = dispatchTab(false);
    expect(tabEvent.defaultPrevented).toBe(true);
    handle.release();
  });
});

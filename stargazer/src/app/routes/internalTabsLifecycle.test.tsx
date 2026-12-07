// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createContext, useContext, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPendingPageCommits, registerPendingPageCommit } from '@/lib/pageCommitRegistry';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { PageType } from './appNavigation';
import { InternalManagementPage } from './InternalManagementPage';

const boundary = vi.hoisted(() => ({
  initial: 'cast' as PageType,
  child: vi.fn(),
  release: vi.fn(),
}));
const FixtureContext = createContext<{
  activePage: PageType;
  setActivePage: (page: PageType) => void;
} | null>(null);
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const value = useContext(FixtureContext);
    if (value === null) throw new Error('内部管理fixtureのContextがありません');
    return value;
  },
}));
// 子画面の契約は各業務画面のsuiteで確認し、このsuiteはrouting・確定待機・busy伝播を確認する。
function Child({
  name,
  props,
}: {
  name: string;
  props: { onBusyChange?: (busy: boolean) => void };
}) {
  boundary.child(name, props);
  useEffect(
    () => () => {
      boundary.release(name);
    },
    [name],
  );
  return (
    <div data-testid="child">
      {name}
      <button type="button" onClick={() => props.onBusyChange?.(true)}>処理開始</button>
      <button type="button" onClick={() => props.onBusyChange?.(false)}>処理終了</button>
    </div>
  );
}
vi.mock('@/features/cast-management/components/CastManagementPage', () => ({
  CastManagementPage: (props: { onBusyChange?: (busy: boolean) => void }) => (
    <Child name="cast" props={props} />
  ),
}));
vi.mock('@/features/ng-management/components/NgUserManagementPage', () => ({
  NgUserManagementPage: (props: { onBusyChange?: (busy: boolean) => void }) => (
    <Child name="ngManagement" props={props} />
  ),
}));
vi.mock('@/features/tweet/components/TweetPage', () => ({
  TweetPage: (props: object) => <Child name="tweet" props={props} />,
}));
vi.mock('@/features/attendance/components/AttendancePage', () => ({
  AttendancePage: (props: object) => <Child name="attendance" props={props} />,
}));
function Harness({
  onBusyChange,
}: {
  onBusyChange?: (busy: boolean) => void;
}) {
  const [activePage, setActivePage] = useState(boundary.initial);
  return (
    <FixtureContext.Provider value={{ activePage, setActivePage }}>
      <InternalManagementPage
        initialSelectedCastId={7}
        initialNgTab="caution"
        onBusyChange={onBusyChange}
      />
    </FixtureContext.Provider>
  );
}
const tabs = ['cast', 'ngManagement', 'tweet', 'attendance'] as const;
function tab(id: (typeof tabs)[number]) {
  return screen.getByRole('tab', { name: expectedMessage(`InternalManagementPage.${id}Tab`) });
}
async function settle() {
  await act(async () => {});
}
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let restoreDom = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  boundary.initial = 'cast';
  restoreDom = installDomInteractionBoundary();
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
});

describe('内部管理tabのrouting・画面確定・busy伝播', () => {
  it.each(tabs)('%sの初期選択は対応する子画面だけを生成する', (id) => {
    boundary.initial = id;
    render(<Harness />);
    expect(screen.getByTestId('child').textContent).toContain(id);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(`internal-tab-${id}`);
    expect(tab(id).getAttribute('aria-selected')).toBe('true');
    expect(tab(id).tabIndex).toBe(0);
    const args = boundary.child.mock.calls[0];
    expect(args[0]).toBe(id);
    if (id === 'cast') expect(args[1]).toMatchObject({ initialSelectedCastId: 7 });
    if (id === 'ngManagement') expect(args[1]).toMatchObject({ initialTab: 'caution' });
  });

  it('内部管理外のactivePageはcastへ正規化し、同じtabの選択では確定を要求しない', async () => {
    boundary.initial = 'lottery';
    const commit = vi.fn().mockResolvedValue(true);
    const unregister = registerPendingPageCommit(commit);
    try {
      render(<Harness />);
      fireEvent.click(tab('cast'));
      await settle();
      expect(commit).not.toHaveBeenCalled();
      expect(screen.getByTestId('child').textContent).toContain('cast');
    } finally {
      unregister();
    }
  });

  it('tab変更は確定完了を待ち、移動先へfocusして旧画面を解除する', async () => {
    const pending = deferred<boolean>();
    const commit = vi.fn(() => pending.promise);
    const unregister = registerPendingPageCommit(commit);
    try {
      render(<Harness />);
      expect(fireEvent.mouseDown(tab('tweet'))).toBe(false);
      fireEvent.click(tab('tweet'));
      await settle();
      expect(screen.getByTestId('child').textContent).toContain('cast');
      expect(commit).toHaveBeenCalledOnce();
      await act(async () => {
        pending.resolve(true);
      });
      expect(screen.getByTestId('child').textContent).toContain('tweet');
      expect(document.activeElement).toBe(tab('tweet'));
      expect(boundary.release).toHaveBeenCalledExactlyOnceWith('cast');
    } finally {
      pending.resolve(true);
      unregister();
    }
  });

  it('確定失敗では元のtabとfocusを維持し、キーボード循環移動を接続する', async () => {
    const unregister = registerPendingPageCommit(async () => false);
    try {
      render(<Harness />);
      tab('cast').focus();
      fireEvent.click(tab('attendance'));
      await settle();
      expect(tab('cast').getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tab('cast'));
    } finally {
      unregister();
    }
    expect(fireEvent.keyDown(tab('cast'), { key: 'ArrowLeft' })).toBe(false);
    await settle();
    expect(tab('attendance').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('attendance'));
  });

  it('子画面busyは全tabとkey操作を止め、完了後に移動を許可する', async () => {
    const busy = vi.fn();
    render(<Harness onBusyChange={busy} />);
    fireEvent.click(screen.getByRole('button', { name: '処理開始' }));
    for (const id of tabs) expect(tab(id)).toHaveProperty('disabled', true);
    expect(fireEvent.mouseDown(tab('tweet'))).toBe(true);
    fireEvent.click(tab('tweet'));
    fireEvent.keyDown(tab('cast'), { key: 'End' });
    await settle();
    expect(tab('cast').getAttribute('aria-selected')).toBe('true');
    expect(busy.mock.calls).toEqual([[false], [true]]);
    fireEvent.click(screen.getByRole('button', { name: '処理終了' }));
    fireEvent.click(tab('ngManagement'));
    await settle();
    expect(tab('ngManagement').getAttribute('aria-selected')).toBe('true');
    expect(busy).toHaveBeenLastCalledWith(false);
  });

  it('画面破棄では親busyを解除し、未登録commitを残さない', async () => {
    const busy = vi.fn();
    const view = render(<Harness onBusyChange={busy} />);
    fireEvent.click(screen.getByRole('button', { name: '処理開始' }));
    view.unmount();
    expect(busy.mock.calls).toEqual([[false], [true], [false]]);
    expect(boundary.release).toHaveBeenCalledExactlyOnceWith('cast');
    expect(await flushPendingPageCommits()).toBe(true);
  });
});

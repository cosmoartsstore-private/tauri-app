// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueEventWrite } from '@/lib/db/repositories/commandContext';
import { flushPendingPageCommits } from '@/lib/pageCommitRegistry';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import { TweetPage } from './TweetPage';

const boundary = vi.hoisted(() => ({
  event: 'event' as string | null,
  generation: 1,
  get: vi.fn(),
  set: vi.fn(),
  clipboard: vi.fn(),
}));
const page = vi.hoisted(() => ({
  event: 'event' as string | null,
  casts: [
    { id: 1, name: '出席者', is_present: true },
    { id: 2, name: '欠席者', is_present: false },
  ],
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentEventConnectionGeneration: () => boundary.generation,
}));
vi.mock('@/lib/db/repositories/settingsRepository', () => ({ getSetting: boundary.get, setSetting: boundary.set }));
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => ({ currentEventName: page.event, casts: page.casts }),
}));

let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  boundary.event = 'event';
  boundary.generation = 1;
  page.event = 'event';
  page.casts = [
    { id: 1, name: '出席者', is_present: true },
    { id: 2, name: '欠席者', is_present: false },
  ];
  boundary.get.mockResolvedValue('参加: {casts}／{event_name}');
  boundary.set.mockResolvedValue(undefined);
  boundary.clipboard.mockResolvedValue(undefined);
  restoreDom = installDomInteractionBoundary();
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: boundary.clipboard } });
});
afterEach(() => {
  cleanup();
  restoreDom();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function settle() {
  await act(async () => {});
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
const editor = () =>
  screen.getByLabelText(expectedMessage('TweetPage.editorHeading')) as HTMLTextAreaElement;

describe('投稿画面の編集・保存・clipboard・世代境界', () => {
  it('出席キャストだけでプレビューを生成し、コピー通知を更新して期限後に戻す', async () => {
    render(<TweetPage />);
    await settle();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: expectedMessage('TweetPage.copyToClipboard') }),
      );
    });
    expect(boundary.clipboard).toHaveBeenCalledExactlyOnceWith('参加: 出席者／event');
    expect(
      screen.getByRole('button', { name: expectedMessage('TweetPage.copyComplete') }),
    ).toBeDefined();
    await advance(2000);
    expect(
      screen.getByRole('button', { name: expectedMessage('TweetPage.copyToClipboard') }),
    ).toBeDefined();
  });

  it('連続入力の300msデバウンス・最大500文字制限・置換項目・blur・resetと画面破棄時timer解除を接続する', async () => {
    const { unmount } = render(<TweetPage />);
    await settle();
    fireEvent.change(editor(), { target: { value: 'a'.repeat(520) } });
    await advance(299);
    expect(boundary.set).not.toHaveBeenCalled();
    expect(editor().value).toHaveLength(500);
    await advance(1);
    expect(boundary.set).toHaveBeenCalledExactlyOnceWith('tweet_template', 'a'.repeat(500));

    fireEvent.change(editor(), { target: { value: '本文:' } });
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('TweetPage.insertCastsAriaLabel') }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('TweetPage.insertEventNameAriaLabel') }),
    );
    await act(async () => {
      fireEvent.blur(editor());
    });
    expect(boundary.set).toHaveBeenLastCalledWith('tweet_template', '本文:{casts}{event_name}');

    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('TweetPage.resetTemplate') }),
    );
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
    expect(boundary.set).toHaveBeenLastCalledWith(
      'tweet_template',
      expectedMessage('tweetTemplate.defaultTemplate'),
    );

    boundary.set.mockClear();
    fireEvent.change(editor(), { target: { value: '破棄前の未確定' } });
    unmount();
    await advance(300);
    expect(boundary.set).not.toHaveBeenCalled();
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
  });

  it('clipboard失敗をdialogで通知し、閉じても本文を維持する', async () => {
    boundary.clipboard.mockRejectedValueOnce(new Error('clipboard拒否'));
    render(<TweetPage />);
    await settle();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: expectedMessage('TweetPage.copyToClipboard') }),
      );
    });
    expect(screen.getByText(expectedMessage('TweetPage.copyFailed'))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.close') }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(editor().value).toBe('参加: {casts}／{event_name}');
  });

  it('未選択・出席者なし・280文字超過の表示を現在の入力から切り替える', async () => {
    page.event = null;
    page.casts = [];
    const { rerender } = render(<TweetPage />);
    await settle();
    expect(screen.getByText(expectedMessage('TweetPage.noAttendingCasts'))).toBeDefined();
    expect(editor().disabled).toBe(true);
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
    expect(boundary.set).not.toHaveBeenCalled();

    page.event = 'event';
    rerender(<TweetPage />);
    await settle();
    fireEvent.change(editor(), { target: { value: 'a'.repeat(281) } });
    expect(
      screen.getByText(expectedMessage('TweetPage.characterCountOverLimit', { count: 281 })),
    ).toBeDefined();
  });

  it('読込失敗・保存失敗の復元・復元不能・別イベント切替後の旧読込無視を正しく扱う', async () => {
    boundary.get.mockRejectedValueOnce(new Error('読込不能'));
    const failed = render(<TweetPage />);
    await settle();
    expect(screen.getByText(expectedMessage('TweetPage.loadFailed'))).toBeDefined();
    expect(editor().disabled).toBe(true);
    failed.unmount();

    const slowLoad = deferred<string>();
    boundary.get.mockReturnValueOnce(slowLoad.promise);
    const { rerender } = render(<TweetPage />);
    await settle();
    boundary.event = 'other';
    page.event = 'other';
    boundary.generation += 1;
    boundary.get.mockResolvedValue('新イベント本文');
    rerender(<TweetPage />);
    await settle();
    await act(async () => {
      slowLoad.resolve('旧イベント本文');
    });
    expect(editor().value).toBe('新イベント本文');

    boundary.set.mockRejectedValueOnce(new Error('保存不能'));
    boundary.get.mockResolvedValueOnce('復元した本文');
    fireEvent.change(editor(), { target: { value: '未保存' } });
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(false);
    });
    expect(editor().value).toBe('復元した本文');
    expect(screen.getByText(expectedMessage('TweetPage.saveFailedRestored'))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.close') }));

    boundary.set.mockRejectedValueOnce(new Error('保存不能'));
    boundary.get.mockRejectedValueOnce(new Error('復元不能'));
    fireEvent.change(editor(), { target: { value: '再未保存' } });
    await advance(300);
    expect(screen.getByText(expectedMessage('TweetPage.saveFailedReloadRequired'))).toBeDefined();
    expect(editor().value).toBe('再未保存');
  });

  it.each(['failure', 'changed-context'] as const)(
    '先行書込みの%sは画面遷移を成功扱いしない',
    async (outcome) => {
      render(<TweetPage />);
      await settle();
      const pending = deferred<void>();
      const write = enqueueEventWrite('event', () => pending.promise);
      void write.catch(() => {});
      await settle();
      let commit = Promise.resolve(true);
      act(() => {
        commit = flushPendingPageCommits();
      });
      await settle();
      await act(async () => {
        if (outcome === 'failure') pending.reject(new Error('先行保存失敗'));
        else {
          boundary.generation += 1;
          pending.resolve();
        }
        expect(await commit).toBe(false);
      });
    },
  );
});

// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeEvent, closeSession, openEvent, openSession } from '@/lib/db/database';
import { initializeApp } from '@/lib/db/initializer';
import { enqueueEventWrite } from '@/lib/db/repositories/commandContext';
import {
  createImportSession,
  deleteEvent,
  discardSession,
  renameEvent,
} from '@/lib/db/repositories/eventRepository';
import { createSessionFromSavedLotteryForLifecycle } from '@/lib/db/repositories/lotteryRepository';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import { useEventLifecycleState } from './useEventLifecycleState';

const db = vi.hoisted(() => ({
  event: null as string | null,
  session: null as string | null,
  generation: 0,
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => db.event,
  getCurrentSessionTimestamp: () => db.session,
  getCurrentConnectionGeneration: () => db.generation,
  getCurrentEventConnectionGeneration: () => db.generation,
  openEvent: vi.fn(),
  openSession: vi.fn(),
  closeEvent: vi.fn(),
  closeSession: vi.fn(),
}));
vi.mock('@/lib/db/initializer', async (load) => ({
  ...(await load<typeof import('@/lib/db/initializer')>()),
  initializeApp: vi.fn(),
}));
vi.mock('@/lib/db/repositories/eventRepository', () => ({
  createImportSession: vi.fn(),
  discardSession: vi.fn(),
  renameEvent: vi.fn(),
  deleteEvent: vi.fn(),
}));
vi.mock('@/lib/db/repositories/lotteryRepository', () => ({
  createSessionFromSavedLotteryForLifecycle: vi.fn(),
}));
beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  db.event = null;
  db.session = null;
  db.generation = 0;
  vi.mocked(initializeApp).mockResolvedValue({
    events: ['event', 'other'],
    lastUsedEvent: 'event',
    startupSessionCleanupError: null,
    deviceSettingsError: null,
  });
  vi.mocked(openEvent).mockImplementation(async (name) => {
    db.event = name;
    db.session = null;
    db.generation += 1;
  });
  vi.mocked(openSession).mockImplementation(async (timestamp) => {
    db.session = timestamp;
    db.generation += 1;
  });
  vi.mocked(closeEvent).mockImplementation(async () => {
    db.event = null;
    db.session = null;
    db.generation += 1;
  });
  vi.mocked(closeSession).mockImplementation(async () => {
    db.session = null;
    db.generation += 1;
  });
  vi.mocked(createImportSession).mockResolvedValue('new-session');
  vi.mocked(createSessionFromSavedLotteryForLifecycle).mockResolvedValue('saved-session');
  vi.mocked(discardSession).mockResolvedValue(undefined);
  vi.mocked(renameEvent).mockResolvedValue(undefined);
  vi.mocked(deleteEvent).mockResolvedValue(undefined);
});
afterEach(cleanup);

const users: UserBean[] = [
  {
    id: 1,
    name: '応募者',
    x_id: 'alice',
    casts: ['キャスト'],
    cast_ids: [1],
    preference_mode: 'ranked',
    raw_extra: [],
  },
];
const casts: CastBean[] = [{ id: 1, name: 'キャスト', is_present: true }];
const savedTarget = { savedResultId: 1 };
function deferred() {
  let resolve: () => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function renderLifecycle() {
  const actions = {
    beginSessionUiMutation: vi.fn().mockReturnValue(1),
    clearSessionWorkflowState: vi.fn(),
    resetMatching: vi.fn(),
  };
  const hook = renderHook(
    () => {
      const [currentCasts, setCasts] = useState<CastBean[]>([]);
      const [applicants, setApplicants] = useState<UserBean[]>([]);
      return {
        lifecycle: useEventLifecycleState({ ...actions, setCasts, setApplicants }),
        casts: currentCasts,
        applicants,
        setCasts,
      };
    },
    { wrapper: StrictMode },
  );
  await waitFor(() => expect(hook.result.current.lifecycle.isDbReady).toBe(true));
  return { ...hook, actions };
}
async function seedSession(hook: Awaited<ReturnType<typeof renderLifecycle>>) {
  await act(async () => {
    await hook.result.current.lifecycle.startNewImportSession(users);
  });
  act(() => {
    hook.result.current.setCasts(casts);
  });
}

describe('イベントと作業セッションの接続順序', () => {
  it('StrictModeでも初期化は1回だけ行い、最終イベントだけをセッションなしで復元する', async () => {
    const { result } = await renderLifecycle();
    expect(initializeApp).toHaveBeenCalledTimes(1);
    expect(openEvent).toHaveBeenCalledExactlyOnceWith('event');
    expect(openSession).not.toHaveBeenCalled();
    expect(result.current.lifecycle.currentEventName).toBe('event');
    expect(result.current.lifecycle.currentSessionTimestamp).toBeNull();
    expect(result.current.lifecycle.events).toEqual(['event', 'other']);
    expect(window.localStorage.getItem('stargazer:lastLocation')).toBe(
      JSON.stringify({ eventName: 'event' }),
    );
  });

  it.each(['cleanup', 'initialize', 'restore'] as const)(
    '起動時の%s失敗を利用者へ通知し、起動完了状態へ進む',
    async (reason) => {
      if (reason === 'cleanup')
        vi.mocked(initializeApp).mockResolvedValue({
          events: ['event'],
          lastUsedEvent: null,
          startupSessionCleanupError: '旧sessionを破棄できません',
          deviceSettingsError: null,
        });
      if (reason === 'initialize')
        vi.mocked(initializeApp).mockRejectedValue(new Error('読込不能'));
      if (reason === 'restore') vi.mocked(openEvent).mockRejectedValueOnce(new Error('復元不能'));
      const { result } = await renderLifecycle();
      expect(result.current.lifecycle.initializationError).toBe(
        reason === 'cleanup'
          ? '旧sessionを破棄できません'
          : expectedMessage(
              `AppContext.${reason === 'initialize' ? 'initializationFailed' : 'lastEventRestoreFailed'}`,
            ),
      );
      expect(result.current.lifecycle.currentEventName).toBeNull();
      expect(result.current.lifecycle.currentSessionTimestamp).toBeNull();
    },
  );

  it('新規取込は応募者保存後にsessionを開き、保存済み結果への再書込みを拒否する', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    expect(createImportSession).toHaveBeenCalledExactlyOnceWith('event', users);
    expect(openSession).toHaveBeenCalledExactlyOnceWith('new-session');
    expect(vi.mocked(createImportSession).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(openSession).mock.invocationCallOrder[0],
    );
    expect(hook.result.current.applicants).toEqual(users);
    expect(hook.result.current.lifecycle.currentSessionTimestamp).toBe('new-session');
    expect(hook.result.current.lifecycle.sessionReloadGeneration).toBe(1);
    await expect(hook.result.current.lifecycle.ensureWritableSession()).resolves.toBeUndefined();
    act(() => {
      hook.result.current.lifecycle.markCurrentSessionResultSaved();
    });
    expect(hook.result.current.lifecycle.hasSavedSessionResult).toBe(true);
    expect(() => hook.result.current.lifecycle.markCurrentSessionResultSaved()).toThrow(
      expectedMessage('AppContext.sessionResultAlreadySaved'),
    );
    await expect(hook.result.current.lifecycle.ensureWritableSession()).rejects.toThrow(
      expectedMessage('AppContext.sessionResultAlreadySaved'),
    );
    await expect(hook.result.current.lifecycle.startNewImportSession(users)).rejects.toThrow(
      expectedMessage('AppContext.sessionAlreadyOpen'),
    );
    expect(createImportSession).toHaveBeenCalledTimes(1);
  });

  it('イベントとsessionがない状態では取込・保存・結果確定を拒否する', async () => {
    const { result } = await renderLifecycle();
    await expect(result.current.lifecycle.ensureWritableSession()).rejects.toThrow(
      expectedMessage('AppContext.sessionRequired'),
    );
    expect(() => result.current.lifecycle.markCurrentSessionResultSaved()).toThrow(
      expectedMessage('database.sessionNotOpen'),
    );
    db.event = null;
    await expect(result.current.lifecycle.ensureWritableSession()).rejects.toThrow(
      expectedMessage('AppContext.eventRequired'),
    );
    await expect(result.current.lifecycle.startNewImportSession(users)).rejects.toThrow(
      expectedMessage('AppContext.eventRequired'),
    );
    await expect(result.current.lifecycle.activateSavedLotteryResult(savedTarget)).rejects.toThrow(
      expectedMessage('AppContext.eventRequired'),
    );
    expect(createImportSession).not.toHaveBeenCalled();
  });

  it.each(['create', 'open', 'cleanup'] as const)(
    '新規sessionの%s失敗を成功扱いせず、開けなかったsessionだけを破棄する',
    async (reason) => {
      const { result } = await renderLifecycle();
      if (reason === 'create')
        vi.mocked(createImportSession).mockRejectedValueOnce(new Error('作成不能'));
      else vi.mocked(openSession).mockRejectedValueOnce(new Error('接続不能'));
      if (reason === 'cleanup')
        vi.mocked(discardSession).mockRejectedValueOnce(new Error('破棄不能'));
      await act(async () => {
        await expect(result.current.lifecycle.startNewImportSession(users)).rejects.toThrow(
          reason === 'create' ? '作成不能' : '接続不能',
        );
      });
      expect(result.current.lifecycle.currentSessionTimestamp).toBeNull();
      expect(result.current.applicants).toEqual([]);
      expect(result.current.lifecycle.sessionReloadGeneration).toBe(0);
      if (reason === 'create') expect(discardSession).not.toHaveBeenCalled();
      else expect(discardSession).toHaveBeenCalledExactlyOnceWith('event', 'new-session');
    },
  );

  it('session破棄は接続を閉じてから行い、共有名簿と最終イベントを保持する', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    await act(async () => {
      await hook.result.current.lifecycle.discardCurrentSession();
    });
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(discardSession).toHaveBeenCalledExactlyOnceWith('event', 'new-session');
    expect(vi.mocked(closeSession).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(discardSession).mock.invocationCallOrder[0],
    );
    expect(hook.result.current.lifecycle.currentEventName).toBe('event');
    expect(hook.result.current.lifecycle.currentSessionTimestamp).toBeNull();
    expect(hook.result.current.applicants).toEqual([]);
    expect(hook.result.current.casts).toEqual(casts);
    expect(hook.result.current.lifecycle.hasSavedSessionResult).toBe(false);
    expect(hook.actions.clearSessionWorkflowState).toHaveBeenCalled();
  });

  it.each([false, true])(
    '破棄失敗は旧sessionを開き直し、再接続失敗なら画面のsession状態も解除する: reopenFailure=%s',
    async (reopenFailure) => {
      const hook = await renderLifecycle();
      await seedSession(hook);
      vi.mocked(discardSession).mockRejectedValueOnce(new Error('破棄不能'));
      if (reopenFailure) vi.mocked(openSession).mockRejectedValueOnce(new Error('再接続不能'));
      await act(async () => {
        await expect(hook.result.current.lifecycle.discardCurrentSession()).rejects.toThrow(
          '破棄不能',
        );
      });
      expect(openSession).toHaveBeenLastCalledWith('new-session');
      expect(hook.result.current.lifecycle.currentSessionTimestamp).toBe(
        reopenFailure ? null : 'new-session',
      );
      expect(hook.result.current.applicants).toEqual(reopenFailure ? [] : users);
      expect(hook.result.current.casts).toEqual(casts);
    },
  );

  it('同じイベントへの切替は接続も作業も変更せず、別イベントは旧sessionだけを破棄する', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    await act(async () => {
      await hook.result.current.lifecycle.switchEvent('event');
    });
    expect(openEvent).toHaveBeenCalledTimes(1);
    expect(discardSession).not.toHaveBeenCalled();
    await act(async () => {
      await hook.result.current.lifecycle.switchEvent('other');
    });
    expect(discardSession).toHaveBeenCalledExactlyOnceWith('event', 'new-session');
    expect(vi.mocked(openEvent).mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(discardSession).mock.invocationCallOrder[0],
    );
    expect(hook.result.current.lifecycle.currentEventName).toBe('other');
    expect(hook.result.current.lifecycle.currentSessionTimestamp).toBeNull();
    expect(hook.result.current.applicants).toEqual([]);
    expect(hook.result.current.casts).toEqual([]);
  });

  it('切替先を開けない場合は、旧接続・応募者・名簿を保持する', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    vi.mocked(openEvent).mockRejectedValueOnce(new Error('切替先を開けません'));
    await act(async () => {
      await expect(hook.result.current.lifecycle.switchEvent('other')).rejects.toThrow(
        '切替先を開けません',
      );
    });
    expect(hook.result.current.lifecycle.currentEventName).toBe('event');
    expect(hook.result.current.lifecycle.currentSessionTimestamp).toBe('new-session');
    expect(hook.result.current.applicants).toEqual(users);
    expect(hook.result.current.casts).toEqual(casts);
    expect(discardSession).not.toHaveBeenCalled();
    expect(closeEvent).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    '未選択からのイベント接続失敗は後始末の成否によらず元のerrorを返す: cleanupFailure=%s',
    async (cleanupFailure) => {
      vi.mocked(initializeApp).mockResolvedValue({
        events: ['event', 'other'],
        lastUsedEvent: null,
        startupSessionCleanupError: null,
        deviceSettingsError: null,
      });
      const hook = await renderLifecycle();
      const error = new Error('切替先の接続不能');
      vi.mocked(openEvent).mockRejectedValueOnce(error);
      if (cleanupFailure) vi.mocked(closeEvent).mockRejectedValueOnce(new Error('接続終了不能'));
      await act(async () => {
        await expect(hook.result.current.lifecycle.switchEvent('event')).rejects.toBe(error);
      });
      expect(closeEvent).toHaveBeenCalledOnce();
      expect(hook.result.current.lifecycle.currentEventName).toBeNull();
      expect(hook.result.current.lifecycle.currentSessionTimestamp).toBeNull();
      expect(hook.result.current.applicants).toEqual([]);
      expect(hook.result.current.casts).toEqual([]);
      expect(hook.result.current.lifecycle.events).toEqual(['event', 'other']);
      expect(window.localStorage.getItem('stargazer:lastLocation')).toBeNull();
    },
  );

  it.each([false, true])(
    '旧sessionの破棄に失敗した切替は接続を復元し、復元失敗なら全表示を解除する: restoreFailure=%s',
    async (restoreFailure) => {
      const hook = await renderLifecycle();
      await seedSession(hook);
      vi.mocked(discardSession).mockRejectedValueOnce(new Error('旧sessionを破棄できません'));
      vi.mocked(openEvent).mockImplementationOnce(async (name) => {
        db.event = name;
        db.session = null;
      });
      if (restoreFailure)
        vi.mocked(openEvent).mockRejectedValueOnce(new Error('旧接続を開けません'));
      await act(async () => {
        await expect(hook.result.current.lifecycle.switchEvent('other')).rejects.toThrow(
          '旧sessionを破棄できません',
        );
      });
      expect(closeEvent).toHaveBeenCalled();
      expect(openEvent).toHaveBeenLastCalledWith('event');
      expect(hook.result.current.lifecycle.currentEventName).toBe(restoreFailure ? null : 'event');
      expect(hook.result.current.applicants).toEqual(restoreFailure ? [] : users);
      expect(hook.result.current.casts).toEqual(restoreFailure ? [] : casts);
      if (restoreFailure) expect(window.localStorage.getItem('stargazer:lastLocation')).toBeNull();
    },
  );

  it('改名は旧接続を閉じてから行い、同じsessionと画面状態を新名で保持する', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    await act(async () => {
      await hook.result.current.lifecycle.renameManagedEvent('event', 'renamed');
    });
    expect(renameEvent).toHaveBeenCalledExactlyOnceWith('event', 'renamed');
    expect(vi.mocked(closeEvent).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(renameEvent).mock.invocationCallOrder[0],
    );
    expect(openEvent).toHaveBeenLastCalledWith('renamed');
    expect(openSession).toHaveBeenLastCalledWith('new-session');
    expect(hook.result.current.lifecycle.currentEventName).toBe('renamed');
    expect(hook.result.current.applicants).toEqual(users);
    expect(hook.result.current.casts).toEqual(casts);
    expect(hook.result.current.lifecycle.sessionReloadGeneration).toBe(2);
    expect(window.localStorage.getItem('stargazer:lastLocation')).toBe(
      JSON.stringify({ eventName: 'renamed' }),
    );
  });

  it('未選択イベントの改名・削除は現在の接続と画面を変更しない', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    await act(async () => {
      await hook.result.current.lifecycle.renameManagedEvent('other', 'renamed');
      await hook.result.current.lifecycle.deleteManagedEvent('renamed');
    });
    expect(renameEvent).toHaveBeenCalledExactlyOnceWith('other', 'renamed');
    expect(deleteEvent).toHaveBeenCalledExactlyOnceWith('renamed');
    expect(closeEvent).not.toHaveBeenCalled();
    expect(hook.result.current.lifecycle.currentEventName).toBe('event');
    expect(hook.result.current.applicants).toEqual(users);
  });

  it.each(['rename', 'open', 'rollback'] as const)(
    '改名の%s失敗は旧名へ復元し、復元不能時だけ画面を解除する',
    async (reason) => {
      const hook = await renderLifecycle();
      await seedSession(hook);
      if (reason === 'rename') vi.mocked(renameEvent).mockRejectedValueOnce(new Error('改名不能'));
      else vi.mocked(openEvent).mockRejectedValueOnce(new Error('新接続を開けません'));
      if (reason === 'rollback')
        vi.mocked(renameEvent)
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error('改名を戻せません'));
      await act(async () => {
        await expect(
          hook.result.current.lifecycle.renameManagedEvent('event', 'renamed'),
        ).rejects.toThrow(reason === 'rename' ? '改名不能' : '新接続を開けません');
      });
      if (reason !== 'rename') expect(renameEvent).toHaveBeenLastCalledWith('renamed', 'event');
      expect(hook.result.current.lifecycle.currentEventName).toBe(
        reason === 'rollback' ? null : 'event',
      );
      expect(hook.result.current.lifecycle.currentSessionTimestamp).toBe(
        reason === 'rollback' ? null : 'new-session',
      );
      expect(hook.result.current.applicants).toEqual(reason === 'rollback' ? [] : users);
    },
  );

  it('保存済み抽選から開いた入力は読取専用になり、作業中の二重復元を拒否する', async () => {
    const { result } = await renderLifecycle();
    await act(async () => {
      await result.current.lifecycle.activateSavedLotteryResult(savedTarget);
    });
    expect(createSessionFromSavedLotteryForLifecycle).toHaveBeenCalledExactlyOnceWith(
      'event',
      savedTarget,
    );
    expect(result.current.lifecycle.currentSessionTimestamp).toBe('saved-session');
    expect(result.current.lifecycle.isLotteryInputReadOnly).toBe(true);
    expect(result.current.lifecycle.hasSavedSessionResult).toBe(false);
    await expect(result.current.lifecycle.ensureWritableSession()).rejects.toThrow(
      expectedMessage('AppContext.lotteryInputReadOnly'),
    );
    await expect(result.current.lifecycle.activateSavedLotteryResult(savedTarget)).rejects.toThrow(
      expectedMessage('AppContext.sessionAlreadyOpen'),
    );
    expect(createSessionFromSavedLotteryForLifecycle).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    '保存済み抽選のsession接続失敗は作成済みsessionの破棄を試み、元のerrorを返す: cleanupFailure=%s',
    async (cleanupFailure) => {
      const { result } = await renderLifecycle();
      vi.mocked(openSession).mockRejectedValueOnce(new Error('接続不能'));
      if (cleanupFailure)
        vi.mocked(discardSession).mockRejectedValueOnce(new Error('session破棄不能'));
      await act(async () => {
        await expect(
          result.current.lifecycle.activateSavedLotteryResult(savedTarget),
        ).rejects.toThrow('接続不能');
      });
      expect(discardSession).toHaveBeenCalledExactlyOnceWith('event', 'saved-session');
      expect(result.current.lifecycle.isLotteryInputReadOnly).toBe(false);
      expect(result.current.lifecycle.currentSessionTimestamp).toBeNull();
    },
  );

  it('通常終了は作業sessionがある間は拒否し、明示破棄後や作業なし終了では適切に共有接続を閉じる', async () => {
    const hook = await renderLifecycle();
    await seedSession(hook);
    await act(async () => {
      await expect(hook.result.current.lifecycle.closeCurrentEventForExit()).rejects.toThrow(
        expectedMessage('AppContext.sessionStillOpen'),
      );
    });
    expect(closeEvent).not.toHaveBeenCalled();
    await act(async () => {
      await hook.result.current.lifecycle.discardInProgressWorkAndClose();
    });
    expect(discardSession).toHaveBeenCalledExactlyOnceWith('event', 'new-session');
    expect(vi.mocked(discardSession).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(closeEvent).mock.invocationCallOrder[0],
    );
    expect(hook.result.current.lifecycle.currentEventName).toBeNull();
    expect(hook.result.current.casts).toEqual([]);
    expect(window.localStorage.getItem('stargazer:lastLocation')).toBe(
      JSON.stringify({ eventName: 'event' }),
    );

    // 未選択・作業なしの再終了では不要なsession破棄を行わない
    await act(async () => {
      await hook.result.current.lifecycle.closeCurrentEventForExit();
      await hook.result.current.lifecycle.discardInProgressWorkAndClose();
      await hook.result.current.lifecycle.discardCurrentSession();
    });
    expect(closeEvent).toHaveBeenCalledTimes(1);
    expect(discardSession).toHaveBeenCalledTimes(1);
  });

  it('先行する共有DB書込みの間は切替を待ち、新しい書込みと二重切替を拒否する', async () => {
    const { result } = await renderLifecycle();
    const pending = deferred();
    const write = enqueueEventWrite('event', () => pending.promise);
    let switchPromise = Promise.resolve();
    act(() => {
      switchPromise = result.current.lifecycle.switchEvent('other');
    });
    expect(openEvent).toHaveBeenCalledTimes(1);
    await expect(enqueueEventWrite('event', async () => undefined)).rejects.toThrow(
      expectedMessage('commandContext.eventSwitchInProgress', { eventName: 'event' }),
    );
    await expect(result.current.lifecycle.switchEvent('other')).rejects.toThrow(
      expectedMessage('commandContext.eventSwitchInProgress', { eventName: 'event' }),
    );
    await act(async () => {
      pending.resolve();
      await write;
      await switchPromise;
    });
    expect(result.current.lifecycle.currentEventName).toBe('other');
    await expect(enqueueEventWrite('event', async () => undefined)).resolves.toBeUndefined();
  });
});

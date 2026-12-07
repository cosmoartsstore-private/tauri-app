import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CommandWriteQueue,
  captureEventWriteActivity,
  captureSessionWriteActivity,
  enqueueEventWrite,
  enqueueSessionWrite,
  getOpenEventContext,
  getRequiredEventContext,
  getRequiredEventName,
  getRequiredSessionContext,
  isCurrentEventContext,
  isCurrentSessionContext,
  isEventRecoveryActive,
  isEventWriteActivityUnchanged,
  isSessionRecoveryActive,
  isSessionWriteActivityUnchanged,
  runAsEventRecovery,
  runAsSessionRecovery,
  runWithEventLifecycleLock,
  waitForEventWritesToSettle,
  waitForSessionWritesToSettle,
  waitForSuccessfulEventWrites,
  waitForSuccessfulSessionWrites,
} from './commandContext';

const mockState = vi.hoisted(() => ({
  eventName: 'Sample Event' as string | null,
  timestamp: '20260618120000' as string | null,
  generation: 3,
  eventGeneration: 3,
}));

vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => mockState.eventName,
  getCurrentSessionTimestamp: () => mockState.timestamp,
  getCurrentConnectionGeneration: () => mockState.generation,
  getCurrentEventConnectionGeneration: () => mockState.eventGeneration,
}));

beforeEach(() => {
  mockState.eventName = 'Sample Event';
  mockState.timestamp = '20260618120000';
  mockState.generation = 3;
  mockState.eventGeneration = 3;
});

describe('CommandWriteQueue', () => {
  it('同じキーの処理を呼出順に実行し、失敗後も次の処理を続ける', async () => {
    const queue = new CommandWriteQueue();
    const calls: string[] = [];
    let finishFirst: (() => void) | undefined;
    const first = queue.enqueue('same', async () => {
      calls.push('first');
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      throw new Error('first failed');
    });
    const second = queue.enqueue('same', async () => {
      calls.push('second');
      return 2;
    });

    await vi.waitFor(() => expect(calls).toEqual(['first']));
    finishFirst?.();
    await expect(first).rejects.toThrow('first failed');
    await expect(second).resolves.toBe(2);
    expect(calls).toEqual(['first', 'second']);
  });

  it('待機側には同じ連続操作内の失敗を伝える', async () => {
    const queue = new CommandWriteQueue();
    let failFirst: (() => void) | undefined;
    let finishSecond: (() => void) | undefined;
    const first = queue.enqueue('same', async () => {
      await new Promise<void>((resolve) => {
        failFirst = resolve;
      });
      throw new Error('first failed');
    });
    const second = queue.enqueue(
      'same',
      () =>
        new Promise<number>((resolve) => {
          finishSecond = () => resolve(2);
        }),
    );
    const successful = queue.wait('same');
    let waitSettled = false;
    void successful.then(
      () => {
        waitSettled = true;
      },
      () => {
        waitSettled = true;
      },
    );

    await vi.waitFor(() => expect(failFirst).toBeTypeOf('function'));
    failFirst?.();
    await expect(first).rejects.toThrow('first failed');
    await vi.waitFor(() => expect(finishSecond).toBeTypeOf('function'));
    await Promise.resolve();
    expect(waitSettled).toBe(false);
    finishSecond?.();
    await expect(second).resolves.toBe(2);
    await expect(successful).rejects.toThrow('first failed');
  });

  it('終了待ちは失敗を再送出せず、待機中に追加された処理まで待つ', async () => {
    const queue = new CommandWriteQueue();
    let finishFirst: (() => void) | undefined;
    let finishSecond: (() => void) | undefined;
    const first = queue.enqueue('same', async () => {
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      throw new Error('first failed');
    });
    const idle = queue.waitUntilIdle('same');
    const second = queue.enqueue(
      'same',
      () =>
        new Promise<void>((resolve) => {
          finishSecond = resolve;
        }),
    );

    await vi.waitFor(() => expect(finishFirst).toBeTypeOf('function'));
    finishFirst?.();
    await expect(first).rejects.toThrow('first failed');
    await vi.waitFor(() => expect(finishSecond).toBeTypeOf('function'));
    let idleResolved = false;
    void idle.then(() => {
      idleResolved = true;
    });
    await Promise.resolve();
    expect(idleResolved).toBe(false);
    finishSecond?.();
    await second;
    await expect(idle).resolves.toBeUndefined();
  });

  it('処理の開始と終了を活動世代へ反映する', async () => {
    const queue = new CommandWriteQueue();
    let finish: (() => void) | undefined;
    const before = queue.getActivityVersion('same');
    const operation = queue.enqueue(
      'same',
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    expect(queue.getActivityVersion('same')).toBe(before + 1);
    expect(queue.isIdle('same')).toBe(false);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    finish?.();
    await operation;
    await vi.waitFor(() => expect(queue.isIdle('same')).toBe(true));
    expect(queue.getActivityVersion('same')).toBe(before + 2);
  });

  it('条件に一致するキーだけを対象に書込み終了を待つ', async () => {
    const queue = new CommandWriteQueue();
    let finishMatching: (() => void) | undefined;
    let finishOther: (() => void) | undefined;
    const matchingWrite = queue.enqueue(
      'event\u0000session',
      () =>
        new Promise<void>((resolve) => {
          finishMatching = resolve;
        }),
    );
    const otherWrite = queue.enqueue(
      'other',
      () =>
        new Promise<void>((resolve) => {
          finishOther = resolve;
        }),
    );
    const matchingIdle = queue.waitUntilIdleMatching((key) => key.startsWith('event\u0000'));

    await vi.waitFor(() => {
      expect(finishMatching).toBeTypeOf('function');
      expect(finishOther).toBeTypeOf('function');
    });
    finishMatching?.();
    await matchingWrite;
    await expect(matchingIdle).resolves.toBeUndefined();
    expect(queue.isIdle('other')).toBe(false);

    finishOther?.();
    await otherWrite;
  });
});

describe('event lifecycle lock', () => {
  it('共有DBと配下セッションの書込み完了後に処理し、切替中の新規書込みを拒否する', async () => {
    const eventName = 'Lifecycle Test Event';
    const sessionContext = { eventName, timestamp: '20260725010101', generation: 1 };
    let finishEventWrite: (() => void) | undefined;
    let finishSessionWrite: (() => void) | undefined;
    const eventWrite = enqueueEventWrite(
      eventName,
      () =>
        new Promise<void>((resolve) => {
          finishEventWrite = resolve;
        }),
    );
    const sessionWrite = enqueueSessionWrite(
      sessionContext,
      () =>
        new Promise<void>((resolve) => {
          finishSessionWrite = resolve;
        }),
    );

    await vi.waitFor(() => {
      expect(finishEventWrite).toBeTypeOf('function');
      expect(finishSessionWrite).toBeTypeOf('function');
    });

    const lifecycleOperation = vi.fn(async () => 'completed');
    const lifecycle = runWithEventLifecycleLock([eventName], lifecycleOperation);

    await expect(enqueueEventWrite(eventName, async () => undefined)).rejects.toThrow(
      `イベント「${eventName}」に切り替えています。完了するまでお待ちください。`,
    );
    await expect(enqueueSessionWrite(sessionContext, async () => undefined)).rejects.toThrow(
      `イベント「${eventName}」に切り替えています。完了するまでお待ちください。`,
    );
    expect(lifecycleOperation).not.toHaveBeenCalled();

    finishEventWrite?.();
    finishSessionWrite?.();
    await Promise.all([eventWrite, sessionWrite]);
    await expect(lifecycle).resolves.toBe('completed');
    expect(lifecycleOperation).toHaveBeenCalledOnce();
  });

  it('共有DBまたはセッションDBの書込み中は固定した活動世代を無効とする', async () => {
    const context = {
      eventName: 'Activity Test Event',
      timestamp: '20260725020202',
      generation: 1,
    };
    const activity = captureSessionWriteActivity(context);
    expect(isSessionWriteActivityUnchanged(context, activity)).toBe(true);

    let finish: (() => void) | undefined;
    const write = enqueueEventWrite(
      context.eventName,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    expect(isSessionWriteActivityUnchanged(context, activity)).toBe(false);

    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    finish?.();
    await write;
    await vi.waitFor(() =>
      expect(isSessionWriteActivityUnchanged(context, captureSessionWriteActivity(context))).toBe(
        true,
      ),
    );
    expect(isSessionWriteActivityUnchanged(context, activity)).toBe(false);
  });

  it('イベント共有DBの活動世代を固定し、contextで書込み完了を待つ', async () => {
    const context = { eventName: 'Event Activity Test', generation: 1 };
    const activity = captureEventWriteActivity(context);
    expect(isEventWriteActivityUnchanged(context, activity)).toBe(true);

    let finish: (() => void) | undefined;
    const write = enqueueEventWrite(
      context.eventName,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const waitByContext = waitForEventWritesToSettle(context);
    expect(isEventWriteActivityUnchanged(context, activity)).toBe(false);

    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    finish?.();
    await Promise.all([write, waitByContext]);
    expect(isEventWriteActivityUnchanged(context, captureEventWriteActivity(context))).toBe(true);
    expect(isEventWriteActivityUnchanged(context, activity)).toBe(false);
  });

  it('依存処理の前にイベント共有DBとセッションDBの先行書込みを待つ', async () => {
    const eventContext = { eventName: 'Successful Wait Event', generation: 1 };
    const sessionContext = {
      eventName: eventContext.eventName,
      timestamp: '20260808010101',
      generation: 1,
    };
    let finishEvent: (() => void) | undefined;
    let finishSession: (() => void) | undefined;
    const eventWrite = enqueueEventWrite(
      eventContext.eventName,
      () =>
        new Promise<void>((resolve) => {
          finishEvent = resolve;
        }),
    );
    const sessionWrite = enqueueSessionWrite(
      sessionContext,
      () =>
        new Promise<void>((resolve) => {
          finishSession = resolve;
        }),
    );
    const eventWait = waitForSuccessfulEventWrites(eventContext);
    const sessionWait = waitForSuccessfulSessionWrites(sessionContext);
    let waitsFinished = false;
    void Promise.all([eventWait, sessionWait]).then(() => {
      waitsFinished = true;
    });

    await vi.waitFor(() => {
      expect(finishEvent).toBeTypeOf('function');
      expect(finishSession).toBeTypeOf('function');
    });
    expect(waitsFinished).toBe(false);

    finishEvent?.();
    finishSession?.();
    await Promise.all([eventWrite, sessionWrite, eventWait, sessionWait]);
    expect(waitsFinished).toBe(true);
  });

  it('失敗後の再読込前は、失敗を再送出せずセッション書込みの終了まで待つ', async () => {
    const context = {
      eventName: 'Failed Settle Event',
      timestamp: '20260808020202',
      generation: 1,
    };
    let failWrite: (() => void) | undefined;
    const write = enqueueSessionWrite(context, async () => {
      await new Promise<void>((resolve) => {
        failWrite = resolve;
      });
      throw new Error('保存失敗');
    });
    const settled = waitForSessionWritesToSettle(context);

    await vi.waitFor(() => expect(failWrite).toBeTypeOf('function'));
    failWrite?.();
    await expect(write).rejects.toThrow('保存失敗');
    await expect(settled).resolves.toBeUndefined();
  });
});

describe('failure recovery tracking', () => {
  it('イベント共有データの再同期中だけ、同じ接続世代を処理中と判定する', async () => {
    const context = { eventName: 'Recovery Test Event', generation: 1 };
    let finishRecovery: (() => void) | undefined;

    const recovery = runAsEventRecovery(
      context,
      () =>
        new Promise<void>((resolve) => {
          finishRecovery = resolve;
        }),
    );

    expect(isEventRecoveryActive(context)).toBe(true);
    expect(isEventRecoveryActive({ ...context, generation: 2 })).toBe(false);
    finishRecovery?.();
    await recovery;
    expect(isEventRecoveryActive(context)).toBe(false);
  });

  it('同じセッションの再同期が重なっても、すべて終わるまで処理中と判定する', async () => {
    const context = {
      eventName: 'Recovery Test Event',
      timestamp: '20260725030303',
      generation: 1,
    };
    let finishFirst: (() => void) | undefined;
    let finishSecond: (() => void) | undefined;
    const first = runAsSessionRecovery(
      context,
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );
    const second = runAsSessionRecovery(
      context,
      () =>
        new Promise<void>((resolve) => {
          finishSecond = resolve;
        }),
    );

    expect(isSessionRecoveryActive(context)).toBe(true);
    expect(isSessionRecoveryActive({ ...context, generation: 2 })).toBe(false);
    finishFirst?.();
    await first;
    expect(isSessionRecoveryActive(context)).toBe(true);
    finishSecond?.();
    await second;
    expect(isSessionRecoveryActive(context)).toBe(false);
  });
});

describe('event / session command context', () => {
  it('イベント接続の取得・未オープン拒否・現在性判定とセッション世代の独立性を守る', () => {
    expect(getRequiredEventName()).toBe('Sample Event');
    const context = getRequiredEventContext();
    expect(context).toEqual({ eventName: 'Sample Event', generation: 3 });
    expect(isCurrentEventContext(context)).toBe(true);
    expect(getOpenEventContext('Sample Event')).toEqual(context);
    expect(getOpenEventContext('Other Event')).toBeNull();
    expect(getOpenEventContext(null)).toBeNull();

    // セッション接続の世代だけが変わってもイベント共有接続は有効なまま。
    mockState.generation += 1;
    expect(isCurrentEventContext(context)).toBe(true);

    mockState.eventGeneration += 1;
    expect(isCurrentEventContext(context)).toBe(false);
    mockState.eventGeneration = context.generation;
    mockState.eventName = 'Other Event';
    expect(isCurrentEventContext(context)).toBe(false);

    mockState.eventName = null;
    expect(getOpenEventContext('Sample Event')).toBeNull();
    expect(() => getRequiredEventName()).toThrow('イベントが開かれていません。');
    expect(() => getRequiredEventContext()).toThrow('イベントが開かれていません。');
  });

  it('セッション接続の取得・未オープン拒否・イベント/セッション/世代の一致判定を守る', () => {
    const context = getRequiredSessionContext();
    expect(context).toEqual({
      eventName: 'Sample Event',
      timestamp: '20260618120000',
      generation: 3,
    });
    expect(isCurrentSessionContext(context)).toBe(true);

    mockState.timestamp = '20260618130000';
    expect(isCurrentSessionContext(context)).toBe(false);
    mockState.timestamp = context.timestamp;
    mockState.generation += 1;
    expect(isCurrentSessionContext(context)).toBe(false);
    mockState.generation = context.generation;
    mockState.eventName = 'Other Event';
    expect(isCurrentSessionContext(context)).toBe(false);

    mockState.eventName = 'Sample Event';
    mockState.timestamp = null;
    expect(() => getRequiredSessionContext()).toThrow('取込セッションが開かれていません。');
  });
});

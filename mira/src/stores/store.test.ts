import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMonday, Store } from './store';

describe('Store', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('初期値を保持し set で新値と旧値をリスナーへ通知する', () => {
    const store = new Store(10);
    expect(store.get()).toBe(10);

    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();

    store.set(20);
    expect(store.get()).toBe(20);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(20, 10);

    unsub();
    unsub();
    store.set(30);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('Object.is で同一とみなされる値 (NaN を含む) では通知をスキップする', () => {
    const numStore = new Store<number>(Number.NaN);
    const numListener = vi.fn();
    numStore.subscribe(numListener);

    numStore.set(Number.NaN);
    expect(numListener).not.toHaveBeenCalled();

    numStore.set(0);
    numStore.set(-0);
    expect(numListener).toHaveBeenCalledTimes(2);
    expect(numListener).toHaveBeenLastCalledWith(-0, 0);

    const obj = { a: 1 };
    const objStore = new Store(obj);
    const objListener = vi.fn();
    objStore.subscribe(objListener);
    objStore.set(obj);
    expect(objListener).not.toHaveBeenCalled();
  });

  it('batchSet は複数フィールドを 1 回の通知で統合更新し undefined や無変化を無視する', () => {
    interface Sample {
      a: number;
      b: string;
      c: number;
    }
    const initial: Sample = { a: 1, b: 'x', c: Number.NaN };
    const store = new Store<Sample>(initial);
    const listener = vi.fn();
    store.subscribe(listener);

    store.batchSet({ a: 1, b: undefined, c: Number.NaN });
    expect(listener).not.toHaveBeenCalled();
    expect(store.get()).toBe(initial);

    store.batchSet({ a: 2, b: undefined, c: 3 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get()).toEqual({ a: 2, b: 'x', c: 3 });
    expect(listener).toHaveBeenCalledWith({ a: 2, b: 'x', c: 3 }, initial);
  });

  it('batchSet を非オブジェクト値の Store に呼ぶと TypeError を投げる', () => {
    const primitiveStore = new Store<number>(1);
    expect(() => {
      primitiveStore.batchSet({} as Partial<number>);
    }).toThrow(TypeError);

    const nullStore = new Store<{ a: number } | null>(null);
    expect(() => {
      nullStore.batchSet({ a: 1 });
    }).toThrow(TypeError);
  });

  it('例外を投げたリスナーは後続を止めずに自動解除される', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new Store(0);
    const broken = vi.fn(() => {
      throw new Error('boom');
    });
    const healthy = vi.fn();

    const unsubBroken = store.subscribe(broken);
    store.subscribe(healthy);

    store.set(1);
    expect(broken).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledWith(1, 0);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    store.set(2);
    expect(broken).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(2);
    expect(healthy).toHaveBeenLastCalledWith(2, 1);

    expect(() => unsubBroken()).not.toThrow();
  });
});

describe('getMonday', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('月曜・水曜・日曜および月跨ぎ・年跨ぎでローカル月曜日を返す', () => {
    vi.useFakeTimers();

    vi.setSystemTime(new Date(2026, 5, 1, 12, 0, 0));
    expect(getMonday()).toBe('2026-06-01');

    vi.setSystemTime(new Date(2026, 5, 3, 23, 59, 59));
    expect(getMonday()).toBe('2026-06-01');

    vi.setSystemTime(new Date(2026, 5, 7, 0, 5, 0));
    expect(getMonday()).toBe('2026-06-01');

    vi.setSystemTime(new Date(2026, 4, 1, 9, 0, 0));
    expect(getMonday()).toBe('2026-04-27');

    vi.setSystemTime(new Date(2026, 0, 1, 0, 0, 0));
    expect(getMonday()).toBe('2025-12-29');
  });
});

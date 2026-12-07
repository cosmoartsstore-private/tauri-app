import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPendingMarkReviewSeen, setPendingMarkReviewSeen } from './reviewSeenStorage';

const PENDING_KEY = 'pending_mark_review_seen';

function createMemoryStorage(): { storage: Storage; backing: Map<string, string> } {
  const backing = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key: string) {
      return backing.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(key: string) {
      backing.delete(key);
    },
    setItem(key: string, value: string) {
      backing.set(key, value);
    },
  };
  return { storage, backing };
}

describe('pending_mark_review_seen', () => {
  let backing: Map<string, string>;

  beforeEach(() => {
    const mem = createMemoryStorage();
    backing = mem.backing;
    vi.stubGlobal('localStorage', mem.storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('未保存時は空配列を返し、保存・読み出し・空配列によるキー削除が往復できる', () => {
    expect(getPendingMarkReviewSeen()).toEqual([]);

    setPendingMarkReviewSeen(['annual_2025', 'snapshot_2025-Q4']);
    expect(getPendingMarkReviewSeen()).toEqual(['annual_2025', 'snapshot_2025-Q4']);

    setPendingMarkReviewSeen([]);
    expect(backing.has(PENDING_KEY)).toBe(false);
    expect(getPendingMarkReviewSeen()).toEqual([]);
  });

  it('破損 JSON・非配列・非文字列混在・例外発生時も安全にフォールバックする', () => {
    backing.set(PENDING_KEY, '{broken json');
    expect(getPendingMarkReviewSeen()).toEqual([]);

    backing.set(PENDING_KEY, '{"key":"value"}');
    expect(getPendingMarkReviewSeen()).toEqual([]);

    backing.set(PENDING_KEY, JSON.stringify(['annual_2025', 123, null, 'snapshot_2026-Q1']));
    expect(getPendingMarkReviewSeen()).toEqual(['annual_2025', 'snapshot_2026-Q1']);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenStorage: Storage = {
      length: 0,
      clear() {
        throw new Error('storage disabled');
      },
      getItem() {
        throw new Error('storage disabled');
      },
      key() {
        return null;
      },
      removeItem() {
        throw new Error('storage disabled');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
    };
    vi.stubGlobal('localStorage', brokenStorage);

    expect(getPendingMarkReviewSeen()).toEqual([]);
    expect(() => setPendingMarkReviewSeen(['annual_2025'])).not.toThrow();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});

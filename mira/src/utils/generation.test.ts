import { describe, expect, it } from 'vitest';
import { createGeneration } from './generation';

describe('createGeneration', () => {
  it('初期値 0 から next で単調増加し旧トークンを無効化する', () => {
    const gen = createGeneration();

    expect(gen.current()).toBe(0);
    expect(gen.isCurrent(0)).toBe(true);

    const t1 = gen.next();
    expect(t1).toBe(1);
    expect(gen.current()).toBe(1);
    expect(gen.isCurrent(0)).toBe(false);
    expect(gen.isCurrent(t1)).toBe(true);

    const t2 = gen.next();
    expect(t2).toBe(2);
    expect(gen.current()).toBe(2);
    expect(gen.isCurrent(t1)).toBe(false);
    expect(gen.isCurrent(t2)).toBe(true);
  });

  it('複数の生成インスタンス間で状態が独立する', () => {
    const loadGen = createGeneration();
    const memoGen = createGeneration();

    const load1 = loadGen.next();
    const load2 = loadGen.next();
    const memo1 = memoGen.next();

    expect(load1).toBe(1);
    expect(load2).toBe(2);
    expect(memo1).toBe(1);
    expect(loadGen.isCurrent(load2)).toBe(true);
    expect(loadGen.isCurrent(memo1)).toBe(false);
    expect(memoGen.isCurrent(memo1)).toBe(true);
  });
});

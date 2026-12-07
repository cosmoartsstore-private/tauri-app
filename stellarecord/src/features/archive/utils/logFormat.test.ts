import { describe, expect, it } from 'vitest';
import { splitLogLine } from './logFormat';

describe('splitLogLine', () => {
  it('先頭形式を本文から分離し、空白と原文を保持する', () => {
    expect(splitLogLine('2026.03.21 02:43:48 Debug      -  本文')).toEqual({ prefix: '2026.03.21 02:43:48 ', level: 'Debug', separator: '      -  ', body: '本文' });
    expect(splitLogLine('先頭形式のない Debug 行')).toBeNull();
  });
});

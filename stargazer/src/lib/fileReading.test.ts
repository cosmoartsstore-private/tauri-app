// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileAsDataUrl } from './fileReading';

// jsdomで発生させられないOS由来の失敗だけを、FileReaderの公開callbackで通知する。
class ControlledReader {
  static current: ControlledReader;
  result: string | ArrayBuffer | null = null;
  error: DOMException | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readAsDataURL = vi.fn();
  constructor() {
    ControlledReader.current = this;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('FileReaderから画像保存へのPromise境界', () => {
  it('実際のFileReaderでFileの内容とMIME typeをdata URLへ変換する', async () => {
    await expect(
      readFileAsDataUrl(new File(['abc'], 'owned.txt', { type: 'text/plain' })),
    ).resolves.toBe('data:text/plain;base64,YWJj');
  });

  it.each(['error', 'abort'] as const)(
    '%sはreaderが通知したDOMExceptionをそのままrejectする',
    async (kind) => {
      vi.stubGlobal('FileReader', ControlledReader);
      const file = new File(['abc'], 'owned.txt');
      const operation = readFileAsDataUrl(file);
      const reader = ControlledReader.current;
      const error = new DOMException('専用の読込失敗', 'NotReadableError');
      reader.error = error;
      const rejected = expect(operation).rejects.toBe(error);
      reader[kind === 'error' ? 'onerror' : 'onabort']?.();
      await rejected;
      expect(reader.readAsDataURL).toHaveBeenCalledExactlyOnceWith(file);
    },
  );

  it.each(['error', 'abort', 'null-result', 'array-result'] as const)(
    '%sでreader.errorがない場合も成功した文字列へ変換しない',
    async (kind) => {
      vi.stubGlobal('FileReader', ControlledReader);
      const operation = readFileAsDataUrl(new File([], 'owned.txt'));
      const reader = ControlledReader.current;
      if (kind === 'array-result') reader.result = new ArrayBuffer(2);
      const rejected = expect(operation).rejects.toThrow('File read failed');
      if (kind === 'error') reader.onerror?.();
      else if (kind === 'abort') reader.onabort?.();
      else reader.onload?.();
      await rejected;
    },
  );

  it('readAsDataURLの同期例外も同じPromiseをrejectし、callbackを待たない', async () => {
    const error = new Error('同期読込失敗');
    class ThrowingReader extends ControlledReader {
      override readAsDataURL = vi.fn(() => {
        throw error;
      });
    }
    vi.stubGlobal('FileReader', ThrowingReader);
    await expect(readFileAsDataUrl(new File([], 'owned.txt'))).rejects.toBe(error);
    expect(ControlledReader.current.readAsDataURL).toHaveBeenCalledTimes(1);
  });
});

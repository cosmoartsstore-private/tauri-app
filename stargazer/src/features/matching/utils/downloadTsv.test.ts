import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadTsv } from './downloadTsv';

function setupDownload(clickImpl?: () => void) {
  const anchor = { href: '', download: '', click: vi.fn(clickImpl) };
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:stargazer-tsv');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('document', { createElement: vi.fn(() => anchor) });
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  return { anchor, createObjectURL, revokeObjectURL };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('downloadTsv', () => {
  it('セルのタブ・改行・空白・数値・空値を正規化し、CRLF区切りのTSVとしてダウンロードする', async () => {
    const { anchor, createObjectURL, revokeObjectURL } = setupDownload();
    downloadTsv(
      [
        ['  応募者\tA  ', 'line1\r\nline2\nline3', 0, null, undefined],
        ['count', 42, '', '', ''],
      ],
      'applicants',
    );

    expect(anchor.href).toBe('blob:stargazer-tsv');
    expect(anchor.download).toBe('applicants.tsv');
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:stargazer-tsv');

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe('text/tab-separated-values;charset=utf-8');
    await expect(blob.text()).resolves.toBe(
      '応募者 A\tline1 line2 line3\t0\t\t\r\ncount\t42\t\t\t',
    );
  });

  it('空配列は空文字にし、既存のTSV拡張子は大文字小文字を問わず二重付与しない', async () => {
    const { anchor, createObjectURL } = setupDownload();
    downloadTsv([], 'applicants.tsv');
    expect(anchor.download).toBe('applicants.tsv');
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    if (!(blob instanceof Blob)) throw new Error('expected Blob');
    await expect(blob.text()).resolves.toBe('');

    downloadTsv([['name']], 'applicants.TSV');
    expect(anchor.download).toBe('applicants.TSV');
  });

  it('リンク要素生成またはクリックが失敗してもObject URLをfinallyで解放する', () => {
    const { revokeObjectURL } = setupDownload(() => {
      throw new Error('download blocked');
    });
    expect(() => downloadTsv([['name']], 'applicants')).toThrow('download blocked');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:stargazer-tsv');

    const createFail = setupDownload();
    vi.stubGlobal('document', {
      createElement: vi.fn(() => {
        throw new Error('document blocked');
      }),
    });
    expect(() => downloadTsv([['name']], 'applicants')).toThrow('document blocked');
    expect(createFail.revokeObjectURL).toHaveBeenCalledWith('blob:stargazer-tsv');
  });
});

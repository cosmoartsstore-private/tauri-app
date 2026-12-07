import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CastBean, UserBean } from '@/types/entities';
import type { MatchedCast } from './matchingIo';
import {
  buildCastMatchingTsvRows,
  exportElementAsPng,
} from './matchingResultExport';
import type { CastResultRow } from './matchingResultView';

const imageMocks = vi.hoisted(() => ({ toPng: vi.fn() }));
vi.mock('html-to-image', () => imageMocks);

function createElementStub(): HTMLElement {
  return {
    clientWidth: 320,
    scrollWidth: 640,
    clientHeight: 180,
    scrollHeight: 480,
  } as HTMLElement;
}

const getComputedStyle = vi.fn(
  () =>
    ({
      borderLeftWidth: '1px',
      borderRightWidth: '2px',
      borderTopWidth: '3px',
      borderBottomWidth: '4px',
    }) as CSSStyleDeclaration,
);

const user: UserBean = {
  name: 'Alice',
  x_id: 'alice',
  casts: ['Cast A'],
  preference_mode: 'ranked',
  raw_extra: [],
};
const cast: CastBean = { id: 1, name: 'Cast A', is_present: true };

beforeEach(() => {
  vi.stubGlobal('window', { getComputedStyle });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('exportElementAsPng', () => {
  it('要素のscroll寸法とborder幅からPNG出力寸法を算出し、拡張子補完・null抑止・失敗伝播を守る', async () => {
    await exportElementAsPng(null, 'matching-result');
    expect(imageMocks.toPng).not.toHaveBeenCalled();

    const anchor = { href: '', download: '', click: vi.fn() };
    vi.stubGlobal('document', { createElement: vi.fn(() => anchor) });
    imageMocks.toPng.mockResolvedValue('data:image/png;base64,result');

    const node = createElementStub();
    await exportElementAsPng(node, 'matching-result');
    expect(imageMocks.toPng).toHaveBeenCalledWith(node, {
      cacheBust: true,
      pixelRatio: 2,
      width: 647,
      height: 491,
      style: { boxSizing: 'border-box', margin: '0', overflow: 'hidden' },
    });
    expect(anchor.download).toBe('matching-result.png');
    expect(anchor.click).toHaveBeenCalledOnce();

    await exportElementAsPng(node, 'matching-result.png');
    expect(anchor.download).toBe('matching-result.png');

    imageMocks.toPng.mockRejectedValueOnce(new Error('image generation failed'));
    await expect(exportElementAsPng(node, 'matching-result')).rejects.toThrow(
      'image generation failed',
    );
  });
});

describe('buildCastMatchingTsvRows', () => {
  it('キャスト別マッチング結果をラウンド列のTSV行へ変換し、空ラウンドは空セルにする', () => {
    const ngMatch: MatchedCast = {
      cast,
      rank: 1,
      rotationIndex: 0,
      score: 90,
      isNGWarning: true,
      ngReason: 'NG対象',
    };
    const secondRound: MatchedCast = {
      cast,
      rank: 1,
      rotationIndex: 1,
      score: 90,
      isNGWarning: false,
      ngReason: null,
    };
    const rows: CastResultRow[] = [{ cast, assignments: [{ user, match: ngMatch }] }];
    expect(buildCastMatchingTsvRows(rows, [0])).toEqual([
      ['キャスト名', '第1ラウンド'],
      ['Cast A', 'Alice (@alice / 第1希望 / NG)'],
    ]);
    expect(
      buildCastMatchingTsvRows([{ cast, assignments: [{ user, match: secondRound }] }], [0, 1]),
    ).toEqual([
      ['キャスト名', '第1ラウンド', '第2ラウンド'],
      ['Cast A', '', 'Alice (@alice / 第1希望)'],
    ]);
  });
});

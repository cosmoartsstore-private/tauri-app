// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MatchedCast,
  MatchingScoreSummary,
  TableSlot,
} from '@/features/matching/utils/matchingIo';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import { MatchingResultsView } from './MatchingResultsView';

const boundary = vi.hoisted(() => ({ png: vi.fn() }));
vi.mock('html-to-image', () => ({ toPng: boundary.png }));
const alice: UserBean = {
  id: 1,
  name: 'Alice',
  x_id: 'alice',
  casts: ['Alpha'],
  cast_ids: [1],
  preference_mode: 'ranked',
  raw_extra: [],
};
const bob: UserBean = {
  id: 2,
  name: 'Bob',
  x_id: '@bob',
  casts: ['Beta'],
  cast_ids: [2],
  preference_mode: 'flat',
  raw_extra: [],
};
const alpha: CastBean = { id: 1, name: 'Alpha', is_present: true };
const beta: CastBean = { id: 2, name: 'Beta', is_present: true };
const first: MatchedCast = {
  cast: alpha,
  rank: 1,
  rotationIndex: 0,
  score: 90,
  isNGWarning: false,
  ngReason: null,
};
const warning: MatchedCast = {
  cast: beta,
  rank: 0,
  rotationIndex: 1,
  score: 50,
  isNGWarning: true,
  ngReason: '運営内の注意事項',
};
const score: MatchingScoreSummary = {
  totalScore: 140,
  averageScore: 70,
  firstChoiceCount: 1,
  secondChoiceCount: 0,
  thirdChoiceCount: 0,
  flatPreferenceCount: 1,
  unpreferredCount: 0,
  ngWarningCount: 1,
};
function fixture() {
  const tableSlots: TableSlot[] = [
    { tableIndex: 2, user: null, matches: [] },
    { tableIndex: 1, user: alice, matches: [first] },
    { tableIndex: 1, user: bob, matches: [warning] },
  ];
  return {
    winners: [alice, bob],
    casts: [alpha, beta],
    result: new Map([
      ['alice', [first]],
      ['@bob', [warning]],
    ]),
    tableSlots,
    scoreSummary: score,
    showExportActions: true,
  };
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function deferred() {
  let resolve: (value: string) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<string>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function settle() {
  await act(async () => {});
}

let restoreDom = () => {};
let downloads: Array<{ href: string; filename: string }> = [];
let blobs: Blob[] = [];
let revoke = vi.fn<(url: string) => void>();
beforeEach(() => {
  vi.resetAllMocks();
  boundary.png.mockResolvedValue('data:image/png;base64,cG5n');
  downloads = [];
  blobs = [];
  revoke = vi.fn<(url: string) => void>();
  restoreDom = installDomInteractionBoundary();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(blob: Blob) {
        blobs.push(blob);
        return 'blob:private-result';
      }
      static revokeObjectURL = revoke;
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ href: this.href, filename: this.download });
  });
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.restoreAllMocks();
});

describe('matching結果の表示・出力と失敗復帰', () => {
  it('キャスト別・table別で割当・NG警告・空席を表示し、同名でも異なるキャストIDを別行に保つ', () => {
    const { rerender } = render(<MatchingResultsView {...fixture()} />);
    const [castTable, tableTable] = screen.getAllByRole('table');
    expect(within(castTable).getAllByRole('row')).toHaveLength(3);
    expect(castTable.textContent).toContain('運営内の注意事項');
    expect(tableTable.textContent).toContain(expectedMessage('MatchingPage.emptySeat'));
    expect(screen.getByRole('alert').textContent).toBe(
      expectedMessage('MatchingPage.ngWarning', { count: 1 }),
    );

    const same = { ...beta, name: 'Alpha' };
    rerender(
      <MatchingResultsView
        {...fixture()}
        casts={[alpha, same]}
        result={
          new Map([
            ['alice', [first]],
            ['@bob', [{ ...warning, cast: same }]],
          ])
        }
        scoreSummary={{ ...score, ngWarningCount: 0 }}
        showExportActions={false}
      />,
    );
    const rows = within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Alice');
    expect(rows[0].textContent).not.toContain('Bob');
    expect(rows[1].textContent).toContain('Bob');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();

    rerender(
      <MatchingResultsView
        winners={[]}
        casts={[]}
        result={null}
        tableSlots={undefined}
        scoreSummary={null}
        showExportActions={false}
      />,
    );
    expect(screen.getByText(expectedMessage('MatchingPage.noMatchingResults'))).toBeTruthy();
  });

  it('PNG出力は実行中に他の出力を抑止し、失敗時はlockを解除して再試行を許可する', async () => {
    const pending = deferred();
    boundary.png
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('画像出力の失敗'))
      .mockResolvedValueOnce('data:image/png;base64,cG5n');
    render(<MatchingResultsView {...fixture()} />);
    click('MatchingPage.exportCastPngAriaLabel');
    click('MatchingPage.exportCastPngAriaLabel');
    expect(button('MatchingPage.exportCastPngAriaLabel')).toHaveProperty('disabled', true);
    expect(button('MatchingPage.exportTablePngAriaLabel')).toHaveProperty('disabled', true);
    await act(async () => {
      pending.resolve('data:image/png;base64,cG5n');
    });
    expect(boundary.png).toHaveBeenCalledOnce();
    expect(downloads[0]).toEqual({
      href: 'data:image/png;base64,cG5n',
      filename: `${expectedMessage('MatchingPage.castResultImageFileName')}.png`,
    });

    click('MatchingPage.exportTablePngAriaLabel');
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingPage.pngExportFailed'),
    );
    click('common.close');
    click('MatchingPage.exportTablePngAriaLabel');
    await settle();
    expect(downloads[1]).toEqual({
      href: 'data:image/png;base64,cG5n',
      filename: `${expectedMessage('MatchingPage.tableResultImageFileName')}.png`,
    });
  });

  it('TSV出力はUTF-8の割当内容を保存し、OS出力失敗でもURLを解放して再試行できる', async () => {
    render(<MatchingResultsView {...fixture()} />);
    fireEvent.change(
      screen.getByRole('textbox', { name: expectedMessage('MatchingPage.backupFileName') }),
      { target: { value: '任意の結果名' } },
    );
    click('MatchingPage.saveTsv');
    expect(downloads[0]).toEqual({ href: 'blob:private-result', filename: '任意の結果名.tsv' });
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:private-result');
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blobs[0]);
    });
    expect(text).toContain('Alpha');
    expect(text).toContain('Alice');
    expect(text).toContain('\r\n');
    expect(text.startsWith('\uFEFF')).toBe(false);

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementationOnce(() => {
      throw new Error('OS出力の失敗');
    });
    fireEvent.change(
      screen.getByRole('textbox', { name: expectedMessage('MatchingPage.backupFileName') }),
      { target: { value: '' } },
    );
    click('MatchingPage.saveTsv');
    expect(screen.getByRole('dialog').textContent).toContain(
      expectedMessage('MatchingPage.tsvExportFailed'),
    );
    expect(revoke).toHaveBeenCalledTimes(2);
    click('common.close');
    click('MatchingPage.saveTsv');
    expect(downloads[1].filename).toBe(
      `${expectedMessage('MatchingPage.defaultBackupFileName')}.tsv`,
    );
  });
});

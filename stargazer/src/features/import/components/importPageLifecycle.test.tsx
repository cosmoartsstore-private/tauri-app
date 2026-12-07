// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/config/constants';
import { createEmptyColumnMapping } from '@/features/import/utils/importFormat';
import * as mappingCache from '@/features/import/utils/importMappingCache';
import {
  getCachedImportColumnMapping,
  persistImportColumnMapping,
} from '@/features/import/utils/importMappingCache';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import { ImportPage, type ImportPageInitialData } from './ImportPage';

const onImport = vi.fn();
const onDraft = vi.fn();
const onBusy = vi.fn();
const headers = ['名前', 'X ID', '第1希望', '第2希望', '第3希望', 'VRChat', '備考'];
const tsv = `${headers.join('\t')}\nAlice\t@alice\tAlpha\tBeta\t\thttps://example.com/alice\t"追加\t情報"\nBob\tbob\tBeta\t\t\t\t`;
function initialData(): ImportPageInitialData {
  return {
    headers: [...headers],
    sourceRows: [
      {
        rowNumber: 1,
        cells: ['Alice', '@alice', 'Alpha', 'Beta', '', 'https://example.com/alice', '追加情報'],
      },
    ],
    fileName: 'initial.tsv',
    mapping: {
      name: 0,
      x_id: 1,
      cast1: 2,
      cast2: 3,
      cast3: 4,
      vrc_url: 5,
      castInputType: 'single',
    },
  };
}
function mount(initial?: ImportPageInitialData) {
  return render(
    <ImportPage
      onImportUsers={onImport}
      onDraftChange={onDraft}
      onBusyChange={onBusy}
      initialData={initial}
    />,
  );
}
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function settle() {
  await act(async () => {});
}
function input() {
  return document.querySelector('input[type="file"]') as HTMLInputElement;
}
function button(key: string, params?: Record<string, string | number>) {
  return screen.getByRole('button', { name: expectedMessage(key, params) });
}
async function click(key: string, params?: Record<string, string | number>) {
  fireEvent.click(button(key, params));
  await settle();
}
// File.textとOS pickerを境界とし、TSV解析・変換・preview・BrowserStorageは実装を通す。
function file(content: string | Promise<string> = tsv, name = 'applicants.tsv') {
  const selected = new File([], name, { type: 'text/tab-separated-values' });
  const text = vi.fn(() => Promise.resolve(content));
  Object.defineProperty(selected, 'text', { value: text });
  return { selected, text };
}
async function upload(selected = file()) {
  fireEvent.change(input(), { target: { files: [selected.selected] } });
  await settle();
  return selected;
}
function previewRow(name: string) {
  return screen.getByRole('row', { name: new RegExp(name) });
}
async function choose(label: string, columnIndex: number, columnHeaders = headers) {
  const trigger = screen.getByRole('combobox', { name: label });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const name =
    columnIndex < 0
      ? expectedMessage('ImportPage.unusedColumn')
      : expectedMessage('ImportPage.columnOption', {
          index: columnIndex + 1,
          label:
            columnHeaders[columnIndex] ||
            expectedMessage('ImportPage.columnLabel', { index: columnIndex + 1 }),
        });
  fireEvent.keyDown(await screen.findByRole('option', { name }), { key: 'Enter' });
  await settle();
  expect(screen.queryByRole('listbox')).toBeNull();
}
let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  restoreDom = installDomInteractionBoundary();
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.restoreAllMocks();
});

describe('TSV選択・解析と取込callback', () => {
  it('列設定の保存待ちでは取込・再選択・列変更を停止し、完了後に一度だけ指定した応募者を渡す', async () => {
    mount(initialData());
    const pending = deferred<boolean>();
    const saving = vi
      .spyOn(mappingCache, 'persistImportColumnMapping')
      .mockReturnValueOnce(pending.promise);
    await click('ImportPage.proceedToLottery');
    expect(onImport).not.toHaveBeenCalled();
    expect(button('ImportPage.proceedToLottery')).toHaveProperty('disabled', true);
    expect(input().disabled).toBe(true);
    expect(
      screen
        .getAllByRole('combobox')
        .every(
          (element) =>
            element.getAttribute('data-disabled') !== null ||
            element.getAttribute('disabled') !== null,
        ),
    ).toBe(true);
    expect(onBusy).toHaveBeenLastCalledWith(true);
    fireEvent.click(button('ImportPage.proceedToLottery'));
    expect(saving).toHaveBeenCalledOnce();
    await act(async () => {
      pending.resolve(true);
    });
    expect(onImport).toHaveBeenCalledOnce();
    expect(onImport.mock.calls[0][0][0]).toMatchObject({ name: 'Alice', x_id: 'alice' });
    expect(onImport.mock.calls[0][1]).toBe('lottery');
    expect(input().disabled).toBe(false);
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it('保存待ちに画面を破棄した場合、旧画面の応募者を取り込まずbusyを再通知しない', async () => {
    const view = mount(initialData());
    const pending = deferred<boolean>();
    vi.spyOn(mappingCache, 'persistImportColumnMapping').mockReturnValueOnce(pending.promise);
    await click('ImportPage.proceedToLottery');
    view.unmount();
    const calls = [...onBusy.mock.calls];
    await act(async () => {
      pending.resolve(true);
    });
    expect(onImport).not.toHaveBeenCalled();
    expect(onBusy.mock.calls).toEqual(calls);
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });
  it('未選択状態でpickerを開き、選択取消しではdraftと取込を開始しない', async () => {
    const view = mount();
    expect(screen.getByText(expectedMessage('ImportPage.previewEmpty'))).toBeTruthy();
    const picker = vi.spyOn(input(), 'click');
    await click('ImportPage.selectTsv');
    expect(picker).toHaveBeenCalledOnce();
    fireEvent.change(input(), { target: { files: [] } });
    await settle();
    expect(onImport).not.toHaveBeenCalled();
    expect(onDraft.mock.calls).toEqual([[false]]);
    expect(onBusy.mock.calls).toEqual([[false]]);
    view.unmount();
    expect(onDraft.mock.calls).toEqual([[false], [false]]);
    expect(onBusy.mock.calls).toEqual([[false], [false]]);
  });

  it('実際のTSV解析から氏名・X ID・希望順位・VRChat・追加列を取込callbackへ渡す', async () => {
    mount();
    const selected = await upload();
    expect(selected.text).toHaveBeenCalledOnce();
    expect(input().value).toBe('');
    expect(screen.getByText('applicants.tsv')).toBeTruthy();
    expect(previewRow('Alice').textContent).toContain('@alice');
    expect(previewRow('Bob').textContent).toContain('@bob');
    expect(button('ImportPage.proceedToLottery')).toHaveProperty('disabled', false);
    expect(getCachedImportColumnMapping(headers)).toBeNull();
    await click('ImportPage.importCount', { count: 2 });
    expect(onImport).toHaveBeenCalledWith(
      [
        {
          name: 'Alice',
          x_id: 'alice',
          casts: ['Alpha', 'Beta', ''],
          preference_mode: 'ranked',
          vrc_url: 'https://example.com/alice',
          raw_extra: [{ key: '備考', value: '追加\t情報' }],
        },
        {
          name: 'Bob',
          x_id: 'bob',
          casts: ['Beta', '', ''],
          preference_mode: 'ranked',
          vrc_url: '',
          raw_extra: [{ key: '備考', value: '' }],
        },
      ],
      undefined,
    );
    expect(getCachedImportColumnMapping(headers)).toMatchObject({
      name: 0,
      x_id: 1,
      cast1: 2,
      cast2: 3,
      cast3: 4,
      vrc_url: 5,
      castInputType: 'single',
    });
    expect(onDraft.mock.calls.at(-1)).toEqual([true]);
    expect(onBusy.mock.calls).toEqual([[false], [true], [false], [true], [false]]);
    await click('ImportPage.proceedToLottery');
    expect(onImport.mock.calls[1][1]).toBe('lottery');
    expect(onImport.mock.calls[1][0]).toEqual(onImport.mock.calls[0][0]);
  });

  it.each(['extension', 'empty', 'quotes', 'read'] as const)(
    '%sの不正ファイルを取込可能なdraftへ変換せず、原因を表示する',
    async (kind) => {
      mount(initialData());
      const selected = file(
        kind === 'empty' ? '' : kind === 'quotes' ? '名前\tX ID\n"Alice\talice' : tsv,
        kind === 'extension' ? 'invalid.csv' : 'invalid.tsv',
      );
      if (kind === 'read') selected.text.mockRejectedValueOnce(new Error('file読込不能'));
      await upload(selected);
      const key =
        kind === 'extension'
          ? 'ImportPage.invalidExtension'
          : kind === 'quotes'
            ? 'ImportPage.invalidQuotedField'
            : kind === 'read'
              ? 'ImportPage.readFailed'
              : 'ImportPage.noDataRows';
      expect(
        screen.getByText(
          expectedMessage(key, kind === 'quotes' ? { line: 2, column: 1 } : undefined),
        ),
      ).toBeTruthy();
      expect(screen.getByText(expectedMessage('ImportPage.previewEmpty'))).toBeTruthy();
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(onImport).not.toHaveBeenCalled();
      expect(getCachedImportColumnMapping(headers)).toBeNull();
      expect(onDraft.mock.calls.at(-1)).toEqual([false]);
      expect(onBusy.mock.calls.at(-1)).toEqual([false]);
      if (kind === 'extension') expect(selected.text).not.toHaveBeenCalled();
    },
  );

  it('初期draftを表示し、同じcomponentへのinitialData変更を再取込せずに保持する', async () => {
    const initial = initialData();
    const view = mount(initial);
    expect(screen.getByText('initial.tsv')).toBeTruthy();
    expect(previewRow('Alice')).toBeTruthy();
    expect(onDraft.mock.calls).toEqual([[true]]);
    view.rerender(
      <ImportPage
        onImportUsers={onImport}
        onDraftChange={onDraft}
        onBusyChange={onBusy}
        initialData={{ ...initial, fileName: 'other.tsv', sourceRows: [] }}
      />,
    );
    expect(screen.queryByText('other.tsv')).toBeNull();
    await click('ImportPage.importCount', { count: 1 });
    expect(onImport.mock.calls[0][0][0].name).toBe('Alice');
    await settle();
  });
});

describe('列設定・preview・本人確認の画面操作', () => {
  it('列未検出のX IDを選択すると取込可能になり、未使用へ戻すと操作を抑止する', async () => {
    mount();
    const unknownHeaders = ['列A', '列B'];
    await upload(file('列A\t列B\nAlice\talice'));
    expect(screen.getByText(expectedMessage('ImportPage.xIdColumnNotDetected'))).toBeTruthy();
    expect(button('ImportPage.importCount', { count: 0 })).toHaveProperty('disabled', true);
    await choose(expectedMessage('ImportPage.xIdLabel'), 1, unknownHeaders);
    await choose(expectedMessage('ImportPage.userNameLabel'), 0, unknownHeaders);
    expect(button('ImportPage.importCount', { count: 1 })).toHaveProperty('disabled', false);
    expect(previewRow('Alice').textContent).toContain('@alice');
    await choose(expectedMessage('ImportPage.xIdLabel'), -1, unknownHeaders);
    expect(button('ImportPage.importCount', { count: 0 })).toHaveProperty('disabled', true);
    expect(button('ImportPage.proceedToLottery')).toHaveProperty('disabled', true);
    await click('ImportPage.importCount', { count: 0 });
    expect(onImport).not.toHaveBeenCalled();
  });

  it('希望列と複数指定形式を画面で変更し、除外された列を追加情報として保持する', async () => {
    mount(initialData());
    await choose(expectedMessage('ImportPage.preferredCastColumn', { rank: 1 }), 3);
    expect(previewRow('Alice').textContent).not.toContain('Alpha');
    await choose(expectedMessage('ImportPage.vrchatLinkLabel'), -1);
    await click('ImportPage.unrankedCommaSeparated');
    expect(button('ImportPage.unrankedCommaSeparated').getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.queryByRole('combobox', {
        name: expectedMessage('ImportPage.preferredCastColumn', { rank: 2 }),
      }),
    ).toBeNull();
    expect(
      screen.getByRole('columnheader', { name: expectedMessage('ImportPage.preferredCasts') }),
    ).toBeTruthy();
    await click('ImportPage.importCount', { count: 1 });
    expect(onImport.mock.calls[0][0][0]).toMatchObject({
      casts: ['Beta'],
      preference_mode: 'flat',
      vrc_url: '',
      raw_extra: [
        { key: '第1希望', value: 'Alpha' },
        { key: '第3希望', value: '' },
        { key: 'VRChat', value: 'https://example.com/alice' },
        { key: '備考', value: '追加情報' },
      ],
    });
    await click('ImportPage.rankedColumns');
    expect(button('ImportPage.rankedColumns').getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.getByRole('combobox', {
        name: expectedMessage('ImportPage.preferredCastColumn', { rank: 2 }),
      }),
    ).toBeTruthy();
  });

  it('previewは先頭5行、全列dialogと取込callbackは元の全行を保持する', async () => {
    const initial = initialData();
    initial.sourceRows = Array.from({ length: 6 }, (_, index) => ({
      rowNumber: index + 1,
      cells: [`応募者${index}`, `user${index}`, 'Alpha', '', '', '', `追加値${index}`],
    }));
    mount(initial);
    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(5);
    expect(screen.queryByRole('row', { name: /応募者5/ })).toBeNull();
    await click('ImportPage.showAllColumns');
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(expectedMessage('ImportPage.rowCount', { count: 6 })),
    ).toBeTruthy();
    expect(within(dialog).getByRole('row', { name: /応募者5/ }).textContent).toContain('追加値5');
    await click('common.close');
    expect(screen.queryByRole('dialog')).toBeNull();
    await click('ImportPage.importCount', { count: 6 });
    expect(onImport.mock.calls[0][0]).toHaveLength(6);
    expect(onImport.mock.calls[0][0][5]).toMatchObject({
      name: '応募者5',
      x_id: 'user5',
      raw_extra: [{ key: '備考', value: '追加値5' }],
    });
    await settle();
  });

  it('全列dialogは元行番号・見出しなしの列・欠けたセルとX ID警告を区別する', async () => {
    const initial: ImportPageInitialData = {
      fileName: 'gaps.tsv',
      headers: ['', 'X ID'],
      mapping: { ...createEmptyColumnMapping(), name: 0, x_id: 1 },
      sourceRows: [
        { rowNumber: 7, cells: ['Alice', 'alice'] },
        { rowNumber: 10, cells: ['Bob', 'alice', '追加セル'] },
      ],
    };
    mount(initial);
    await click('ImportPage.showAllColumns');
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByRole('columnheader', {
        name: `1: ${expectedMessage('ImportPage.columnLabel', { index: 1 })}`,
      }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('columnheader', {
        name: `3: ${expectedMessage('ImportPage.columnLabel', { index: 3 })}`,
      }),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(expectedMessage('ImportPage.columnCount', { count: 3 })),
    ).toBeTruthy();
    const row = within(dialog).getByRole('rowheader', { name: '7' }).closest('tr');
    if (!row) throw new Error('expected row 7');
    const cells = within(row).getAllByRole('cell');
    expect(cells[0].className).not.toContain('Warn');
    expect(cells[1].className).toContain('Warn');
    expect(cells[2].textContent).toBe(expectedMessage('common.emptyMarker'));
    expect(
      within(dialog).getByRole('rowheader', { name: '10' }).closest('tr')?.textContent,
    ).toContain('追加セル');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['empty', 'duplicate'] as const)(
    'X IDの%sがある場合は取込だけを許可し、抽選遷移を抑止する',
    async (kind) => {
      const initial = initialData();
      initial.sourceRows[0].cells[1] = kind === 'empty' ? '' : 'alice';
      if (kind === 'duplicate') initial.sourceRows.push({ rowNumber: 2, cells: ['Bob', '@ALICE'] });
      mount(initial);
      expect(screen.getByText(expectedMessage('ImportPage.identityIssueSummary'))).toBeTruthy();
      expect(button('ImportPage.proceedToLottery')).toHaveProperty('disabled', true);
      await click('ImportPage.proceedToLottery');
      expect(onImport).not.toHaveBeenCalled();
      await click('ImportPage.importCount', { count: initial.sourceRows.length });
      expect(onImport).toHaveBeenCalledOnce();
      expect(onImport.mock.calls[0][1]).toBeUndefined();
      expect(onImport.mock.calls[0][0]).toHaveLength(initial.sourceRows.length);
      expect(previewRow('Alice').querySelector('[class*="Warn"]')).toBeTruthy();
      await settle();
    },
  );
});

describe('列設定cacheの再利用とStorage失敗', () => {
  it('列設定は取込時に保存し、同じ見出しの再選択でだけ再利用する', async () => {
    mount(initialData());
    await choose(expectedMessage('ImportPage.userNameLabel'), 6);
    expect(getCachedImportColumnMapping(headers)).toBeNull();
    await click('ImportPage.importCount', { count: 1 });
    expect(onImport.mock.calls[0][0][0].name).toBe('追加情報');
    await upload();
    expect(screen.getByRole('row', { name: /追加\s+情報/ })).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: expectedMessage('ImportPage.userNameLabel') })
        .textContent,
    ).toContain('備考');
    await upload(file('名前\tX ID\n別の応募者\tother'));
    expect(previewRow('別の応募者')).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: expectedMessage('ImportPage.userNameLabel') })
        .textContent,
    ).toContain('名前');
  });

  it('保存済みの複数指定列を復元し、重複名の除去と空希望をpreviewと取込で一致させる', async () => {
    const multipleHeaders = ['名前', 'X ID', '希望キャスト'];
    await persistImportColumnMapping(multipleHeaders, {
      ...createEmptyColumnMapping(),
      name: 0,
      x_id: 1,
      cast1: 2,
      castInputType: 'multiple',
    });
    mount();
    await upload(
      file('名前\tX ID\t希望キャスト\nAlice\talice\tAlpha,Beta,Alpha,,Gamma\nBob\tbob\t'),
    );
    expect(button('ImportPage.unrankedCommaSeparated').getAttribute('aria-pressed')).toBe('true');
    expect(within(previewRow('Alice')).getAllByText('Alpha')).toHaveLength(1);
    expect(within(previewRow('Alice')).getByText('Gamma')).toBeTruthy();
    await click('ImportPage.importCount', { count: 2 });
    expect(onImport.mock.calls[0][0]).toMatchObject([
      { casts: ['Alpha', 'Beta', 'Gamma'], preference_mode: 'flat' },
      { casts: [], preference_mode: 'flat' },
    ]);
  });

  it('cacheの破損・Storage読込/書込失敗でも見出し検出と応募者取込を継続する', async () => {
    localStorage.setItem(STORAGE_KEYS.IMPORT_COLUMN_MAPPINGS, '{破損');
    mount();
    await upload();
    expect(previewRow('Alice')).toBeTruthy();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage書込拒否');
    });
    await click('ImportPage.proceedToLottery');
    expect(onImport).toHaveBeenCalledOnce();
    expect(onImport.mock.calls[0][1]).toBe('lottery');
    expect(onImport.mock.calls[0][2]).toBe(expectedMessage('ImportPage.mappingSaveFailed'));
    expect(onImport.mock.calls[0][0][0]).toMatchObject({ name: 'Alice', x_id: 'alice' });
  });
});

describe('ファイル読込み世代と再選択・破棄', () => {
  it('読込み中は旧previewと列設定を破棄し、共有busyを通知して再選択を許可する', async () => {
    mount(initialData());
    await click('ImportPage.showAllColumns');
    const pending = deferred<string>();
    await upload(file(pending.promise, 'pending.tsv'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(button('ImportPage.readingTsv')).toHaveProperty('disabled', false);
    expect(input().nextElementSibling?.getAttribute('aria-busy')).toBe('true');
    expect(onDraft.mock.calls.at(-1)).toEqual([false]);
    expect(onBusy.mock.calls).toEqual([[false], [true]]);
    await act(async () => {
      pending.resolve(tsv);
    });
    expect(previewRow('Alice')).toBeTruthy();
    expect(screen.getByText('pending.tsv')).toBeTruthy();
    expect(onBusy.mock.calls).toEqual([[false], [true], [false]]);
    expect(onImport).not.toHaveBeenCalled();
  });

  it('旧読込みの完了・失敗と破棄後の完了は後続読込みやbusyを変更しない', async () => {
    mount();
    const previous = deferred<string>();
    const current = deferred<string>();
    await upload(file(previous.promise, 'previous.tsv'));
    await upload(file(current.promise, 'current.tsv'));
    await act(async () => {
      previous.reject(new Error('旧file読込不能'));
    });
    expect(button('ImportPage.readingTsv')).toBeTruthy();
    expect(screen.queryByText(expectedMessage('ImportPage.readFailed'))).toBeNull();
    expect(onBusy.mock.calls).toEqual([[false], [true]]);
    await act(async () => {
      current.resolve('名前\tX ID\n最新の応募者\tlatest');
    });
    expect(screen.getByText('current.tsv')).toBeTruthy();
    expect(previewRow('最新の応募者')).toBeTruthy();
    expect(screen.queryByRole('row', { name: /Alice/ })).toBeNull();
    cleanup();
    onDraft.mockClear();
    onBusy.mockClear();

    const view = mount();
    const pending = deferred<string>();
    await upload(file(pending.promise));
    view.unmount();
    const draftCalls = [...onDraft.mock.calls];
    const busyCalls = [...onBusy.mock.calls];
    await act(async () => {
      pending.resolve(tsv);
    });
    expect(onDraft.mock.calls).toEqual(draftCalls);
    expect(onBusy.mock.calls).toEqual(busyCalls);
    expect(onBusy.mock.calls.at(-1)).toEqual([false]);
    expect(onImport).not.toHaveBeenCalled();
  });
});

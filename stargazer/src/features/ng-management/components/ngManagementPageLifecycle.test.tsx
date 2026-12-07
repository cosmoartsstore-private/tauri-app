// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchingSettingsState } from '@/lib/matchingSettingsStorage';
import { flushPendingPageCommits, registerPendingPageCommit } from '@/lib/pageCommitRegistry';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, CautionUser } from '@/types/entities';
import { NgUserManagementPage } from './NgUserManagementPage';

const boundary = vi.hoisted(() => ({
  event: 'event' as string | null,
  generation: 1,
  casts: [] as CastBean[],
  users: [] as CautionUser[],
  update: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
  threshold: vi.fn(),
  open: vi.fn(),
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentEventConnectionGeneration: () => boundary.generation,
}));
vi.mock('@/lib/db/repositories/castRepository', () => ({
  updateCastFields: boundary.update,
}));
vi.mock('@/lib/db/repositories/cautionUserRepository', () => ({
  upsertCautionUser: boundary.upsert,
  deleteCautionUserByAccountId: boundary.remove,
}));
vi.mock('@/lib/tauri', () => ({ openExternalUrl: boundary.open }));
vi.mock('@/lib/matchingSettingsStorage', async (load) => ({
  ...(await load<typeof import('@/lib/matchingSettingsStorage')>()),
  persistEventCautionThreshold: boundary.threshold,
}));
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const [casts, setCasts] = useState<CastBean[]>(() => structuredClone(boundary.casts));
    const [matchingSettings, setMatchingSettings] = useState<MatchingSettingsState>(() => ({
      caution: { candidateThreshold: 2, cautionUsers: structuredClone(boundary.users) },
    }));
    return {
      casts,
      setCasts,
      matchingSettings,
      setMatchingSettings,
      currentEventName: boundary.event,
    };
  },
}));
let restoreDom = () => {};
let removeExtraCommit = () => {};
function makeCasts(): CastBean[] {
  return [
    {
      id: 1,
      name: 'Alpha',
      is_present: true,
      ng_entries: [
        { username: '共通人物', accountId: 'shared', notes: '保存済みメモ' },
        { accountId: 'fallback' },
        { username: '旧不正行', accountId: 'invalid/id' },
      ],
    },
    {
      id: 2,
      name: 'Beta',
      is_present: false,
      ng_entries: [{ username: '別名', accountId: 'shared' }],
    },
  ];
}
function deferred<T = void>() {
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
function input(key: string) {
  return screen.getByRole('textbox', {
    name: expectedMessage(`NgUserManagementPage.${key}`),
  }) as HTMLInputElement;
}
function tab(kind: 'castNgTab' | 'cautionTab') {
  return screen.getByRole('tab', { name: expectedMessage(`NgUserManagementPage.${kind}`) });
}
function clickButton(key: string, values?: Record<string, string | number>) {
  fireEvent.click(screen.getByRole('button', { name: expectedMessage(key, values) }));
}
function notice() {
  return screen.getByRole('dialog');
}
function closeNotice() {
  fireEvent.click(within(notice()).getByRole('button', { name: expectedMessage('common.close') }));
}
function editor(index = 0) {
  return screen.getAllByRole('textbox', {
    name: expectedMessage('EntryDetailsEditor.reasonAndNotes'),
  })[index] as HTMLTextAreaElement;
}
function fillForm(id = '@new_user') {
  fireEvent.change(input('usernamePlaceholder'), { target: { value: ' 名前 ' } });
  fireEvent.change(input('xIdPlaceholder'), { target: { value: id } });
  fireEvent.change(input('optionalReasonAndNotes'), { target: { value: ' 新しいメモ ' } });
}
beforeEach(() => {
  vi.resetAllMocks();
  boundary.event = 'event';
  boundary.generation = 1;
  boundary.casts = makeCasts();
  boundary.users = [{ username: '手動人物', accountId: 'manual', notes: '固定メモ' }];
  boundary.update.mockResolvedValue(undefined);
  boundary.upsert.mockResolvedValue(undefined);
  boundary.remove.mockResolvedValue(undefined);
  boundary.threshold.mockResolvedValue(undefined);
  boundary.open.mockResolvedValue(undefined);
  restoreDom = installDomInteractionBoundary();
  removeExtraCommit = () => {};
});
afterEach(async () => {
  removeExtraCommit();
  cleanup();
  await settle();
  restoreDom();
});

describe('NG管理画面から実際の状態hook・保存境界への接続', () => {
  it.each(['cast-ng', 'caution'] as const)(
    'IME変換確定のEnterでは%sの入力を保存せず、次のEnterで一度だけ登録する',
    async (kind) => {
      render(<NgUserManagementPage initialTab={kind} />);
      fillForm();
      const notes = input('optionalReasonAndNotes');
      notes.focus();
      fireEvent.compositionStart(notes);
      fireEvent.keyDown(notes, { key: 'Enter', isComposing: true });
      await settle();
      expect(boundary.update).not.toHaveBeenCalled();
      expect(boundary.upsert).not.toHaveBeenCalled();
      expect(notes.value).toBe(' 新しいメモ ');
      expect(input('xIdPlaceholder').value).toBe('@new_user');
      fireEvent.compositionEnd(notes);
      fireEvent.keyDown(notes, { key: 'Enter', isComposing: false });
      await settle();
      expect(kind === 'cast-ng' ? boundary.update : boundary.upsert).toHaveBeenCalledTimes(1);
      expect(input('xIdPlaceholder').value).toBe('');
    },
  );

  it('IME変換中のEnterでは注意閾値をblur保存せず、確定後のEnterで保存する', async () => {
    render(<NgUserManagementPage initialTab="caution" />);
    const field = screen.getByRole('spinbutton') as HTMLInputElement;
    field.focus();
    fireEvent.change(field, { target: { value: '3' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    await settle();
    expect(document.activeElement).toBe(field);
    expect(boundary.threshold).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter', isComposing: false });
    await settle();
    expect(boundary.threshold).toHaveBeenCalledExactlyOnceWith(3);
  });
  it('名簿・件数・選択を表示し、検索とキャスト変更を接続する', async () => {
    render(<NgUserManagementPage />);
    expect(tab('castNgTab').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /^Alpha\s*3$/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(editor().value).toBe('保存済みメモ');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ALP' } });
    expect(screen.queryByRole('button', { name: /^Beta\s*1$/ })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^Beta\s*1$/ }));
    await settle();
    expect(screen.getByRole('button', { name: /^Beta\s*1$/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(editor().value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: /^Beta\s*1$/ }));
    await settle();
    expect(boundary.update).not.toHaveBeenCalled();
  });

  it('名簿が空なら未選択の案内を表示し、追加フォームを出さない', () => {
    boundary.casts = [];
    render(<NgUserManagementPage />);
    expect(screen.getByText(expectedMessage('NgUserManagementPage.noCasts'))).toBeTruthy();
    expect(screen.getByText(expectedMessage('NgUserManagementPage.selectCastPrompt'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: expectedMessage('common.add') })).toBeNull();
  });

  it('NG追加の正規化した保存値と名簿更新へ接続する', async () => {
    render(<NgUserManagementPage />);
    fillForm();
    clickButton('common.add');
    await settle();
    expect(boundary.update).toHaveBeenCalledExactlyOnceWith(1, {
      ng_entries: [
        ...(makeCasts()[0].ng_entries ?? []),
        { username: '名前', accountId: 'new_user', notes: '新しいメモ' },
      ],
    });
    expect(screen.getByRole('button', { name: /^Alpha\s*4$/ })).toBeTruthy();
    expect(input('xIdPlaceholder').value).toBe('');
    expect(input('optionalReasonAndNotes').value).toBe('');
  });

  it('不正X IDを通知し、通知を閉じて修正した入力だけを保存する', async () => {
    render(<NgUserManagementPage />);
    fillForm('invalid/id');
    fireEvent.keyDown(input('optionalReasonAndNotes'), { key: 'Enter' });
    await settle();
    expect(notice().textContent).toContain(expectedMessage('NgUserManagementPage.invalidXId'));
    expect(boundary.update).not.toHaveBeenCalled();
    closeNotice();
    fireEvent.change(input('xIdPlaceholder'), { target: { value: 'corrected' } });
    clickButton('common.add');
    await settle();
    expect(boundary.update).toHaveBeenCalledTimes(1);
  });

  it('保存中の連打・タブ変更を拒否し、保存中に追加入力した値を保持する', async () => {
    const pending = deferred();
    boundary.update.mockReturnValueOnce(pending.promise);
    const busy = vi.fn();
    render(<NgUserManagementPage onBusyChange={busy} />);
    fillForm();
    const add = screen.getByRole('button', { name: expectedMessage('common.add') });
    act(() => {
      fireEvent.click(add);
      fireEvent.click(add);
    });
    expect(boundary.update).toHaveBeenCalledTimes(1);
    expect(tab('cautionTab')).toHaveProperty('disabled', true);
    expect(busy).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(tab('castNgTab'), { key: 'ArrowRight' });
    expect(tab('castNgTab').getAttribute('aria-selected')).toBe('true');
    fireEvent.change(input('optionalReasonAndNotes'), { target: { value: '次の入力' } });
    await act(async () => {
      pending.resolve();
    });
    expect(input('optionalReasonAndNotes').value).toBe('次の入力');
    expect(busy).toHaveBeenLastCalledWith(false);
    expect(tab('cautionTab')).toHaveProperty('disabled', false);
  });

  it('追加失敗で入力と旧名簿を保持し、再試行後にだけ新しい行を表示する', async () => {
    boundary.update.mockRejectedValueOnce(new Error('専用の保存失敗'));
    render(<NgUserManagementPage />);
    fillForm();
    clickButton('common.add');
    await settle();
    expect(notice().textContent).toContain(expectedMessage('NgUserManagementPage.addNgFailed'));
    closeNotice();
    expect(input('xIdPlaceholder').value).toBe('@new_user');
    expect(screen.getByRole('button', { name: /^Alpha\s*3$/ })).toBeTruthy();
    clickButton('common.add');
    await settle();
    expect(screen.getByRole('button', { name: /^Alpha\s*4$/ })).toBeTruthy();
    expect(boundary.update).toHaveBeenCalledTimes(2);
  });

  it.each(['success', 'failure'] as const)(
    'プロフィール起動の%sを確認後だけ実行し、取消しは起動しない',
    async (outcome) => {
      if (outcome === 'failure') boundary.open.mockRejectedValueOnce(new Error('外部起動不能'));
      render(<NgUserManagementPage />);
      const link = () =>
        screen.getByRole('button', {
          name: expectedMessage('NgUserManagementPage.openXAccountAriaLabel', {
            accountId: '@shared',
          }),
        });
      fireEvent.click(link());
      clickButton('common.cancel');
      expect(boundary.open).not.toHaveBeenCalled();
      fireEvent.click(link());
      clickButton('common.openLink');
      await settle();
      expect(boundary.open).toHaveBeenCalledExactlyOnceWith('https://x.com/shared');
      if (outcome === 'failure') {
        expect(notice().textContent).toContain(
          expectedMessage('NgUserManagementPage.openProfileFailed'),
        );
        closeNotice();
      } else expect(screen.queryByRole('dialog')).toBeNull();
      expect(
        screen.queryByRole('button', {
          name: expectedMessage('NgUserManagementPage.openXAccountAriaLabel', {
            accountId: '@invalid/id',
          }),
        }),
      ).toBeNull();
    },
  );

  it('NG削除の取消しは保存せず、確認後は選択した登録だけを除く', async () => {
    render(<NgUserManagementPage />);
    const remove = () =>
      screen.getByRole('button', {
        name: expectedMessage('NgUserManagementPage.deleteNgRegistrationAriaLabel', {
          label: '@shared',
        }),
      });
    fireEvent.click(remove());
    await settle();
    clickButton('common.cancel');
    expect(boundary.update).not.toHaveBeenCalled();
    fireEvent.click(remove());
    await settle();
    clickButton('common.delete');
    await settle();
    expect(boundary.update).toHaveBeenCalledExactlyOnceWith(1, {
      ng_entries: (makeCasts()[0].ng_entries ?? []).slice(1),
    });
    expect(screen.getByRole('button', { name: /^Alpha\s*2$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Beta\s*1$/ })).toBeTruthy();
  });

  it('未保存メモがあるキャスト変更を保留し、取消しでは下書き、破棄では移動を維持する', async () => {
    render(<NgUserManagementPage />);
    fireEvent.change(editor(), { target: { value: '未保存の下書き' } });
    fireEvent.click(screen.getByRole('button', { name: /^Beta\s*1$/ }));
    await settle();
    expect(notice().textContent).toContain(
      expectedMessage('NgUserManagementPage.unsavedNotesMessage'),
    );
    clickButton('common.cancel');
    await settle();
    expect(editor().value).toBe('未保存の下書き');
    fireEvent.click(screen.getByRole('button', { name: /^Beta\s*1$/ }));
    await settle();
    clickButton('NgUserManagementPage.discardUnsavedNotes');
    await settle();
    expect(screen.getByRole('button', { name: /^Beta\s*1$/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await expect(flushPendingPageCommits()).resolves.toBe(true);
    expect(boundary.update).not.toHaveBeenCalled();
  });

  it('未保存メモの破棄を許可した場合だけ、削除確認へ進む', async () => {
    render(<NgUserManagementPage />);
    fireEvent.change(editor(), { target: { value: '下書き' } });
    clickButton('NgUserManagementPage.deleteNgRegistrationAriaLabel', { label: '@shared' });
    await settle();
    clickButton('common.cancel');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(editor().value).toBe('下書き');
    clickButton('NgUserManagementPage.deleteNgRegistrationAriaLabel', { label: '@shared' });
    await settle();
    clickButton('NgUserManagementPage.discardUnsavedNotes');
    await settle();
    expect(notice().textContent).toContain(
      expectedMessage('NgUserManagementPage.deleteNgRegistrationTitle'),
    );
    clickButton('common.cancel');
    expect(editor().value).toBe('保存済みメモ');
    expect(boundary.update).not.toHaveBeenCalled();
  });

  it('メモのtrimした変更分だけを明示保存し、保存後は離脱確認を解除する', async () => {
    render(<NgUserManagementPage />);
    fireEvent.change(editor(), { target: { value: '  修正後  ' } });
    clickButton('EntryDetailsEditor.saveChanges');
    await settle();
    expect(boundary.update).toHaveBeenCalledExactlyOnceWith(1, {
      ng_entries: [
        { ...(makeCasts()[0].ng_entries ?? [])[0], notes: '修正後' },
        ...(makeCasts()[0].ng_entries ?? []).slice(1),
      ],
    });
    expect(editor().value).toBe('修正後');
    await expect(flushPendingPageCommits()).resolves.toBe(true);
  });

  it('メモ保存失敗では下書きを維持し、再試行の成功まで離脱確認を残す', async () => {
    boundary.update.mockRejectedValueOnce(new Error('メモ保存不能'));
    render(<NgUserManagementPage />);
    fireEvent.change(editor(), { target: { value: '保持する下書き' } });
    clickButton('EntryDetailsEditor.saveChanges');
    await settle();
    expect(notice().textContent).toContain(
      expectedMessage('NgUserManagementPage.detailsSaveFailed'),
    );
    closeNotice();
    expect(editor().value).toBe('保持する下書き');
    let leaving = Promise.resolve(true);
    act(() => {
      leaving = flushPendingPageCommits();
    });
    await settle();
    clickButton('common.cancel');
    await expect(leaving).resolves.toBe(false);
    clickButton('EntryDetailsEditor.saveChanges');
    await settle();
    await expect(flushPendingPageCommits()).resolves.toBe(true);
  });

  it('候補と手動登録を区別して表示し、候補追加後は候補から固定登録へ移す', async () => {
    render(<NgUserManagementPage initialTab="caution" />);
    expect(
      screen.getByText(expectedMessage('NgUserManagementPage.manualRegistration')),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', {
        name: `@shared ${expectedMessage('NgUserManagementPage.addToCaution')}`,
      }),
    );
    await settle();
    // 候補の表示名を本人照合へ混入させず、集計した名前は登録理由へ残す。
    expect(boundary.upsert).toHaveBeenCalledTimes(1);
    expect(boundary.upsert.mock.calls[0][0]).toMatchObject({
      accountId: 'shared',
      ngCastCount: 2,
      username: '@shared',
    });
    expect(boundary.upsert.mock.calls[0][0].notes).toContain('共通人物');
    expect(boundary.upsert.mock.calls[0][0].notes).toContain('別名');
    expect(
      screen.getByText(expectedMessage('NgUserManagementPage.candidateRegistration')),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: `@shared ${expectedMessage('NgUserManagementPage.addToCaution')}`,
      }),
    ).toBeNull();
  });

  it('要注意人物の手動追加を保存と表示へ接続する', async () => {
    render(<NgUserManagementPage initialTab="caution" />);
    fillForm();
    clickButton('NgUserManagementPage.registerCaution');
    await settle();
    expect(boundary.upsert.mock.calls[0][0]).toMatchObject({
      username: '名前',
      accountId: 'new_user',
      notes: '新しいメモ',
    });
    expect(input('xIdPlaceholder').value).toBe('');
    expect(screen.getByText('名前')).toBeTruthy();
  });

  it('要注意人物の登録解除は確認後に対象IDだけを削除する', async () => {
    render(<NgUserManagementPage initialTab="caution" />);
    const remove = () =>
      screen.getByRole('button', {
        name: expectedMessage('NgUserManagementPage.unregisterCautionAriaLabel', {
          accountId: '@manual',
        }),
      });
    fireEvent.click(remove());
    await settle();
    clickButton('common.cancel');
    expect(boundary.remove).not.toHaveBeenCalled();
    fireEvent.click(remove());
    await settle();
    clickButton('NgUserManagementPage.unregister');
    await settle();
    expect(boundary.remove).toHaveBeenCalledExactlyOnceWith('manual');
    expect(screen.queryByText('手動人物')).toBeNull();
  });

  it('要注意人物のメモを空文字で保存して消し、プロフィール確認も同じ行へ接続する', async () => {
    render(<NgUserManagementPage initialTab="caution" />);
    fireEvent.change(editor(), { target: { value: '' } });
    fireEvent.click(
      screen.getByRole('button', {
        name: `@manual ${expectedMessage('EntryDetailsEditor.saveChanges')}`,
      }),
    );
    await settle();
    expect(boundary.upsert.mock.calls[0][0]).toMatchObject({ accountId: 'manual', notes: '' });
    expect(editor().value).toBe('');
    clickButton('NgUserManagementPage.openXAccountAriaLabel', { accountId: '@manual' });
    clickButton('common.openLink');
    await settle();
    expect(boundary.open).toHaveBeenCalledExactlyOnceWith('https://x.com/manual');
  });

  it('閾値を変更した候補表示とblur・Enterによる保存、および不正値の差し戻しを接続する', async () => {
    render(<NgUserManagementPage initialTab="caution" />);
    const threshold = screen.getByRole('spinbutton', {
      name: expectedMessage('NgUserManagementPage.ngCastCount'),
    });
    for (const invalid of ['', '0', '-1', '1.5']) {
      fireEvent.change(threshold, { target: { value: invalid } });
      fireEvent.blur(threshold);
      await settle();
      expect(threshold).toHaveProperty('value', '2');
    }
    expect(boundary.threshold).not.toHaveBeenCalled();
    fireEvent.change(threshold, { target: { value: '3' } });
    expect(
      screen.getByText(expectedMessage('NgUserManagementPage.noCandidates', { threshold: 3 })),
    ).toBeTruthy();
    fireEvent.blur(threshold);
    await settle();
    expect(boundary.threshold).toHaveBeenLastCalledWith(3);
    fireEvent.change(threshold, { target: { value: '1' } });
    threshold.focus();
    fireEvent.keyDown(threshold, { key: 'Enter' });
    await settle();
    expect(boundary.threshold).toHaveBeenLastCalledWith(1);
  });

  it('タブ変更前に最新の閾値を保存し、保存失敗なら元のタブを維持する', async () => {
    boundary.threshold.mockRejectedValueOnce(new Error('閾値保存不能'));
    render(<NgUserManagementPage initialTab="caution" />);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
    fireEvent.mouseDown(tab('castNgTab'));
    fireEvent.click(tab('castNgTab'));
    await settle();
    expect(boundary.threshold).toHaveBeenCalledExactlyOnceWith(3);
    expect(notice().textContent).toContain(
      expectedMessage('NgUserManagementPage.thresholdSaveFailed'),
    );
    closeNotice();
    expect(tab('cautionTab').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(tab('castNgTab'));
    await settle();
    expect(tab('castNgTab').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('castNgTab'));
  });

  it('タブのキーボード操作を選択状態とfocusへ接続する', async () => {
    render(<NgUserManagementPage initialTab="cast-ng" />);
    const castTab = tab('castNgTab');
    const cautionTab = tab('cautionTab');
    castTab.focus();
    fireEvent.keyDown(castTab, { key: 'a' });
    expect(document.activeElement).toBe(castTab);
    fireEvent.keyDown(castTab, { key: 'ArrowRight' });
    await settle();
    expect(cautionTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(cautionTab);
    fireEvent.keyDown(cautionTab, { key: 'Home' });
    await settle();
    expect(castTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(castTab);
  });

  it.each([false, true])(
    '接続世代が変わった後の保存結果は成功・失敗とも新しい画面へ反映しない: failure=%s',
    async (failure) => {
      const pending = deferred();
      boundary.update.mockReturnValueOnce(pending.promise);
      const busy = vi.fn();
      render(<NgUserManagementPage onBusyChange={busy} />);
      fillForm();
      clickButton('common.add');
      await settle();
      expect(boundary.update).toHaveBeenCalledTimes(1);
      expect(busy).toHaveBeenLastCalledWith(true);
      boundary.generation += 1;
      await act(async () => {
        if (failure) pending.reject(new Error('旧接続の失敗'));
        else pending.resolve();
      });
      expect(screen.getByRole('button', { name: /^Alpha\s*3$/ })).toBeTruthy();
      expect(input('xIdPlaceholder').value).toBe('@new_user');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(busy).toHaveBeenLastCalledWith(false);
    },
  );

  it('外部の入力確定が失敗した場合はタブもキャストも変えず、unmountでbusy通知を解除する', async () => {
    const busy = vi.fn();
    const view = render(<NgUserManagementPage onBusyChange={busy} />);
    removeExtraCommit = registerPendingPageCommit(async () => false);
    fireEvent.click(tab('cautionTab'));
    await settle();
    expect(tab('castNgTab').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Beta\s*1$/ }));
    await settle();
    expect(screen.getByRole('button', { name: /^Alpha\s*3$/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    view.unmount();
    expect(busy).toHaveBeenLastCalledWith(false);
  });
});

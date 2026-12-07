// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createContext, useContext, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMON_SHORTCUT_LINKS } from '@/features/cast-management/utils/castManagementModel';
import { enqueueEventWrite } from '@/lib/db/repositories/commandContext';
import * as fileReading from '@/lib/fileReading';
import { flushPendingPageCommits } from '@/lib/pageCommitRegistry';
import type { AppContextType } from '@/stores/AppContext';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import type { CastBean, UserBean } from '@/types/entities';
import {
  CastDetailPanel,
  type CastDetailPanelProps,
} from './CastDetailPanel';
import { CastManagementPage } from './CastManagementPage';

const boundary = vi.hoisted(() => ({
  event: 'event' as string | null,
  uiEvent: 'event' as string | null,
  generation: 1,
  casts: [] as CastBean[],
  persisted: [] as CastBean[],
  native: vi.fn(),
  read: vi.fn(),
  open: vi.fn(),
  matchingRename: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) =>
    command === 'get_all_casts' ? boundary.read(command, args) : boundary.native(command, args),
}));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => boundary.event,
  getCurrentEventConnectionGeneration: () => boundary.generation,
  getCurrentConnectionGeneration: () => boundary.generation,
  getCurrentSessionTimestamp: () => 'session',
}));
vi.mock('@/lib/tauri', () => ({ openExternalUrl: boundary.open }));
type FixtureState = Pick<
  AppContextType,
  | 'casts'
  | 'setCasts'
  | 'applicants'
  | 'setApplicants'
  | 'currentWinners'
  | 'setCurrentWinners'
  | 'updateMatchingCastName'
  | 'currentEventName'
>;
const FixtureContext = createContext<FixtureState | null>(null);
let state: FixtureState;
vi.mock('@/stores/useAppContext', () => ({
  useAppContext: () => {
    const value = useContext(FixtureContext);
    if (value === null) throw new Error('キャストfixtureのContextがありません');
    return value;
  },
}));
function makeCasts(): CastBean[] {
  return [
    {
      id: 1,
      name: 'Alpha',
      aliases: ['A'],
      group_name: '一期生',
      is_present: true,
      memo: '既存の紹介',
      contact_urls: ['@alpha'],
    },
    { id: 2, name: 'Beta', aliases: ['B'], is_present: false },
  ];
}
function makeApplicants(): UserBean[] {
  return [
    {
      id: 1,
      name: '応募者',
      x_id: 'user',
      casts: ['Alpha', 'Beta'],
      cast_ids: [1, 2],
      preference_mode: 'ranked',
      raw_extra: [],
    },
    {
      id: 2,
      name: '別IDの希望',
      x_id: 'other',
      casts: ['Alpha'],
      cast_ids: [9],
      preference_mode: 'flat',
      raw_extra: [],
    },
  ];
}
// 画面・編集component・repository・書込みqueueを接続し、nativeとDB読取りの境界だけを置き換える。
function Harness({
  initialSelectedCastId = 1,
  onBusyChange,
}: {
  initialSelectedCastId?: number;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [casts, setCasts] = useState(() => structuredClone(boundary.casts));
  const [applicants, setApplicants] = useState(makeApplicants);
  const [currentWinners, setCurrentWinners] = useState(() => [makeApplicants()[0]]);
  state = {
    casts,
    setCasts,
    applicants,
    setApplicants,
    currentWinners,
    setCurrentWinners,
    updateMatchingCastName: boundary.matchingRename,
    currentEventName: boundary.uiEvent,
  };
  return (
    <FixtureContext.Provider value={state}>
      <CastManagementPage
        initialSelectedCastId={initialSelectedCastId}
        onBusyChange={onBusyChange}
      />
    </FixtureContext.Provider>
  );
}
function readCastsPayload() {
  return {
    casts: boundary.persisted.map((cast) => ({
      id: cast.id,
      name: cast.name,
      group_name: cast.group_name ?? null,
      is_attend: cast.is_present ? 1 : 0,
      photo_data_url: cast.photo_data_url ?? null,
      memo: cast.memo ?? null,
    })),
    aliases: boundary.persisted.flatMap((cast) =>
      (cast.aliases ?? []).map((alias) => ({ cast_id: cast.id, alias })),
    ),
    urls: boundary.persisted.flatMap((cast) =>
      (cast.contact_urls ?? []).map((url) => ({ cast_id: cast.id, url })),
    ),
    ng_entries: [],
  };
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
function textbox(key: string) {
  return screen.getByRole('textbox', { name: expectedMessage(key) }) as HTMLInputElement;
}
function addName() {
  return screen.getAllByRole('textbox', {
    name: expectedMessage('CastManagementPage.addCastPlaceholder'),
  })[0] as HTMLInputElement;
}
function editName() {
  return screen.getAllByRole('textbox', {
    name: expectedMessage('CastManagementPage.addCastPlaceholder'),
  })[1] as HTMLInputElement;
}
function button(key: string) {
  return screen.getByRole('button', { name: expectedMessage(key) });
}
function click(key: string) {
  fireEvent.click(button(key));
}
function contact(index = 1) {
  return screen.getByRole('textbox', {
    name: `${expectedMessage('CastManagementPage.contactLabel')}${index}`,
  }) as HTMLInputElement;
}
function alias(index = 1) {
  return screen.getByRole('textbox', {
    name: expectedMessage('CastManagementPage.aliasInputAriaLabel', { castName: 'Alpha', index }),
  }) as HTMLInputElement;
}
function castButton(name: string) {
  const selected = screen
    .getAllByRole('button', { name: new RegExp(`^${name}`) })
    .find((element) => element.hasAttribute('aria-pressed'));
  if (!selected) throw new Error(`名簿のキャストがありません: ${name}`);
  return selected;
}
function calls(command: string) {
  return boundary.native.mock.calls.filter(([name]) => name === command);
}
function patchCalls() {
  return calls('update_cast_fields_atomic');
}
function photoInput() {
  return document.querySelector('input[type="file"]') as HTMLInputElement;
}
function upload(name = 'photo.png') {
  fireEvent.change(photoInput(), {
    target: { files: [new File(['写真'], name, { type: 'image/png' })] },
  });
}
function changeAndBlur(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}
function alertContains(key: string, params?: Record<string, string | number>) {
  expect(screen.getByRole('dialog').textContent).toContain(expectedMessage(key, params));
}
let restoreDom = () => {};
beforeEach(() => {
  vi.resetAllMocks();
  boundary.event = 'event';
  boundary.uiEvent = 'event';
  boundary.generation = 1;
  boundary.casts = makeCasts();
  boundary.persisted = makeCasts();
  boundary.native.mockImplementation(async (command: string) =>
    command === 'insert_cast_atomic' ? 3 : undefined,
  );
  boundary.read.mockImplementation(async () => readCastsPayload());
  boundary.open.mockResolvedValue(undefined);
  restoreDom = installDomInteractionBoundary();
});
afterEach(async () => {
  cleanup();
  await settle();
  restoreDom();
  vi.restoreAllMocks();
});

describe('写真読込・保存の世代と再生成後のbusy', () => {
  it('実際のFileReaderが生成したdata URLを保存し、同じfileを再選択できる', async () => {
    const busy = vi.fn();
    render(<Harness onBusyChange={busy} />);
    const input = photoInput();
    const picker = vi.spyOn(input, 'click');
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('CastManagementPage.photoFrameAriaLabel', { castName: 'Alpha' }),
      }),
    );
    expect(picker).toHaveBeenCalledOnce();
    upload();
    expect(input.value).toBe('');
    const image = await screen.findByRole('img', { name: 'Alpha' });
    expect(patchCalls()[0][1]).toMatchObject({
      castId: 1,
      patch: { update_photo_data_url: true, photo_data_url: 'data:image/png;base64,5YaZ55yf' },
    });
    expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,5YaZ55yf');
    expect(image.getAttribute('src')).toBe(state.casts[0].photo_data_url);
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it('file未選択では読込と保存を開始しない', async () => {
    const read = vi.spyOn(fileReading, 'readFileAsDataUrl');
    render(<Harness />);
    fireEvent.change(photoInput(), { target: { files: [] } });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(patchCalls()).toHaveLength(0);
  });

  it.each(['read', 'write'] as const)(
    '写真の%s失敗は既存写真を維持して段階別に通知する',
    async (stage) => {
      boundary.casts[0].photo_data_url = 'data:image/png;base64,b2xk';
      const read = vi.spyOn(fileReading, 'readFileAsDataUrl');
      if (stage === 'read') read.mockRejectedValue(new Error('専用の読込失敗'));
      else {
        read.mockResolvedValue('data:image/png;base64,bmV3');
        boundary.native.mockRejectedValueOnce(new Error('専用の写真保存失敗'));
      }
      const busy = vi.fn();
      render(<Harness onBusyChange={busy} />);
      upload();
      await settle();
      alertContains(
        stage === 'read' ? 'common.imageReadFailed' : 'CastManagementPage.photoUpdateFailed',
      );
      expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,b2xk');
      expect(patchCalls()).toHaveLength(stage === 'read' ? 0 : 1);
      expect(busy.mock.calls).toEqual([[true], [false]]);
    },
  );

  it.each(['success', 'failure'] as const)(
    '古い写真読込の%sは最新写真を上書きせず通知もしない',
    async (kind) => {
      const first = deferred<string>();
      const second = deferred<string>();
      vi.spyOn(fileReading, 'readFileAsDataUrl')
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const busy = vi.fn();
      render(<Harness onBusyChange={busy} />);
      upload('old.png');
      upload('new.png');
      await act(async () => {
        second.resolve('data:image/png;base64,bmV3');
      });
      expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,bmV3');
      expect(busy.mock.calls).toEqual([[true]]);
      await act(async () => {
        if (kind === 'success') first.resolve('data:image/png;base64,b2xk');
        else first.reject(new Error('古い読込の失敗'));
      });
      expect(patchCalls()).toHaveLength(1);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,bmV3');
      expect(busy.mock.calls).toEqual([[true], [false]]);
    },
  );

  it('再生成前の読込と新しい写真保存の両方が終わるまで親busyを維持する', async () => {
    const old = deferred<string>();
    vi.spyOn(fileReading, 'readFileAsDataUrl')
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue('data:image/png;base64,bmV3');
    const firstBusy = vi.fn();
    const secondBusy = vi.fn();
    const view = render(<Harness onBusyChange={firstBusy} />);
    upload();
    view.unmount();
    render(<Harness onBusyChange={secondBusy} />);
    upload();
    await settle();
    expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,bmV3');
    expect(firstBusy.mock.calls).toEqual([[true]]);
    expect(secondBusy.mock.calls).toEqual([[true]]);
    await act(async () => {
      old.resolve('data:image/png;base64,b2xk');
    });
    expect(patchCalls()).toHaveLength(1);
    expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,bmV3');
    expect(firstBusy.mock.calls).toEqual([[true], [false]]);
    expect(secondBusy.mock.calls).toEqual([[true], [false]]);
  });

  it.each(['success', 'failure'] as const)(
    '古い写真保存の%sが最新選択へ到達しても表示を上書きしない',
    async (kind) => {
      const firstWrite = deferred();
      vi.spyOn(fileReading, 'readFileAsDataUrl')
        .mockResolvedValueOnce('data:image/png;base64,b2xk')
        .mockResolvedValueOnce('data:image/png;base64,bmV3');
      boundary.native.mockReturnValueOnce(firstWrite.promise);
      render(<Harness />);
      upload('old.png');
      await settle();
      upload('new.png');
      await settle();
      await act(async () => {
        if (kind === 'success') firstWrite.resolve();
        else firstWrite.reject(new Error('古い保存の失敗'));
      });
      expect(patchCalls()).toHaveLength(2);
      expect(state.casts[0].photo_data_url).toBe('data:image/png;base64,bmV3');
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(['read', 'write'] as const)(
    '接続世代変更後の写真%sは新しい画面へ反映しない',
    async (stage) => {
      const read = deferred<string>();
      const write = deferred();
      vi.spyOn(fileReading, 'readFileAsDataUrl').mockReturnValue(read.promise);
      boundary.native.mockReturnValue(write.promise);
      render(<Harness />);
      upload();
      if (stage === 'write')
        await act(async () => {
          read.resolve('data:image/png;base64,b2xk');
        });
      boundary.generation++;
      await act(async () => {
        if (stage === 'read') read.resolve('data:image/png;base64,b2xk');
        else write.resolve();
      });
      expect(state.casts[0].photo_data_url).toBeUndefined();
      expect(patchCalls()).toHaveLength(stage === 'read' ? 0 : 1);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(['read', 'write'] as const)(
    'unmount後の写真%s失敗は新しい画面へ通知を出さない',
    async (stage) => {
      const read = deferred<string>();
      const write = deferred();
      vi.spyOn(fileReading, 'readFileAsDataUrl').mockReturnValue(read.promise);
      boundary.native.mockReturnValue(write.promise);
      const busy = vi.fn();
      const view = render(<Harness onBusyChange={busy} />);
      upload();
      if (stage === 'write')
        await act(async () => {
          read.resolve('data:image/png;base64,b2xk');
        });
      view.unmount();
      await act(async () => {
        if (stage === 'read') read.reject(new Error('破棄後の読込失敗'));
        else write.reject(new Error('破棄後の保存失敗'));
      });
      expect(busy.mock.calls).toEqual([[true], [false]]);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );
});

describe('接続不一致・古い完了と画面確定の境界', () => {
  it.each(['no-ui-event', 'no-db-event', 'different-event'] as const)(
    '%sでは編集・追加・写真・削除のcommandを開始しない',
    async (kind) => {
      if (kind === 'no-ui-event') boundary.uiEvent = null;
      if (kind === 'no-db-event') boundary.event = null;
      if (kind === 'different-event') boundary.event = 'other';
      const read = vi.spyOn(fileReading, 'readFileAsDataUrl');
      render(<Harness />);
      fireEvent.change(addName(), { target: { value: 'Gamma' } });
      click('CastManagementPage.addCastAriaLabel');
      changeAndBlur(editName(), '変更名');
      changeAndBlur(textbox('CastManagementPage.groupLabel'), '変更group');
      fireEvent.change(contact(), { target: { value: '@changed' } });
      upload();
      click('CastManagementPage.deleteCast');
      click('common.delete');
      await settle();
      expect(boundary.native).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      expect(state.casts).toEqual(makeCasts());
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it.each(['add', 'delete', 'rename', 'group', 'alias'] as const)(
    '旧接続の%s成功は名簿へ反映せず、失敗通知も出さない',
    async (kind) => {
      const pending = deferred<number | undefined>();
      boundary.native.mockReturnValueOnce(pending.promise);
      const busy = vi.fn();
      render(<Harness onBusyChange={busy} />);
      if (kind === 'add') {
        fireEvent.change(addName(), { target: { value: 'Gamma' } });
        click('CastManagementPage.addCastAriaLabel');
      }
      if (kind === 'delete') {
        click('CastManagementPage.deleteCast');
        click('common.delete');
      }
      if (kind === 'rename') changeAndBlur(editName(), '変更名');
      if (kind === 'group') changeAndBlur(textbox('CastManagementPage.groupLabel'), '変更group');
      if (kind === 'alias') changeAndBlur(alias(), '変更名義');
      await settle();
      boundary.generation++;
      await act(async () => {
        pending.resolve(kind === 'add' ? 3 : undefined);
      });
      expect(state.casts).toEqual(makeCasts());
      expect(boundary.matchingRename).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(busy.mock.calls).toEqual([[true], [false]]);
    },
  );

  it.each(['add', 'delete', 'rename', 'group', 'alias'] as const)(
    '旧接続の%s失敗は現在画面へエラーを出さない',
    async (kind) => {
      const pending = deferred();
      boundary.native.mockReturnValueOnce(pending.promise);
      render(<Harness />);
      if (kind === 'add') {
        fireEvent.change(addName(), { target: { value: 'Gamma' } });
        click('CastManagementPage.addCastAriaLabel');
      }
      if (kind === 'delete') {
        click('CastManagementPage.deleteCast');
        click('common.delete');
      }
      if (kind === 'rename') changeAndBlur(editName(), '変更名');
      if (kind === 'group') changeAndBlur(textbox('CastManagementPage.groupLabel'), '変更group');
      if (kind === 'alias') changeAndBlur(alias(), '変更名義');
      await settle();
      boundary.event = 'other';
      await act(async () => {
        pending.reject(new Error('旧eventの更新失敗'));
      });
      expect(state.casts).toEqual(makeCasts());
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  it('group・memoの保存を順に完了してから別キャストへ切り替える', async () => {
    render(<Harness />);
    fireEvent.change(textbox('CastManagementPage.groupLabel'), { target: { value: '更新group' } });
    click('CastManagementPage.editProfileAriaLabel');
    fireEvent.change(textbox('CastManagementPage.profileLabel'), {
      target: { value: '更新プロフィール' },
    });
    fireEvent.click(castButton('Beta'));
    await settle();
    expect(patchCalls()).toHaveLength(2);
    expect(patchCalls()[0][1]).toMatchObject({
      castId: 1,
      patch: { update_group_name: true, group_name: '更新group' },
    });
    expect(patchCalls()[1][1]).toMatchObject({
      castId: 1,
      patch: { update_memo: true, memo: '更新プロフィール' },
    });
    expect(state.casts[0]).toMatchObject({ group_name: '更新group', memo: '更新プロフィール' });
    expect(editName().value).toBe('Beta');
  });

  it('IME変換確定のEnterでは別名義の編集を終えず、確定後のEnterで保存する', async () => {
    render(<Harness />);
    const field = alias();
    field.focus();
    fireEvent.change(field, { target: { value: '変換中の別名義' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    await settle();
    expect(document.activeElement).toBe(field);
    expect(patchCalls()).toHaveLength(0);
    expect(field.value).toBe('変換中の別名義');
    fireEvent.keyDown(field, { key: 'Enter', isComposing: false });
    await settle();
    expect(state.casts[0].aliases).toEqual(['変換中の別名義']);
    expect(patchCalls()).toHaveLength(1);
  });

  it('IME変換確定のEnterでは別名義を追加せず、確定後のEnterで一度だけ追加する', async () => {
    render(<Harness />);
    const field = textbox('CastManagementPage.addAliasPlaceholder');
    field.focus();
    fireEvent.change(field, { target: { value: '新しい別名義' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    await settle();
    expect(patchCalls()).toHaveLength(0);
    expect(field.value).toBe('新しい別名義');
    fireEvent.keyDown(field, { key: 'Enter', isComposing: false });
    await settle();
    expect(state.casts[0].aliases).toEqual(['A', '新しい別名義']);
    expect(patchCalls()).toHaveLength(1);
  });

  it('別名義のEnter確定はblurと同じ保存を呼び、画面破棄後はcommitを解除する', async () => {
    const view = render(<Harness />);
    const input = alias();
    input.focus();
    fireEvent.change(input, { target: { value: '変更名義' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(patchCalls()).toHaveLength(1);
    expect(state.casts[0].aliases).toEqual(['変更名義']);
    view.unmount();
    await act(async () => {
      expect(await flushPendingPageCommits()).toBe(true);
    });
    expect(patchCalls()).toHaveLength(1);
  });

  it('旧キャスト削除の完了時に別のキャストを選択していても選択を維持する', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    render(<Harness />);
    click('CastManagementPage.deleteCast');
    click('common.delete');
    await settle();
    fireEvent.click(castButton('Beta'));
    await settle();
    await act(async () => {
      pending.resolve();
    });
    expect(state.casts).toEqual([makeCasts()[1]]);
    expect(editName().value).toBe('Beta');
  });

  it('別名義の保存中に画面を破棄してもbusyを解除し、追加UIへ結果を送らない', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    const busy = vi.fn();
    const view = render(<Harness onBusyChange={busy} />);
    const input = textbox('CastManagementPage.addAliasPlaceholder');
    fireEvent.change(input, { target: { value: 'A2' } });
    click('common.add');
    await settle();
    view.unmount();
    await act(async () => {
      pending.resolve();
    });
    expect(busy.mock.calls).toEqual([[true], [false]]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('連絡先の先行表示・失敗復元と外部リンク', () => {
  it('空欄追加は画面内だけに保持し、入力時に全連絡先をtrimして保存する', async () => {
    render(<Harness />);
    click('CastManagementPage.addContact');
    expect(state.casts[0].contact_urls).toEqual(['@alpha', '']);
    expect(patchCalls()).toHaveLength(0);
    fireEvent.change(contact(2), { target: { value: '  https://example.com/contact  ' } });
    await settle();
    expect(state.casts[0].contact_urls).toEqual(['@alpha', 'https://example.com/contact']);
    expect(patchCalls()[0][1]).toMatchObject({
      patch: { update_contact_urls: true, contact_urls: ['@alpha', 'https://example.com/contact'] },
    });
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('CastManagementPage.deleteContactAriaLabel', { index: 2 }),
      }),
    );
    await settle();
    expect(state.casts[0].contact_urls).toEqual(['@alpha']);
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('CastManagementPage.deleteContactAriaLabel', { index: 1 }),
      }),
    );
    await settle();
    expect(state.casts[0].contact_urls).toBeUndefined();
    expect(contact().value).toBe('');
    expect(patchCalls()[2][1]).toMatchObject({ patch: { contact_urls: [] } });
  });

  it('保存中は先行表示し、失敗ではrepositoryから読み直してDBの値へ戻す', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    const busy = vi.fn();
    render(<Harness onBusyChange={busy} />);
    fireEvent.change(contact(), { target: { value: 'https://example.com/new' } });
    await settle();
    expect(state.casts[0].contact_urls).toEqual(['https://example.com/new']);
    expect(boundary.read).not.toHaveBeenCalled();
    await act(async () => {
      pending.reject(new Error('連絡先の保存失敗'));
    });
    expect(boundary.read).toHaveBeenCalledTimes(1);
    expect(state.casts).toEqual(makeCasts());
    alertContains('CastManagementPage.contactRollback');
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it('保存失敗後の再読込も失敗した場合は先行表示を維持し、未保存を通知する', async () => {
    boundary.native.mockRejectedValueOnce(new Error('連絡先の保存失敗'));
    boundary.read.mockRejectedValue(new Error('専用DBの読込失敗'));
    render(<Harness />);
    fireEvent.change(contact(), { target: { value: '@new' } });
    await settle();
    expect(state.casts[0].contact_urls).toEqual(['@new']);
    alertContains('CastManagementPage.contactSaveFailed');
    expect(boundary.read).toHaveBeenCalledTimes(1);
  });

  it('古い連絡先保存の失敗は、その後の同じキャストへの入力を復元で消さない', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    render(<Harness />);
    fireEvent.change(contact(), { target: { value: '@first' } });
    await settle();
    fireEvent.change(contact(), { target: { value: '@second' } });
    await settle();
    await act(async () => {
      pending.reject(new Error('古い連絡先の失敗'));
    });
    expect(patchCalls()).toHaveLength(2);
    expect(state.casts[0].contact_urls).toEqual(['@second']);
    expect(boundary.read).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('再読込中に同じキャストの入力が更新された場合、古い復元を破棄する', async () => {
    const rows = deferred<ReturnType<typeof readCastsPayload>>();
    boundary.native.mockRejectedValueOnce(new Error('連絡先の保存失敗'));
    boundary.read.mockImplementationOnce(() => rows.promise);
    render(<Harness />);
    fireEvent.change(contact(), { target: { value: '@failed' } });
    await settle();
    expect(boundary.read).toHaveBeenCalledTimes(1);
    fireEvent.change(contact(), { target: { value: '@latest' } });
    await settle();
    await act(async () => {
      rows.resolve(readCastsPayload());
    });
    expect(state.casts[0].contact_urls).toEqual(['@latest']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('復元の読取中に別のevent書込みが入った場合、新しいDB状態で再読込する', async () => {
    const rows = deferred<ReturnType<typeof readCastsPayload>>();
    boundary.native.mockRejectedValueOnce(new Error('連絡先の保存失敗'));
    boundary.read.mockImplementationOnce(() => rows.promise);
    render(<Harness />);
    fireEvent.change(contact(), { target: { value: '@failed' } });
    await settle();
    const oldRows = readCastsPayload();
    await act(async () => {
      await enqueueEventWrite('event', async () => {
        boundary.persisted[0].group_name = '保存されたgroup';
      });
      rows.resolve(oldRows);
    });
    expect(boundary.read).toHaveBeenCalledTimes(2);
    expect(state.casts[0].group_name).toBe('保存されたgroup');
    expect(state.casts[0].contact_urls).toEqual(['@alpha']);
    alertContains('CastManagementPage.contactRollback');
  });

  it('失敗後の復元は他のevent書込みが完了するまでDBを読まない', async () => {
    const failed = deferred();
    const other = deferred();
    boundary.native.mockReturnValueOnce(failed.promise);
    render(<Harness />);
    fireEvent.change(contact(), { target: { value: '@failed' } });
    await settle();
    const queued = enqueueEventWrite('event', () => other.promise);
    await act(async () => {
      failed.reject(new Error('連絡先の保存失敗'));
    });
    expect(boundary.read).not.toHaveBeenCalled();
    await act(async () => {
      other.resolve();
      await queued;
    });
    expect(boundary.read).toHaveBeenCalledTimes(1);
    alertContains('CastManagementPage.contactRollback');
  });

  it.each(['before-read', 'during-read'] as const)(
    '接続が%sで変わった復元は新しいeventへ反映しない',
    async (stage) => {
      const failure = deferred();
      const rows = deferred<ReturnType<typeof readCastsPayload>>();
      boundary.native.mockReturnValueOnce(failure.promise);
      boundary.read.mockImplementationOnce(() => rows.promise);
      render(<Harness />);
      fireEvent.change(contact(), { target: { value: '@failed' } });
      await settle();
      if (stage === 'before-read') boundary.generation++;
      await act(async () => {
        failure.reject(new Error('連絡先の保存失敗'));
      });
      if (stage === 'during-read') boundary.generation++;
      await act(async () => {
        rows.resolve(readCastsPayload());
      });
      expect(state.casts[0].contact_urls).toEqual(['@failed']);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(boundary.read).toHaveBeenCalledTimes(stage === 'before-read' ? 0 : 1);
    },
  );

  it('開ける連絡先は正規化URLを開き、開けない連絡先は外部起動を無効化する', async () => {
    boundary.casts[0].contact_urls = ['@alpha', 'http://example.com'];
    render(<Harness />);
    const group = screen.getByRole('group', {
      name: expectedMessage('CastManagementPage.contactLabel'),
    });
    expect(within(group).getByText(expectedMessage('CastManagementPage.xMarker'))).toBeTruthy();
    fireEvent.click(
      within(group).getByRole('button', {
        name: `${expectedMessage('CastManagementPage.contactLabel')}1: ${expectedMessage('common.openLink')}`,
      }),
    );
    await settle();
    expect(boundary.open).toHaveBeenCalledExactlyOnceWith('https://x.com/alpha');
    const blocked = screen.getByRole('button', {
      name: `${expectedMessage('CastManagementPage.contactLabel')}2: ${expectedMessage('CastManagementPage.openLinkHint')}`,
    });
    expect(blocked).toHaveProperty('disabled', true);
    fireEvent.click(blocked);
    await settle();
    expect(boundary.open).toHaveBeenCalledTimes(1);
  });

  it('連絡先の外部起動失敗と共通shortcutの起動・失敗を通知する', async () => {
    boundary.open.mockRejectedValueOnce(new Error('専用の外部起動失敗'));
    render(<Harness />);
    fireEvent.click(
      screen.getByRole('button', {
        name: `${expectedMessage('CastManagementPage.contactLabel')}1: ${expectedMessage('common.openLink')}`,
      }),
    );
    await settle();
    alertContains('CastManagementPage.openContactFailed');
    click('common.close');
    expect(state.casts[0].contact_urls).toEqual(['@alpha']);
    const shortcut = COMMON_SHORTCUT_LINKS[0];
    const open = screen.getByRole('button', {
      name: expectedMessage('CastManagementPage.openShortcutAriaLabel', {
        shortcut: shortcut.label,
      }),
    });
    fireEvent.click(open);
    await settle();
    expect(boundary.open).toHaveBeenLastCalledWith(shortcut.url);
    boundary.open.mockRejectedValueOnce(new Error('shortcutの起動失敗'));
    fireEvent.click(open);
    await settle();
    alertContains('CastManagementPage.openShortcutFailed', { shortcut: shortcut.label });
  });
});

describe('キャスト名簿の登録・選択・削除と正式名変更', () => {
  it('正式名・別名義を検索し、選択対象と空の詳細を表示する', async () => {
    render(<Harness initialSelectedCastId={99} />);
    expect(screen.getByText(expectedMessage('CastManagementPage.selectCastPrompt'))).toBeTruthy();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: ' b ' } });
    expect(castButton('Beta').getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: /^Alpha/ })).toBeNull();
    fireEvent.click(castButton('Beta'));
    await settle();
    expect(editName().value).toBe('Beta');
    expect(castButton('Beta').getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(search, { target: { value: '未登録' } });
    expect(screen.getByText(expectedMessage('CastManagementPage.noCasts'))).toBeTruthy();
    fireEvent.change(search, { target: { value: '' } });
    expect(castButton('Alpha')).toBeTruthy();
  });

  it('新規登録はtrimした正式名と空の任意項目をcommandへ渡し、返却IDを選択する', async () => {
    render(<Harness />);
    fireEvent.change(addName(), { target: { value: '  Gamma  ' } });
    click('CastManagementPage.addCastAriaLabel');
    await settle();
    expect(calls('insert_cast_atomic')).toEqual([
      [
        'insert_cast_atomic',
        {
          eventName: 'event',
          cast: {
            name: 'Gamma',
            aliases: [],
            is_present: false,
            contact_urls: [],
            ng_entries: [],
            group_name: null,
            photo_data_url: null,
            memo: null,
          },
        },
      ],
    ]);
    expect(state.casts[2]).toEqual({ id: 3, name: 'Gamma', is_present: false });
    expect(editName().value).toBe('Gamma');
    expect(addName().value).toBe('');
  });

  it('正式名の競合はDB更新前に表示し、空の追加入力ではcommandを発行しない', async () => {
    render(<Harness />);
    fireEvent.change(addName(), { target: { value: '   ' } });
    click('CastManagementPage.addCastAriaLabel');
    await settle();
    expect(calls('insert_cast_atomic')).toHaveLength(0);
    fireEvent.change(addName(), { target: { value: 'Alpha' } });
    click('CastManagementPage.addCastAriaLabel');
    await settle();
    alertContains('CastManagementPage.formalNameInUse', { name: 'Alpha' });
    expect(calls('insert_cast_atomic')).toHaveLength(0);
    click('common.close');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('追加失敗は入力を残し、連続submitを抑止して再試行できる', async () => {
    const pending = deferred<number>();
    boundary.native.mockReturnValueOnce(pending.promise);
    const busy = vi.fn();
    render(<Harness onBusyChange={busy} />);
    fireEvent.change(addName(), { target: { value: 'Gamma' } });
    const addForm = addName().closest('form');
    if (!addForm) throw new Error('expected add form');
    fireEvent.submit(addForm);
    fireEvent.submit(addForm);
    await settle();
    expect(addName()).toHaveProperty('disabled', true);
    await act(async () => {
      pending.reject(new Error('専用の追加失敗'));
    });
    expect(calls('insert_cast_atomic')).toHaveLength(1);
    alertContains('CastManagementPage.addFailed');
    expect(busy.mock.calls).toEqual([[true], [false]]);
    click('common.close');
    expect(addName().value).toBe('Gamma');
    click('CastManagementPage.addCastAriaLabel');
    await settle();
    expect(state.casts).toHaveLength(3);
  });

  it('削除確認の取消しはDBと名簿を保持し、確定は選択したIDだけを除く', async () => {
    render(<Harness />);
    click('CastManagementPage.deleteCast');
    alertContains('CastManagementPage.deleteConfirmMessage', { castName: 'Alpha' });
    click('common.cancel');
    expect(calls('delete_cast_atomic')).toHaveLength(0);
    click('CastManagementPage.deleteCast');
    click('common.delete');
    await settle();
    expect(calls('delete_cast_atomic')).toEqual([
      ['delete_cast_atomic', { eventName: 'event', castId: 1 }],
    ]);
    expect(state.casts).toEqual([makeCasts()[1]]);
    expect(screen.getByText(expectedMessage('CastManagementPage.selectCastPrompt'))).toBeTruthy();
  });

  it('削除失敗は対象を維持して通知する', async () => {
    boundary.native.mockRejectedValueOnce(new Error('専用の削除失敗'));
    render(<Harness />);
    click('CastManagementPage.deleteCast');
    click('common.delete');
    await settle();
    alertContains('CastManagementPage.deleteFailed');
    expect(state.casts).toEqual(makeCasts());
  });

  it('正式名の変更は安定IDが一致する応募者・当選者・matchingだけへ反映する', async () => {
    render(<Harness />);
    changeAndBlur(editName(), '  Alpha改  ');
    await settle();
    expect(calls('rename_cast_atomic')).toEqual([
      ['rename_cast_atomic', { eventName: 'event', castId: 1, newName: 'Alpha改' }],
    ]);
    expect(editName().value).toBe('Alpha改');
    expect(state.applicants[0].casts).toEqual(['Alpha改', 'Beta']);
    expect(state.applicants[0].cast_ids).toEqual([1, 2]);
    expect(state.applicants[1].casts).toEqual(['Alpha']);
    expect(state.currentWinners[0].casts).toEqual(['Alpha改', 'Beta']);
    expect(boundary.matchingRename).toHaveBeenCalledExactlyOnceWith(1, 'Alpha改');
  });

  it('正式名の空入力と競合は保存せず元の表示へ戻す', async () => {
    render(<Harness />);
    changeAndBlur(editName(), '');
    await settle();
    expect(calls('rename_cast_atomic')).toHaveLength(0);
    expect(editName().value).toBe('Alpha');
    changeAndBlur(editName(), 'Beta');
    await settle();
    alertContains('CastManagementPage.formalNameInUse', { name: 'Beta' });
    click('common.close');
    expect(calls('rename_cast_atomic')).toHaveLength(0);
    expect(state.casts[0].name).toBe('Alpha');
    expect(editName().value).toBe('Alpha');
  });

  it('同じ正式名は空白だけを正規化し、保存失敗では元の正式名を維持する', async () => {
    render(<Harness />);
    changeAndBlur(editName(), '  Alpha  ');
    await settle();
    expect(editName().value).toBe('Alpha');
    expect(calls('rename_cast_atomic')).toHaveLength(0);
    boundary.native.mockRejectedValueOnce(new Error('専用の変更失敗'));
    changeAndBlur(editName(), '更新名');
    await settle();
    alertContains('CastManagementPage.renameFailed');
    click('common.close');
    expect(editName().value).toBe('Alpha');
    expect(state.currentWinners[0].casts[0]).toBe('Alpha');
    expect(boundary.matchingRename).not.toHaveBeenCalled();
  });

  it('選択変更は名称・group・memoの確定を待ち、失敗した入力がある間は移動しない', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    render(<Harness />);
    fireEvent.change(editName(), { target: { value: '変更名' } });
    fireEvent.click(castButton('Beta'));
    await settle();
    expect(editName().value).toBe('変更名');
    expect(castButton('Alpha').getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      pending.reject(new Error('選択前保存の失敗'));
    });
    alertContains('CastManagementPage.renameFailed');
    click('common.close');
    expect(editName().value).toBe('Alpha');
    fireEvent.click(castButton('Beta'));
    await settle();
    expect(editName().value).toBe('Beta');
  });

  it('同じ名称commitへのblurと画面確定は一つの保存を共有する', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    render(<Harness />);
    changeAndBlur(editName(), '変更名');
    let flush: Promise<boolean> | undefined;
    act(() => {
      flush = flushPendingPageCommits();
    });
    await settle();
    expect(calls('rename_cast_atomic')).toHaveLength(1);
    await act(async () => {
      pending.resolve();
      expect(await flush).toBe(true);
    });
  });

  it('event変更では編集中の別名義・削除確認を破棄し、指定された選択を復元する', async () => {
    const view = render(<Harness />);
    fireEvent.change(textbox('CastManagementPage.addAliasPlaceholder'), {
      target: { value: '下書き' },
    });
    click('CastManagementPage.deleteCast');
    boundary.event = 'new';
    boundary.uiEvent = 'new';
    boundary.generation++;
    view.rerender(<Harness initialSelectedCastId={2} />);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(editName().value).toBe('Beta');
    expect(textbox('CastManagementPage.addAliasPlaceholder').value).toBe('');
  });
});

describe('group・プロフィールと別名義の入力確定', () => {
  it.each([
    ['  更新group  ', '更新group'],
    ['   ', undefined],
  ] as const)('group入力%sはtrimまたは未指定を保存する', async (input, expected) => {
    render(<Harness />);
    changeAndBlur(textbox('CastManagementPage.groupLabel'), input);
    await settle();
    expect(patchCalls()[0][1]).toMatchObject({
      eventName: 'event',
      castId: 1,
      patch: {
        update_group_name: true,
        group_name: expected ?? null,
        update_aliases: false,
        update_contact_urls: false,
      },
    });
    expect(state.casts[0].group_name).toBe(expected);
    expect(textbox('CastManagementPage.groupLabel').value).toBe(expected ?? '');
  });

  it('未変更のgroupは保存せず、更新失敗では元のgroupへ戻る', async () => {
    render(<Harness />);
    changeAndBlur(textbox('CastManagementPage.groupLabel'), ' 一期生 ');
    await settle();
    expect(patchCalls()).toHaveLength(0);
    expect(textbox('CastManagementPage.groupLabel').value).toBe('一期生');
    boundary.native.mockRejectedValueOnce(new Error('group保存の失敗'));
    changeAndBlur(textbox('CastManagementPage.groupLabel'), '失敗group');
    await settle();
    alertContains('CastManagementPage.updateFailed');
    click('common.close');
    expect(textbox('CastManagementPage.groupLabel').value).toBe('一期生');
    expect(state.casts[0].group_name).toBe('一期生');
  });

  it.each([
    ['  更新した紹介  ', '更新した紹介'],
    ['   ', undefined],
  ] as const)('プロフィール%sは確定後に表示へ戻る', async (value, expected) => {
    render(<Harness />);
    click('CastManagementPage.editProfileAriaLabel');
    changeAndBlur(textbox('CastManagementPage.profileLabel'), value);
    await settle();
    expect(patchCalls()[0][1]).toMatchObject({
      castId: 1,
      patch: { update_memo: true, memo: expected ?? null },
    });
    expect(state.casts[0].memo).toBe(expected);
    expect(
      screen.queryByRole('textbox', { name: expectedMessage('CastManagementPage.profileLabel') }),
    ).toBeNull();
    expect(
      screen.getByRole('button', {
        name: expected ?? expectedMessage('CastManagementPage.profilePrompt'),
      }),
    ).toBeTruthy();
  });

  it('プロフィールの変更なしは保存せず、失敗した下書きは再保存できる', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '既存の紹介' }));
    fireEvent.blur(textbox('CastManagementPage.profileLabel'));
    await settle();
    expect(patchCalls()).toHaveLength(0);
    boundary.native.mockRejectedValue(new Error('プロフィール保存の失敗'));
    click('CastManagementPage.editProfileAriaLabel');
    changeAndBlur(textbox('CastManagementPage.profileLabel'), '下書き');
    await settle();
    alertContains('CastManagementPage.updateFailed');
    click('common.close');
    await settle();
    expect(textbox('CastManagementPage.profileLabel').value).toBe('下書き');
    expect(state.casts[0].memo).toBe('既存の紹介');
    boundary.native.mockResolvedValue(undefined);
    fireEvent.blur(textbox('CastManagementPage.profileLabel'));
    await settle();
    expect(state.casts[0].memo).toBe('下書き');
  });

  it('別名義はEnterで追加し、入力確定で変更し、削除で未指定へ戻す', async () => {
    render(<Harness />);
    const input = textbox('CastManagementPage.addAliasPlaceholder');
    fireEvent.change(input, { target: { value: '  A2  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(state.casts[0].aliases).toEqual(['A', 'A2']);
    expect(input.value).toBe('');
    expect(patchCalls()[0][1]).toMatchObject({
      patch: { update_aliases: true, aliases: ['A', 'A2'] },
    });
    changeAndBlur(alias(2), '  A3  ');
    await settle();
    expect(state.casts[0].aliases).toEqual(['A', 'A3']);
    expect(alias(2).value).toBe('A3');
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('CastManagementPage.deleteAliasAriaLabel', { alias: 'A3' }),
      }),
    );
    await settle();
    expect(state.casts[0].aliases).toEqual(['A']);
    fireEvent.click(
      screen.getByRole('button', {
        name: expectedMessage('CastManagementPage.deleteAliasAriaLabel', { alias: 'A' }),
      }),
    );
    await settle();
    expect(state.casts[0].aliases).toBeUndefined();
    expect(patchCalls()[3][1]).toMatchObject({ patch: { update_aliases: true, aliases: [] } });
  });

  it('別名義の競合はDB更新前に表示し、空の追加・変更なし・空編集を適切に処理する', async () => {
    render(<Harness />);
    const input = textbox('CastManagementPage.addAliasPlaceholder');
    fireEvent.change(input, { target: { value: 'B' } });
    click('common.add');
    await settle();
    alertContains('CastManagementPage.aliasUsedByOtherCast', { alias: 'B', castName: 'Beta' });
    click('common.close');
    fireEvent.change(input, { target: { value: ' ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(alias());
    await settle();
    expect(patchCalls()).toHaveLength(0);
    changeAndBlur(alias(), '  A  ');
    await settle();
    expect(patchCalls()).toHaveLength(0);
    expect(alias().value).toBe('A');
    changeAndBlur(alias(), ' ');
    await settle();
    alertContains('CastManagementPage.emptyAlias');
    click('common.close');
    expect(alias().value).toBe('A');
  });

  it('別名義保存中は追加・変更・削除を無効化し、失敗した追加入力を維持する', async () => {
    const pending = deferred();
    boundary.native.mockReturnValueOnce(pending.promise);
    const busy = vi.fn();
    render(<Harness onBusyChange={busy} />);
    const input = textbox('CastManagementPage.addAliasPlaceholder');
    fireEvent.change(input, { target: { value: 'A2' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(input).toHaveProperty('disabled', true);
    expect(alias()).toHaveProperty('disabled', true);
    await act(async () => {
      pending.reject(new Error('別名義の保存失敗'));
    });
    expect(patchCalls()).toHaveLength(1);
    alertContains('CastManagementPage.updateFailed');
    click('common.close');
    expect(input.value).toBe('A2');
    expect(state.casts[0].aliases).toEqual(['A']);
    expect(busy.mock.calls).toEqual([[true], [false]]);
    click('common.add');
    await settle();
    expect(state.casts[0].aliases).toEqual(['A', 'A2']);
  });

  it('別名義の編集失敗では元の値を戻し、削除のmouseDownはblur保存を防ぐ', async () => {
    boundary.native.mockRejectedValueOnce(new Error('別名義編集の失敗'));
    render(<Harness />);
    changeAndBlur(alias(), '変更名義');
    await settle();
    alertContains('CastManagementPage.updateFailed');
    click('common.close');
    expect(alias().value).toBe('A');
    const remove = screen.getByRole('button', {
      name: expectedMessage('CastManagementPage.deleteAliasAriaLabel', { alias: 'A' }),
    });
    fireEvent.change(alias(), { target: { value: '未確定' } });
    expect(fireEvent.mouseDown(remove)).toBe(false);
    fireEvent.click(remove);
    await settle();
    expect(patchCalls()).toHaveLength(2);
    expect(patchCalls()[1][1]).toMatchObject({ patch: { aliases: [] } });
  });

  it.each(['name', 'group', 'alias', 'memo'] as const)(
    '詳細componentの%s callbackがrejectした場合は画面確定を失敗させ保存済み表示を保持する',
    async (field) => {
      const options: CastDetailPanelProps = {
        cast: {
          id: 1,
          name: 'Alpha',
          aliases: ['A'],
          is_present: true,
          group_name: '一期生',
          memo: '既存の紹介',
        },
        inputAlias: '',
        isSavingAliases: false,
        memoEditing: true,
        onPhotoUpload: vi.fn(),
        onDeleteCast: vi.fn(),
        onRenameCast: vi.fn<CastDetailPanelProps['onRenameCast']>().mockResolvedValue('saved'),
        onGroupNameChange: vi
          .fn<CastDetailPanelProps['onGroupNameChange']>()
          .mockResolvedValue('saved'),
        onAliasInputChange: vi.fn(),
        onAddAlias: vi.fn(),
        onUpdateAlias: vi.fn<CastDetailPanelProps['onUpdateAlias']>().mockResolvedValue('saved'),
        onDeleteAlias: vi.fn(),
        onMemoEditingChange: vi.fn(),
        onMemoChange: vi.fn<CastDetailPanelProps['onMemoChange']>().mockResolvedValue('saved'),
        onContactChange: vi.fn(),
        onAddContact: vi.fn(),
        onOpenContact: vi.fn(),
        onDeleteContact: vi.fn(),
      };
      const callback = {
        name: options.onRenameCast,
        group: options.onGroupNameChange,
        alias: options.onUpdateAlias,
        memo: options.onMemoChange,
      }[field];
      vi.mocked(callback).mockRejectedValueOnce(new Error('呼出元の例外'));
      render(<CastDetailPanel {...options} />);
      const label = {
        name: expectedMessage('CastManagementPage.addCastPlaceholder'),
        group: expectedMessage('CastManagementPage.groupLabel'),
        alias: expectedMessage('CastManagementPage.aliasInputAriaLabel', {
          castName: 'Alpha',
          index: 1,
        }),
        memo: expectedMessage('CastManagementPage.profileLabel'),
      }[field];
      const input = screen.getByRole('textbox', { name: label }) as
        | HTMLInputElement
        | HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: '更新入力' } });
      await act(async () => {
        expect(await flushPendingPageCommits()).toBe(false);
      });
      expect(callback).toHaveBeenCalledOnce();
      expect(input.value).toBe(
        { name: 'Alpha', group: '一期生', alias: 'A', memo: '更新入力' }[field],
      );
      if (field === 'memo') expect(options.onMemoEditingChange).not.toHaveBeenCalled();
    },
  );
});

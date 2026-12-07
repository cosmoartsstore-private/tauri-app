import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteCast,
  getAllCasts,
  insertCast,
  setAllCastPresence,
  updateCastFields,
} from './castRepository';

const invokeMock = vi.hoisted(() => vi.fn());
const mockState = vi.hoisted(() => ({
  eventName: 'Sample Event' as string | null,
  emptyRelations: false,
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => mockState.eventName,
}));

function makeCastsResponse(emptyRelations: boolean) {
  return {
    casts: [
      {
        id: 1,
        name: 'Cast A',
        group_name: 'Group 1',
        is_attend: 0,
        photo_data_url: null,
        memo: 'memo',
      },
      {
        id: 2,
        name: 'Cast B',
        group_name: null,
        is_attend: 1,
        photo_data_url: 'data:image/png;base64,photo',
        memo: null,
      },
      {
        id: 3,
        name: 'Cast C',
        group_name: null,
        is_attend: 0,
        photo_data_url: null,
        memo: null,
      },
    ],
    urls: emptyRelations
      ? []
      : [
          { cast_id: 1, url: 'https://example.test/profile' },
          { cast_id: 2, url: 'https://example.test/b-first' },
          { cast_id: 2, url: 'https://example.test/b-second' },
        ],
    aliases: emptyRelations
      ? []
      : [
          { cast_id: 1, alias: 'Alias A' },
          { cast_id: 2, alias: 'Alias B1' },
          { cast_id: 2, alias: 'Alias B2' },
        ],
    ng_entries: emptyRelations
      ? []
      : [
          { cast_id: 1, username: 'Sample User', userid: '@sample_user', notes: '受付で確認' },
          { cast_id: 2, username: 'Blocked First', userid: null, notes: null },
          { cast_id: 2, username: null, userid: '@blocked_second', notes: '連絡不要' },
          { cast_id: 3, username: null, userid: null, notes: null },
        ],
  };
}

beforeEach(() => {
  mockState.eventName = 'Sample Event';
  mockState.emptyRelations = false;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'get_all_casts') return makeCastsResponse(mockState.emptyRelations);
    return undefined;
  });
});

describe('getAllCasts', () => {
  it('単一IPCで関連テーブルを統合し、空NG行を除外してX IDを正規化する', async () => {
    const casts = await getAllCasts();

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('get_all_casts', {
      eventName: 'Sample Event',
    });
    expect(casts).toEqual([
      {
        id: 1,
        name: 'Cast A',
        aliases: ['Alias A'],
        is_present: false,
        group_name: 'Group 1',
        photo_data_url: undefined,
        memo: 'memo',
        contact_urls: ['https://example.test/profile'],
        ng_entries: [{ username: 'Sample User', accountId: 'sample_user', notes: '受付で確認' }],
      },
      {
        id: 2,
        name: 'Cast B',
        aliases: ['Alias B1', 'Alias B2'],
        is_present: true,
        group_name: undefined,
        photo_data_url: 'data:image/png;base64,photo',
        memo: undefined,
        contact_urls: ['https://example.test/b-first', 'https://example.test/b-second'],
        ng_entries: [
          { username: 'Blocked First', accountId: undefined, notes: undefined },
          { username: undefined, accountId: 'blocked_second', notes: '連絡不要' },
        ],
      },
      {
        id: 3,
        name: 'Cast C',
        aliases: undefined,
        is_present: false,
        group_name: undefined,
        photo_data_url: undefined,
        memo: undefined,
        contact_urls: undefined,
        ng_entries: undefined,
      },
    ]);
  });

  it('関連データがない場合もキャスト本体の出席状態を返す', async () => {
    mockState.emptyRelations = true;
    const casts = await getAllCasts();
    expect(casts[1]).toMatchObject({
      id: 2,
      name: 'Cast B',
      is_present: true,
      aliases: undefined,
      ng_entries: undefined,
    });
  });
});

describe('updateCastFields & event write guards', () => {
  it('insertCast は NG の X ID から先頭 @ を除いて正規化し、形式不正値は前後空白のみ除いて渡す', async () => {
    invokeMock.mockResolvedValueOnce(77);

    const createdId = await insertCast({
      name: 'Cast New',
      is_present: true,
      ng_entries: [
        { username: 'Blocked', accountId: '@Blocked_User', notes: '注意' },
        { username: 'Invalid', accountId: '  bad id!  ', notes: undefined },
      ],
    });

    expect(createdId).toBe(77);
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('insert_cast_atomic', {
      eventName: 'Sample Event',
      cast: {
        name: 'Cast New',
        aliases: [],
        is_present: true,
        contact_urls: [],
        ng_entries: [
          { username: 'Blocked', accountId: 'Blocked_User', notes: '注意' },
          { username: 'Invalid', accountId: 'bad id!', notes: undefined },
        ],
        group_name: null,
        photo_data_url: null,
        memo: null,
      },
    });
  });

  it('部分更新patchは指定項目だけを更新フラグtrueにし、undefinedをnull/空配列でクリア表現する', async () => {
    await updateCastFields(10, {
      is_present: false,
      group_name: undefined,
      memo: 'updated',
      contact_urls: ['https://example.test/new-profile'],
      ng_entries: undefined,
    });

    expect(invokeMock).toHaveBeenCalledWith('update_cast_fields_atomic', {
      eventName: 'Sample Event',
      castId: 10,
      patch: {
        update_is_present: true,
        is_present: false,
        update_aliases: false,
        aliases: [],
        update_group_name: true,
        group_name: null,
        update_photo_data_url: false,
        photo_data_url: null,
        update_memo: true,
        memo: 'updated',
        update_contact_urls: true,
        contact_urls: ['https://example.test/new-profile'],
        update_ng_entries: true,
        ng_entries: [],
      },
    });
  });

  it('個別変更と一括変更を同じイベント内で呼出順に直列化し、未オープン時は実行しない', async () => {
    let finishUpdate: (() => void) | undefined;
    invokeMock
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishUpdate = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);

    const update = updateCastFields(10, { is_present: false });
    await vi.waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    const setAll = setAllCastPresence(true);
    await Promise.resolve();
    expect(invokeMock).toHaveBeenCalledTimes(1);

    finishUpdate?.();
    await Promise.all([update, setAll]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'update_cast_fields_atomic',
      'set_all_cast_presence_atomic',
    ]);

    mockState.eventName = null;
    await expect(deleteCast(10)).rejects.toThrow('イベントが開かれていません。');
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });
});

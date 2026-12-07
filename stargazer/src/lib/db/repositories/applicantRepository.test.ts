import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBean } from '@/types/entities';
import {
  deleteApplicant,
  flushApplicantWrites,
  loadApplicants,
  persistApplicants,
} from './applicantRepository';

const invokeMock = vi.hoisted(() => vi.fn());
const mockState = vi.hoisted(() => ({
  eventName: 'Sample Event' as string | null,
  timestamp: '20260618120000' as string | null,
  sharedCasts: [] as Array<{ id: number; name: string }>,
  applicantRows: [] as Array<{
    id: number;
    x_id: string;
    name: string | null;
    vrc_url: string | null;
    preference_mode: 'ranked' | 'flat';
    is_guaranteed: number;
  }>,
  castPrefs: [] as Array<{
    applicant_id: number;
    preference_order: number;
    cast_name: string;
    cast_id: number | null;
  }>,
  extras: [] as Array<{
    applicant_id: number;
    field_key: string;
    field_value: string | null;
  }>,
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => mockState.eventName,
  getCurrentSessionTimestamp: () => mockState.timestamp,
  getCurrentConnectionGeneration: () => 1,
  getCurrentEventConnectionGeneration: () => 1,
}));

const SESSION_CONTEXT = { eventName: 'Sample Event', timestamp: '20260618120000', generation: 1 };

beforeEach(() => {
  mockState.eventName = 'Sample Event';
  mockState.timestamp = '20260618120000';
  mockState.sharedCasts = [
    { id: 1, name: 'Cast A renamed' },
    { id: 3, name: 'Cast C current' },
  ];
  mockState.applicantRows = [
    {
      id: 1,
      x_id: '@sample_user',
      name: 'Sample User',
      vrc_url: null,
      preference_mode: 'flat',
      is_guaranteed: 1,
    },
  ];
  mockState.castPrefs = [
    { applicant_id: 1, preference_order: 0, cast_name: 'Cast A at import', cast_id: 1 },
    { applicant_id: 1, preference_order: 2, cast_name: 'Cast C', cast_id: 999 },
  ];
  mockState.extras = [{ applicant_id: 1, field_key: '備考', field_value: 'メモ' }];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'load_applicants') {
      return {
        shared_casts: mockState.sharedCasts,
        applicants: mockState.applicantRows,
        cast_prefs: mockState.castPrefs,
        extras: mockState.extras,
      };
    }
    return undefined;
  });
});

describe('loadApplicants', () => {
  it('単一IPCで応募者と子行を復元し、flatは詰め・rankedは空欄順位を保つ', async () => {
    mockState.applicantRows.push({
      id: 2,
      x_id: 'second_user',
      name: null,
      vrc_url: 'https://vrchat.com/home/user/usr_second',
      preference_mode: 'ranked',
      is_guaranteed: 0,
    });
    mockState.castPrefs.push(
      { applicant_id: 2, preference_order: 0, cast_name: 'Cast C at import', cast_id: 3 },
      { applicant_id: 2, preference_order: 2, cast_name: 'Cast Deleted', cast_id: 999 },
    );
    mockState.extras.push({ applicant_id: 2, field_key: '連絡事項', field_value: null });

    const users = await loadApplicants();

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('load_applicants', {
      eventName: 'Sample Event',
      timestamp: '20260618120000',
    });
    expect(users).toEqual<UserBean[]>([
      {
        id: 1,
        name: 'Sample User',
        x_id: 'sample_user',
        vrc_url: undefined,
        is_guaranteed: true,
        casts: ['Cast A renamed', 'Cast C'],
        cast_ids: [1, 999],
        preference_mode: 'flat',
        raw_extra: [{ key: '備考', value: 'メモ' }],
      },
      {
        id: 2,
        name: '',
        x_id: 'second_user',
        vrc_url: 'https://vrchat.com/home/user/usr_second',
        is_guaranteed: false,
        casts: ['Cast C current', '', 'Cast Deleted'],
        cast_ids: [3, null, 999],
        preference_mode: 'ranked',
        raw_extra: [{ key: '連絡事項', value: '' }],
      },
    ]);
  });

  it('cast_id が null の希望は同名の現行キャストへ名前で再接続しない', async () => {
    mockState.castPrefs = [
      { applicant_id: 1, preference_order: 0, cast_name: 'Cast C current', cast_id: null },
    ];

    const users = await loadApplicants();

    expect(users[0]).toMatchObject({ casts: ['Cast C current'], cast_ids: [null] });
  });
});

describe('applicantRepository client guards', () => {
  it('希望キャストIDが未確定の応募者は backend へ渡さない', async () => {
    await expect(
      persistApplicants(
        [
          {
            name: 'Sample User',
            x_id: 'sample_user',
            casts: ['Cast A'],
            preference_mode: 'ranked',
            raw_extra: [],
          },
        ],
        SESSION_CONTEXT,
      ),
    ).rejects.toThrow('希望キャストIDが確定していません');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('persistApplicants は空文字の name と未指定の vrc_url を null へ正規化して渡す', async () => {
    await persistApplicants(
      [
        {
          name: '',
          x_id: 'sample_user',
          vrc_url: undefined,
          casts: ['Cast A'],
          cast_ids: [1],
          preference_mode: 'ranked',
          raw_extra: [],
        },
      ],
      SESSION_CONTEXT,
    );

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('persist_applicants_atomic', {
      eventName: 'Sample Event',
      timestamp: '20260618120000',
      users: [
        {
          name: null,
          x_id: 'sample_user',
          vrc_url: null,
          casts: ['Cast A'],
          cast_ids: [1],
          preference_mode: 'ranked',
          is_guaranteed: false,
          raw_extra: [],
        },
      ],
    });
  });

  it('同じセッションへの削除と再取込を呼出順に実行し、flushApplicantWritesで完了を待つ', async () => {
    let finishDelete: (() => void) | undefined;
    invokeMock
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishDelete = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);

    const deletion = deleteApplicant(42, SESSION_CONTEXT);
    await vi.waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    const reimport = persistApplicants([], SESSION_CONTEXT);
    const pendingWrites = flushApplicantWrites(SESSION_CONTEXT);
    await Promise.resolve();
    expect(invokeMock).toHaveBeenCalledTimes(1);

    finishDelete?.();
    await Promise.all([deletion, reimport, pendingWrites]);
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      'delete_applicant_atomic',
      'persist_applicants_atomic',
    ]);
  });
});

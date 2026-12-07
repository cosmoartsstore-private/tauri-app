import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CautionUser } from '@/types/matching';
import {
  deleteCautionUserByAccountId,
  getAllCautionUsers,
  upsertCautionUser,
} from './cautionUserRepository';

interface CautionRow {
  username: string;
  account_id: string;
  notes: string | null;
  ng_cast_count: number;
  registered_at: string;
}

const invokeMock = vi.hoisted(() => vi.fn());
const mockState = vi.hoisted(() => ({ rows: [] as CautionRow[] }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@/lib/db/database', () => ({
  getCurrentEventName: () => 'Sample Event',
}));

function sampleRow(overrides: Partial<CautionRow> = {}): CautionRow {
  return {
    username: 'Sample User',
    account_id: '@sample_user',
    notes: '運営内メモ',
    ng_cast_count: 2,
    registered_at: '2026-06-19T12:00:00.000Z',
    ...overrides,
  };
}

function sampleUser(overrides: Partial<CautionUser> = {}): CautionUser {
  return {
    username: 'Sample User',
    accountId: 'sample_user',
    notes: '運営内メモ',
    ngCastCount: 2,
    registeredAt: '2026-06-19T12:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  mockState.rows = [sampleRow()];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'get_all_caution_users') return mockState.rows;
    return undefined;
  });
});

describe('cautionUserRepository', () => {
  it('登録順で読み込み、NULLメモをundefined・X IDを内部ユーザー名へ正規化する', async () => {
    mockState.rows = [sampleRow({ notes: null })];

    await expect(getAllCautionUsers()).resolves.toEqual([
      {
        username: 'Sample User',
        accountId: 'sample_user',
        notes: undefined,
        ngCastCount: 2,
        registeredAt: '2026-06-19T12:00:00.000Z',
      },
    ]);
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('get_all_caution_users', {
      eventName: 'Sample Event',
    });
  });

  it('新規登録は入力の大文字小文字を保った内部usernameと既定値でRust commandへ渡す', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-11T03:00:00.000Z'));
    try {
      await upsertCautionUser({ username: 'New User', accountId: '@New_User' });
      expect(invokeMock).toHaveBeenCalledExactlyOnceWith('upsert_caution_user_atomic', {
        eventName: 'Sample Event',
        user: {
          username: 'New User',
          account_id: 'New_User',
          update_notes: false,
          notes: null,
          update_ng_cast_count: false,
          ng_cast_count: 0,
          registered_at: '2026-10-11T03:00:00.000Z',
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('詳細更新と簡易更新でnotesとng_cast_countの更新フラグを区別してRust commandへ渡す', async () => {
    await upsertCautionUser(sampleUser({ accountId: 'sample_user' }));
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'upsert_caution_user_atomic', {
      eventName: 'Sample Event',
      user: {
        username: 'Sample User',
        account_id: 'sample_user',
        update_notes: true,
        notes: '運営内メモ',
        update_ng_cast_count: true,
        ng_cast_count: 2,
        registered_at: '2026-06-19T12:00:00.000Z',
      },
    });

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T00:00:00.000Z'));
    try {
      await upsertCautionUser({ username: 'Updated User', accountId: 'sample_user' });
      expect(invokeMock).toHaveBeenNthCalledWith(2, 'upsert_caution_user_atomic', {
        eventName: 'Sample Event',
        user: {
          username: 'Updated User',
          account_id: 'sample_user',
          update_notes: false,
          notes: null,
          update_ng_cast_count: false,
          ng_cast_count: 0,
          registered_at: '2026-10-12T00:00:00.000Z',
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('不正なX IDはIPC発行前に拒否し、正常なIDは先頭@を除いて削除commandへ渡す', async () => {
    await expect(
      upsertCautionUser(
        sampleUser({
          accountId: 'https://example.com/sample_user',
        }),
      ),
    ).rejects.toThrow('X IDは username または @username 形式で入力してください。');
    await expect(deleteCautionUserByAccountId('https://example.com/sample_user')).rejects.toThrow(
      'X ID',
    );
    expect(invokeMock).not.toHaveBeenCalled();

    await deleteCautionUserByAccountId('@SAMPLE_USER');
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('delete_caution_user_atomic', {
      eventName: 'Sample Event',
      accountId: 'SAMPLE_USER',
    });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithEventLifecycleLock } from './commandContext';
import { createEvent, createImportSession } from './eventRepository';

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
});

describe('eventRepository client guards', () => {
  it('createImportSession は cast_ids 未解決の応募者を backend へ渡さず拒否する', async () => {
    await expect(
      createImportSession('Sample Event', [
        {
          name: 'Sample User',
          x_id: 'sample_user',
          casts: ['Cast A'],
          preference_mode: 'ranked',
          raw_extra: [],
        },
      ]),
    ).rejects.toThrow('希望キャストIDが確定していない応募者は保存できません。');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('createImportSession は空文字の name と未指定の vrc_url を null へ正規化して渡す', async () => {
    invokeMock.mockResolvedValueOnce('20261010120000');

    await expect(
      createImportSession('Sample Event', [
        {
          name: '',
          x_id: 'sample_user',
          vrc_url: undefined,
          casts: ['Cast A'],
          cast_ids: [1],
          preference_mode: 'ranked',
          raw_extra: [],
        },
      ]),
    ).resolves.toBe('20261010120000');
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('create_import_session_atomic', {
      eventName: 'Sample Event',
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

  it('createEvent は同一イベントのライフサイクルロック中は重複実行を拒否し、解除後に実行できる', async () => {
    let releaseLock: (() => void) | undefined;
    const holder = runWithEventLifecycleLock(
      ['Sample Event'],
      () =>
        new Promise<void>((resolve) => {
          releaseLock = resolve;
        }),
    );
    await vi.waitFor(() => expect(releaseLock).toBeDefined());

    await expect(createEvent('Sample Event')).rejects.toThrow(
      'イベント「Sample Event」に切り替えています。完了するまでお待ちください。',
    );
    expect(invokeMock).not.toHaveBeenCalled();

    releaseLock?.();
    await holder;

    await createEvent('Sample Event');
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith('create_event', {
      eventName: 'Sample Event',
    });
  });
});

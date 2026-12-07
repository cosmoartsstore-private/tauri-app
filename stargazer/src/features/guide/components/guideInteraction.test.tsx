// @vitest-environment jsdom
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { invoke } from '@tauri-apps/api/core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import { GuidePage } from './GuidePage';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => true }));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'check_stellarecord_available') return true;
    if (command === 'register_to_stellarecord') return undefined;
    if (command === 'unregister_from_stellarecord') return undefined;
    throw new Error(`未定義のcommand: ${command}`);
  });
});
afterEach(cleanup);

describe('操作ガイドの表示と連携操作', () => {
  it('初期表示と全機能別ガイドの存在する画面画像・タブ状態保持を確認する', () => {
    render(<GuidePage />);
    expect(
      screen
        .getByRole('tab', { name: expectedMessage('GuidePage.tab.flow') })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      screen.getByRole('table', { name: expectedMessage('GuidePage.tsv.sheetSampleCaption') }),
    ).toBeDefined();

    const featuresTab = screen.getByRole('tab', {
      name: expectedMessage('GuidePage.tab.features'),
    });
    fireEvent.click(featuresTab);
    const picker = screen.getByRole('navigation', {
      name: expectedMessage('GuidePage.featurePickerAriaLabel'),
    });
    const entries = [
      { label: 'applicantData', images: ['applicant-data.png'] },
      { label: 'import', images: ['import.png'] },
      { label: 'lottery', images: ['lottery.png'] },
      { label: 'matching', images: ['matching.png', 'matching.png'] },
      { label: 'cast', images: ['cast.png'] },
      { label: 'ng', images: ['ng-cast.png', 'ng-caution.png'] },
      { label: 'attendance', images: ['attendance.png'] },
      { label: 'tweet', images: ['tweet.png'] },
    ];
    for (const { label, images } of entries) {
      const button = within(picker).getByRole('button', {
        name: expectedMessage(`GuidePage.nav.${label}`),
      });
      fireEvent.click(button);
      expect(button.getAttribute('aria-pressed')).toBe('true');
      const screenshots = screen.getAllByRole<HTMLImageElement>('img');
      expect(screenshots).toHaveLength(images.length);
      for (const [index, screenshot] of screenshots.entries()) {
        const expectedFile = images.at(index) ?? '';
        expect(screenshot.alt).not.toBe('');
        const src = screenshot.getAttribute('src');
        expect(src).not.toBeNull();
        expect(src?.endsWith(expectedFile) || src?.startsWith('data:image/')).toBe(true);
        expect(existsSync(resolve(process.cwd(), 'src/assets/guide-screenshots', expectedFile))).toBe(true);
      }
    }
    fireEvent.click(screen.getByRole('tab', { name: expectedMessage('GuidePage.tab.flow') }));
    fireEvent.click(featuresTab);
    expect(
      within(
        screen.getByRole('navigation', {
          name: expectedMessage('GuidePage.featurePickerAriaLabel'),
        }),
      )
        .getByRole('button', { name: expectedMessage('GuidePage.nav.tweet') })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('StellaRecord連携登録は処理中・タブ切替中・成功後の二重操作を抑止する', async () => {
    let complete: (value: boolean) => void = () => {};
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise<boolean>((done) => {
        complete = done;
      }),
    );
    render(<GuidePage />);
    const button = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('GuidePage.stella.register'),
    });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('check_stellarecord_available');
    fireEvent.click(screen.getByRole('tab', { name: expectedMessage('GuidePage.tab.features') }));
    await act(async () => {
      complete(true);
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'register_to_stellarecord');
    fireEvent.click(screen.getByRole('tab', { name: expectedMessage('GuidePage.tab.flow') }));
    expect(screen.getByRole('status').textContent).toBe(
      expectedMessage('GuidePage.stella.registerSuccess'),
    );
    const registeredButton = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('GuidePage.stella.registered'),
    });
    expect(registeredButton.disabled).toBe(true);
    fireEvent.click(registeredButton);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it.each(['unavailable', 'availability-failure', 'registration-failure'] as const)(
    '連携の%sを成功扱いせず、通知後に再試行できる',
    async (reason) => {
      if (reason === 'unavailable') vi.mocked(invoke).mockResolvedValueOnce(false);
      if (reason === 'availability-failure')
        vi.mocked(invoke).mockRejectedValueOnce(new Error('確認不能'));
      if (reason === 'registration-failure')
        vi.mocked(invoke).mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('登録不能'));
      render(<GuidePage />);
      const button = screen.getByRole<HTMLButtonElement>('button', {
        name: expectedMessage('GuidePage.stella.register'),
      });
      await act(async () => {
        fireEvent.click(button);
      });
      expect(button.disabled).toBe(false);
      expect(screen.getByRole('status').textContent).toBe(
        expectedMessage(
          `GuidePage.stella.${reason === 'unavailable' ? 'unavailable' : 'registerFailed'}`,
        ),
      );
      if (reason !== 'registration-failure') expect(invoke).toHaveBeenCalledTimes(1);
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByRole('status').textContent).toBe(
        expectedMessage('GuidePage.stella.registerSuccess'),
      );
    },
  );

  it('StellaRecord連携解除で登録済み状態から再登録可能へ戻り、失敗時は通知して再試行できる', async () => {
    render(<GuidePage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: expectedMessage('GuidePage.stella.register') }));
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: expectedMessage('GuidePage.stella.registered') }).disabled,
    ).toBe(true);

    vi.mocked(invoke).mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('解除不能'));
    const unregisterButton = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('GuidePage.stella.unregister'),
    });
    await act(async () => {
      fireEvent.click(unregisterButton);
    });
    expect(screen.getByRole('status').textContent).toBe(
      expectedMessage('GuidePage.stella.unregisterFailed'),
    );

    await act(async () => {
      fireEvent.click(unregisterButton);
    });
    expect(invoke).toHaveBeenLastCalledWith('unregister_from_stellarecord');
    expect(screen.getByRole('status').textContent).toBe(
      expectedMessage('GuidePage.stella.unregisterSuccess'),
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: expectedMessage('GuidePage.stella.register') }).disabled,
    ).toBe(false);
  });
});

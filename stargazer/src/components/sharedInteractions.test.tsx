// @vitest-environment jsdom
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeaderLogo } from '@/app/components/HeaderLogo';
import { ThemeSelector } from '@/app/components/ThemeSelector';
import {
  DEFAULT_THEME_CUSTOMIZATION,
  type ThemeCustomizationState,
} from '@/config/themeCustomization';
import type { ThemeId } from '@/config/themes';
import { CounterControl } from '@/features/lottery/components/CounterControl';
import { installDomInteractionBoundary } from '@/testing/domInteractionBoundary';
import { expectedMessage } from '@/testing/messages/expectedMessages';
import { AppDialog } from './AppDialog';
import { AppSelect } from './AppSelect';
import { ErrorBoundary } from './ErrorBoundary';

let restoreDom = () => {};
beforeEach(() => {
  restoreDom = installDomInteractionBoundary();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  restoreDom();
});

function ThemeInput() {
  const [themeId, setThemeId] = useState<ThemeId>('dark');
  const [customization, setCustomization] = useState<ThemeCustomizationState>(() =>
    structuredClone(DEFAULT_THEME_CUSTOMIZATION),
  );
  return (
    <ThemeSelector
      themeId={themeId}
      setThemeId={setThemeId}
      customization={customization}
      setCustomization={setCustomization}
    />
  );
}

function openTheme() {
  render(<ThemeInput />);
  fireEvent.click(
    screen.getByRole('button', { name: expectedMessage('ThemeSelector.openButton') }),
  );
}

function CounterHarness() {
  const [value, setValue] = useState(1);
  return <CounterControl label="人数" value={value} min={1} max={3} onChange={setValue} />;
}

function DialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>開く</button>
      {open && (
        <AppDialog open onOpenChange={setOpen} title="詳細" showClose>
          <p>詳細内容</p>
        </AppDialog>
      )}
    </>
  );
}

function SelectorHarness() {
  const [value, setValue] = useState('a');
  return (
    <AppSelect
      ariaLabel="対象"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'a', label: '一つ目' },
        { value: 'b', label: '二つ目' },
      ]}
    />
  );
}

function BrokenHarness(): ReactNode {
  throw new Error('詳細な内部情報');
}

describe('共通入力・表示・エラー境界', () => {
  it('CounterControlは範囲・整数へ正規化し、ボタン・キーボード・wheel・disabled境界を守る', () => {
    const cases = [
      { value: -1, min: 1, max: 5, expected: '1' },
      { value: 6, min: 1, max: 5, expected: '5' },
      { value: 3.9, min: 1, max: 5, expected: '3' },
      { value: Number.NaN, min: 1, max: 5, expected: '1' },
      { value: Infinity, min: undefined, max: undefined, expected: '0' },
      { value: -3.1, min: undefined, max: undefined, expected: '-4' },
    ];
    const { rerender, unmount } = render(
      <CounterControl label="人数" value={0} onChange={vi.fn()} />,
    );
    for (const item of cases) {
      rerender(
        <CounterControl
          label="人数"
          value={item.value}
          min={item.min}
          max={item.max}
          onChange={vi.fn()}
        />,
      );
      const input = screen.getByRole('spinbutton', { name: '人数' });
      expect(input.textContent).toBe(item.expected);
      expect(input.getAttribute('aria-valuenow')).toBe(item.expected);
    }

    const onKey = vi.fn();
    rerender(<CounterControl label="人数" value={10} min={0} max={20} step={2} onChange={onKey} />);
    for (const [key, expected] of [
      ['ArrowUp', 12],
      ['ArrowRight', 12],
      ['ArrowDown', 8],
      ['ArrowLeft', 8],
      ['PageUp', 20],
      ['PageDown', 0],
    ] as const) {
      onKey.mockClear();
      fireEvent.keyDown(screen.getByRole('spinbutton'), { key });
      expect(onKey).toHaveBeenCalledExactlyOnceWith(expected);
    }
    onKey.mockClear();
    fireEvent.keyDown(screen.getByRole('spinbutton'), { key: 'Enter' });
    expect(onKey).not.toHaveBeenCalled();
    unmount();

    const view = render(<CounterHarness />);
    const decrement = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('CounterControl.decrease', { label: '人数' }),
    });
    const increment = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('CounterControl.increase', { label: '人数' }),
    });
    expect(decrement.disabled).toBe(true);
    fireEvent.click(increment);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -1 });
    expect(screen.getByRole('spinbutton').textContent).toBe('3');
    expect(increment.disabled).toBe(true);
    fireEvent.click(decrement);
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: 1 });
    expect(screen.getByRole('spinbutton').textContent).toBe('1');

    const blocked = vi.fn();
    view.rerender(
      <CounterControl label="人数" value={2} min={1} max={3} disabled onChange={blocked} />,
    );
    fireEvent.click(screen.getAllByRole('button')[0]);
    fireEvent.keyDown(screen.getByRole('spinbutton'), { key: 'ArrowUp' });
    fireEvent.wheel(screen.getByRole('spinbutton'), { deltaY: -1 });
    expect(blocked).not.toHaveBeenCalled();
    expect(screen.getByRole('spinbutton').tabIndex).toBe(-1);
  });

  it('AppDialogの閉じるボタンとEscapeは開元へfocusを戻す', async () => {
    render(<DialogHarness />);
    const trigger = screen.getByRole('button', { name: '開く' });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('dialog', { name: '詳細' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('AppSelectは実際のoption選択を親状態へ反映し、disabled時は未選択表示と外部ラベルを保持する', async () => {
    const view = render(<SelectorHarness />);
    const trigger = screen.getByRole('combobox', { name: '対象' });
    expect(trigger.textContent).toContain('一つ目');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: '二つ目' }), { key: 'Enter' });
    await waitFor(() => expect(trigger.textContent).toContain('二つ目'));
    expect(screen.queryByRole('listbox')).toBeNull();
    view.unmount();

    const onValueChange = vi.fn();
    render(
      <>
        <span id="selection-label">対象</span>
        <AppSelect
          ariaLabelledBy="selection-label"
          value=""
          onValueChange={onValueChange}
          options={[]}
          disabled
        />
      </>,
    );
    const disabledTrigger = screen.getByRole<HTMLButtonElement>('combobox', { name: '対象' });
    expect(disabledTrigger.disabled).toBe(true);
    expect(disabledTrigger.textContent).toContain(expectedMessage('common.selectPlease'));
    fireEvent.keyDown(disabledTrigger, { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('ErrorBoundaryは描画エラーを共通の案内へ切り替え、内部情報を露出しない', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary>
        <p>正常内容</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('正常内容')).toBeDefined();
    rerender(
      <ErrorBoundary>
        <BrokenHarness />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('heading').textContent).toBe(expectedMessage('ErrorBoundary.heading'));
    expect(screen.getByText(expectedMessage('ErrorBoundary.guidance'))).toBeDefined();
    expect(screen.queryByText('詳細な内部情報')).toBeNull();
    expect(report).toHaveBeenCalled();
  });

  it('HeaderLogoの全テーマ・表示領域用logoは存在する画像と製品名を参照する', () => {
    render(<HeaderLogo />);
    const images = screen.getAllByRole<HTMLImageElement>('img', { name: 'STARGAZER' });
    expect(images).toHaveLength(4);
    for (const image of images) {
      const src = image.getAttribute('src');
      expect(src).not.toBeNull();
      expect(src).toMatch(/^\/src\/assets\/logos\/logo-.*\.png$/);
      expect(existsSync(resolve(process.cwd(), (src ?? '').replace(/^\/+/, '')))).toBe(true);
    }
    expect(new Set(images.map((image) => image.getAttribute('src'))).size).toBe(4);
  });
});

describe('ThemeSelectorの入力と設定境界', () => {
  it('Hex入力は確定まで保存色を変えず、不正値は元へ戻し有効な短縮表記を正規化する', () => {
    openTheme();
    const hex = screen.getByRole<HTMLInputElement>('textbox', {
      name: expectedMessage('ThemeSelector.colorHexLabel', { index: 1 }),
    });
    const color = screen.getByLabelText<HTMLInputElement>(
      expectedMessage('ThemeSelector.colorLabel', { index: 1 }),
    );
    const original = color.value;
    fireEvent.change(hex, { target: { value: 'invalid' } });
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    expect(color.value).toBe(original);
    const describedBy = hex.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    expect(describedBy ? document.getElementById(describedBy)?.textContent : null).toBe(
      expectedMessage('ThemeSelector.invalidHexColor'),
    );
    fireEvent.blur(hex);
    expect(hex.getAttribute('aria-invalid')).toBe('false');
    expect(color.value).toBe(original);
    fireEvent.change(hex, { target: { value: '#abc' } });
    expect(color.value).toBe(original);
    fireEvent.blur(hex);
    expect(hex.value).toBe('#AABBCC');
    expect(color.value).toBe('#aabbcc');
    fireEvent.change(color, { target: { value: '#123456' } });
    expect(hex.value).toBe('#123456');
  });

  it('色の追加・削除は上限と最低1色を守り、方向・強度・accent・色相はテーマ別に保存・resetする', () => {
    openTheme();
    const add = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('ThemeSelector.addColor'),
    });
    for (let index = 0; index < 3; index++) fireEvent.click(add);
    expect(screen.getAllByRole('textbox')).toHaveLength(5);
    expect(add.disabled).toBe(true);
    for (let index = 0; index < 4; index++)
      fireEvent.click(
        screen.getByRole('button', {
          name: expectedMessage('ThemeSelector.removeColor', { index: 1 }),
        }),
      );
    const remove = screen.getByRole<HTMLButtonElement>('button', {
      name: expectedMessage('ThemeSelector.removeColor', { index: 1 }),
    });
    expect(remove.disabled).toBe(true);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);

    const directionName = new RegExp(expectedMessage('ThemeSelector.direction'));
    const intensityName = new RegExp(expectedMessage('ThemeSelector.intensity'));
    fireEvent.change(screen.getByRole('slider', { name: directionName }), {
      target: { value: '270' },
    });
    fireEvent.change(screen.getByRole('slider', { name: intensityName }), {
      target: { value: '40' },
    });
    fireEvent.change(screen.getByLabelText(expectedMessage('ThemeSelector.accentAriaLabel')), {
      target: { value: '#123456' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('ThemeSelector.skyblueThemeName') }),
    );
    fireEvent.change(
      screen.getByRole('slider', { name: new RegExp(expectedMessage('ThemeSelector.hue')) }),
      { target: { value: '120' } },
    );
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.resetToDefault') }));
    expect(screen.getByRole<HTMLInputElement>('slider').value).toBe('204');
    fireEvent.click(
      screen.getByRole('button', { name: expectedMessage('ThemeSelector.darkThemeName') }),
    );
    expect(screen.getByRole<HTMLInputElement>('slider', { name: directionName }).value).toBe('270');
    expect(
      screen.getByLabelText<HTMLInputElement>(expectedMessage('ThemeSelector.accentAriaLabel'))
        .value,
    ).toBe('#123456');
    fireEvent.click(screen.getByRole('button', { name: expectedMessage('common.resetToDefault') }));
    expect(screen.getByRole<HTMLInputElement>('slider', { name: directionName }).value).toBe('135');
    expect(
      screen.getByLabelText<HTMLInputElement>(expectedMessage('ThemeSelector.accentAriaLabel'))
        .value,
    ).toBe('#5865f2');
  });

  it('外部からdialogを一時的に閉じても未確定Hexを保持し、明示した閉じる操作で終了する', async () => {
    const customization = structuredClone(DEFAULT_THEME_CUSTOMIZATION);
    const onOpenChange = vi.fn();
    const props = {
      themeId: 'dark' as const,
      setThemeId: vi.fn(),
      customization,
      setCustomization: vi.fn(),
      onDialogOpenChange: onOpenChange,
    };
    const { rerender } = render(<ThemeSelector {...props} dialogOpen />);
    fireEvent.change(
      screen.getByRole('textbox', {
        name: expectedMessage('ThemeSelector.colorHexLabel', { index: 1 }),
      }),
      { target: { value: 'invalid' } },
    );
    await act(async () => {
      await new Promise((done) => window.setTimeout(done, 0));
    });
    fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' });
    expect(onOpenChange).not.toHaveBeenCalled();
    rerender(<ThemeSelector {...props} dialogOpen={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<ThemeSelector {...props} dialogOpen />);
    expect(
      screen.getByRole<HTMLInputElement>('textbox', {
        name: expectedMessage('ThemeSelector.colorHexLabel', { index: 1 }),
      }).value,
    ).toBe('invalid');
    fireEvent.click(screen.getAllByRole('button', { name: expectedMessage('common.close') })[1]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

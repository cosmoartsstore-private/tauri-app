// テーマ選択ダイアログとテーマ固有の色・方向・強度・色相設定を提供する。

import { Plus, Trash2 } from 'lucide-react';
import React, { type ChangeEvent, type CSSProperties, useEffect, useId, useState } from 'react';
import { AppDialog } from '@/components/AppDialog';
import { CUSTOM_THEME_MAX_COLORS, DEFAULT_THEME_CUSTOMIZATION, type DefaultThemeCustomization, HEX_COLOR_INPUT_MAX_LENGTH, isHexColor, normalizeHexColor, type ThemeCustomizationState } from '@/config/themeCustomization';
import { THEME_IDS, type ThemeId } from '@/config/themes';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import styles from './ThemeSelector.module.css';

type ThemeSelectorProps = {
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
  customization: ThemeCustomizationState;
  setCustomization: (customization: ThemeCustomizationState | ((prev: ThemeCustomizationState) => ThemeCustomizationState)) => void;
  dialogOpen?: boolean;
  onDialogOpenChange?: (open: boolean) => void;
};

interface ThemeModeButtonProps {
  id: ThemeId;
  label: string;
  selected: boolean;
  onSelect: (id: ThemeId) => void;
}

function ThemeModeButton({ id, label, selected, onSelect }: ThemeModeButtonProps) {
  const handleClick = () => onSelect(id);
  const className = `${styles.themeModeButton}${selected ? ` ${styles.themeModeButtonActive}` : ''}`;

  return <button type="button" className={className} aria-pressed={selected} onClick={handleClick}>{label}</button>;
}

interface ThemeColorRowProps {
  index: number;
  color: string;
  draftColor: string;
  canRemove: boolean;
  onColorChange: (index: number, color: string) => void;
  onDraftColorChange: (index: number, color: string) => void;
  onDraftColorBlur: (index: number) => void;
  onRemove: (index: number) => void;
}

function ThemeColorRow({ index, color, draftColor, canRemove, onColorChange, onDraftColorChange, onDraftColorBlur, onRemove }: ThemeColorRowProps) {
  const colorNumber = index + 1;
  const hexDescriptionId = useId();
  const isDraftColorValid = isHexColor(draftColor);
  const hexInputClassName = `${styles.themeHexInput}${
    isDraftColorValid ? '' : ` ${styles.themeHexInputInvalid}`
  }`;
  const handleColorChange = (event: ChangeEvent<HTMLInputElement>) => {
    onColorChange(index, event.currentTarget.value);
  };
  const handleDraftColorChange = (event: ChangeEvent<HTMLInputElement>) => {
    onDraftColorChange(index, event.currentTarget.value);
  };
  const handleDraftColorBlur = () => onDraftColorBlur(index);
  const handleRemove = () => onRemove(index);

  return (
    <div className={styles.themeColorRow}>
      <input type="color" value={color} aria-label={messages.ThemeSelector.colorLabel({ index: colorNumber })} onChange={handleColorChange} />
      <div className={styles.themeHexField}>
        <input type="text" value={draftColor} maxLength={HEX_COLOR_INPUT_MAX_LENGTH} aria-label={messages.ThemeSelector.colorHexLabel({ index: colorNumber })} aria-invalid={!isDraftColorValid} aria-describedby={isDraftColorValid ? undefined : hexDescriptionId} className={hexInputClassName} onChange={handleDraftColorChange} onBlur={handleDraftColorBlur} />
        {!isDraftColorValid && <p id={hexDescriptionId} className={styles.themeHexError}>{messages.ThemeSelector.invalidHexColor}</p>}
      </div>
      <button type="button" className={styles.themeIconButton} onClick={handleRemove} disabled={!canRemove} aria-label={messages.ThemeSelector.removeColor({ index: colorNumber })}><Trash2 size={14} /></button>
    </div>
  );
}

export function ThemeSelector({ themeId, setThemeId, customization, setCustomization, dialogOpen, onDialogOpenChange }: ThemeSelectorProps) {
  // 親から指定されない場所でも単独利用できるよう、表示状態だけは内部状態へフォールバックする。
  const [internalOpen, setInternalOpen] = useState(false);
  const open = dialogOpen ?? internalOpen;
  const setOpen = onDialogOpenChange ?? setInternalOpen;
  // 16進数入力中の未確定値は、他のダイアログが先に表示されても保持する。
  const [draftColors, setDraftColors] = useState<string[]>(customization.dark.colors);
  const customColorsHeadingId = useId();
  const directionInputId = useId();
  const intensityInputId = useId();
  const hueInputId = useId();

  useEffect(() => {
    setDraftColors(customization.dark.colors);
  }, [customization.dark.colors]);

  // ダークテーマの設定更新と、色配列の追加・削除・確定処理。
  const updateDefaultTheme = (patch: Partial<DefaultThemeCustomization>) => {
    setCustomization((prev) => ({ ...prev, dark: { ...prev.dark, ...patch } }));
  };

  const updateColor = (index: number, color: string) => {
    const fallbackColor = customization.dark.colors[index]
      ?? DEFAULT_THEME_CUSTOMIZATION.dark.colors[0];
    const normalized = normalizeHexColor(color, fallbackColor);
    const nextColors = customization.dark.colors.map((current, currentIndex) => (
      currentIndex === index ? normalized : current
    ));
    setDraftColors(nextColors);
    updateDefaultTheme({ colors: nextColors });
  };

  const commitDraftColor = (index: number) => {
    const color = draftColors[index]
      ?? customization.dark.colors[index]
      ?? DEFAULT_THEME_CUSTOMIZATION.dark.colors[0];
    updateColor(index, color);
  };

  const addColor = () => {
    if (customization.dark.colors.length >= CUSTOM_THEME_MAX_COLORS) return;
    const nextColor = DEFAULT_THEME_CUSTOMIZATION.dark.colors[customization.dark.colors.length]
      ?? '#5865F2';
    const nextColors = [...customization.dark.colors, nextColor];
    setDraftColors(nextColors);
    updateDefaultTheme({ colors: nextColors });
  };

  const removeColor = (index: number) => {
    if (customization.dark.colors.length <= 1) return;
    const nextColors = customization.dark.colors.filter((_, currentIndex) => currentIndex !== index);
    setDraftColors(nextColors);
    updateDefaultTheme({ colors: nextColors });
  };

  const resetCurrentTheme = () => {
    setCustomization((prev) => ({ ...prev, [themeId]: DEFAULT_THEME_CUSTOMIZATION[themeId] }));
  };

  // ダイアログと各設定入力のUIイベント。
  const handleOpen = () => setOpen(true);
  // 編集欄のblur保存でサイドバーが操作不可になる前に、テーマ設定を開く。
  const handleOpenMouseDown = (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault();
  const handleClose = () => setOpen(false);
  const handleAccentChange = (event: ChangeEvent<HTMLInputElement>) => {
    updateDefaultTheme({ accent: event.currentTarget.value });
  };
  const handleDraftColorChange = (index: number, color: string) => {
    const nextDraft = [...draftColors];
    nextDraft[index] = color;
    setDraftColors(nextDraft);
  };
  const handleDirectionChange = (event: ChangeEvent<HTMLInputElement>) => {
    updateDefaultTheme({ direction: Number(event.currentTarget.value) });
  };
  const handleIntensityChange = (event: ChangeEvent<HTMLInputElement>) => {
    updateDefaultTheme({ intensity: Number(event.currentTarget.value) });
  };
  const handleHueChange = (event: ChangeEvent<HTMLInputElement>) => {
    const hue = Number(event.currentTarget.value);
    setCustomization((prev) => ({ ...prev, skyblue: { hue } }));
  };
  // 現在設定から、プレビューと選択ボタンの表示値を導出する。
  const getThemeName = (id: ThemeId) =>
    id === 'dark' ? messages.ThemeSelector.darkThemeName : messages.ThemeSelector.skyblueThemeName;
  const themePreviewStyle: CSSProperties = { background: `linear-gradient(${customization.dark.direction}deg, ${customization.dark.colors.join(', ')})`, };
  const huePreviewStyle = { '--preview-hue': customization.skyblue.hue } as CSSProperties;

  return (
    <>
      <button type="button" className={`${shared.btnSecondary} ${styles.themeButton}`} onMouseDown={handleOpenMouseDown} onClick={handleOpen}>{messages.ThemeSelector.openButton}</button>

      {open && (
        <AppDialog open={open} onOpenChange={setOpen} title={messages.ThemeSelector.dialogTitle} description={messages.ThemeSelector.dialogDescription} className={styles.themeDialog} showClose closeOnInteractOutside={false}>
          {/* biome-ignore lint/a11y/useSemanticElements: fieldset既定スタイルを使わずにレイアウトを保ったままWAI-ARIAのgroupとして構造化するため。 */}
          <div className={styles.themeModeSwitch} role="group" aria-label={messages.ThemeSelector.themeGroupLabel}>{THEME_IDS.map((id) => (<ThemeModeButton key={id} id={id} label={getThemeName(id)} selected={themeId === id} onSelect={setThemeId} />))}</div>

          {themeId === 'dark' ? (
            /* ダークテーマのグラデーション設定 */
            <div className={styles.themeEditorGrid}>
              <section className={styles.themeEditorPanel} aria-labelledby={customColorsHeadingId}>
                <div className={styles.themeEditorHeader}>
                  <span id={customColorsHeadingId}>{messages.ThemeSelector.customColors}</span>
                  <button type="button" className={styles.themeIconButton} onClick={addColor} disabled={customization.dark.colors.length >= CUSTOM_THEME_MAX_COLORS} aria-label={messages.ThemeSelector.addColor}><Plus size={14} /></button>
                </div>
                <div className={styles.themeAccentRow}>
                  <span>{messages.ThemeSelector.accent}</span>
                  <input type="color" value={customization.dark.accent} aria-label={messages.ThemeSelector.accentAriaLabel} onChange={handleAccentChange} />
                  <strong>{customization.dark.accent}</strong>
                </div>
                <div className={styles.themeColorList}>
                  {customization.dark.colors.map((color, index) => {
                    const draftColor = draftColors[index] ?? color;
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: グラデーション停止点は同色の重複を許容し、編集中に値が変わっても入力要素のフォーカスを保つため位置キーが必要。
                      <ThemeColorRow key={`theme-color-${index}`} index={index} color={color} draftColor={draftColor} canRemove={customization.dark.colors.length > 1} onColorChange={updateColor} onDraftColorChange={handleDraftColorChange} onDraftColorBlur={commitDraftColor} onRemove={removeColor} />
                    );
                  })}
                </div>
              </section>

              <div className={styles.themeEditorPanel}>
                <label className={styles.themeRangeLabel} htmlFor={directionInputId}>
                  <span>{messages.ThemeSelector.direction}</span>
                  <strong>{customization.dark.direction}°</strong>
                </label>
                <input id={directionInputId} type="range" min={0} max={360} value={customization.dark.direction} onChange={handleDirectionChange} />

                <label className={styles.themeRangeLabel} htmlFor={intensityInputId}>
                  <span>{messages.ThemeSelector.intensity}</span>
                  <strong>{customization.dark.intensity}%</strong>
                </label>
                <input id={intensityInputId} type="range" min={0} max={100} value={customization.dark.intensity} onChange={handleIntensityChange} />

                <div className={styles.themePreview} style={themePreviewStyle} aria-hidden />
              </div>
            </div>
          ) : (
            /* スカイブルーテーマの色相設定 */
            <div className={styles.themeEditorPanel}>
              <label className={styles.themeRangeLabel} htmlFor={hueInputId}>
                <span>{messages.ThemeSelector.hue}</span>
                <strong>{customization.skyblue.hue}°</strong>
              </label>
              <input id={hueInputId} type="range" min={0} max={360} value={customization.skyblue.hue} onChange={handleHueChange} />
              <div className={styles.themeHuePreview} style={huePreviewStyle} aria-hidden><span /><span /><span /></div>
            </div>
          )}

          <div className={styles.themeDialogFooter}>
            <button type="button" className={shared.btnSecondary} onClick={resetCurrentTheme}>{messages.common.resetToDefault}</button>
            <button type="button" className={shared.btnPrimary} onClick={handleClose}>{messages.common.close}</button>
          </div>
        </AppDialog>
      )}
    </>
  );
}

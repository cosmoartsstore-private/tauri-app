import { ChevronDown } from 'lucide-react';
import { type AnimationEvent, useId } from 'react';
import { AppSelect } from '@/components/AppSelect';
import type { ColumnMapping } from '@/features/import/utils/importFormat';
import { getSelectedImportColumnValue, type ImportColumnOption } from '@/features/import/utils/importPreviewModel';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import styles from './ImportPage.module.css';

export type ImportColumnKey = 'name' | 'x_id' | 'vrc_url' | 'cast1' | 'cast2' | 'cast3';

interface MappingSelectProps {
  columnKey: ImportColumnKey;
  columnIndex: number;
  label: string;
  options: ImportColumnOption[];
  onChange: (key: ImportColumnKey, value: string) => void;
  disabled?: boolean;
}

function MappingSelect({ columnKey, columnIndex, label, options, onChange, disabled }: MappingSelectProps) {
  const handleValueChange = (value: string) => onChange(columnKey, value);

  return <AppSelect value={getSelectedImportColumnValue(columnIndex, options)} onValueChange={handleValueChange} options={options} placeholder={messages.ImportPage.selectColumn} ariaLabel={label} disabled={disabled} />;
}

interface CastFormatButtonProps {
  inputType: ColumnMapping['castInputType'];
  selected: boolean;
  children: React.ReactNode;
  onSelect: (inputType: ColumnMapping['castInputType']) => void;
  disabled?: boolean;
}

function CastFormatButton({ inputType, selected, children, onSelect, disabled }: CastFormatButtonProps) {
  const handleClick = () => onSelect(inputType);
  const className = `${styles.importCastSegment}${selected ? ` ${styles.importCastSegmentSelected}` : ''}`;
  return <button type="button" className={className} aria-pressed={selected} onClick={handleClick} disabled={disabled}>{children}</button>;
}

interface ImportMappingPanelProps {
  open: boolean;
  mapping: ColumnMapping;
  columnOptions: ImportColumnOption[];
  hasSourceRows: boolean;
  disabled?: boolean;
  xIdShake: boolean;
  onOpenChange: (open: boolean) => void;
  onColumnChange: (key: ImportColumnKey, value: string) => void;
  onCastInputTypeChange: (inputType: ColumnMapping['castInputType']) => void;
  onXIdAnimationEnd: (event: AnimationEvent<HTMLDivElement>) => void;
}

/** TSVの各列を応募者項目へ割り当てる操作だけを表示する。 */
export function ImportMappingPanel({ open, mapping, columnOptions, hasSourceRows, disabled = false, xIdShake, onOpenChange, onColumnChange, onCastInputTypeChange, onXIdAnimationEnd }: ImportMappingPanelProps) {
  const contentId = useId();
  const xIdMappingClassName = `${styles.importMappingRow}${xIdShake ? ` ${shared.shake}` : ''}`;
  const chevronClassName = `${styles.importDisclosureChevron}${open ? ` ${styles.importDisclosureChevronOpen}` : ''}`;
  const handleToggle = () => onOpenChange(!open);

  return (
    <div className={styles.importMappingSection}>
      <div className={styles.importSectionHeader}>
        <button type="button" className={styles.importDisclosureToggle} aria-expanded={open} aria-controls={contentId} onClick={handleToggle}>
          <ChevronDown size={14} className={chevronClassName} aria-hidden="true" />
          <span>{messages.ImportPage.mappingSettings}</span>
        </button>
      </div>

      <div id={contentId} className={styles.importMappingTable} hidden={!open}>
        <div className={styles.importMappingRow}>
          <span className={styles.importMappingLabel}>{messages.ImportPage.userNameLabel}</span>
          <div className={styles.importMappingControl}><MappingSelect columnKey="name" columnIndex={mapping.name} label={messages.ImportPage.userNameLabel} options={columnOptions} onChange={onColumnChange} disabled={disabled} /></div>
        </div>

        <div className={xIdMappingClassName} onAnimationEnd={onXIdAnimationEnd}>
          <span className={styles.importMappingLabel}>{messages.ImportPage.xIdLabel} <span className={styles.importRequired}>*</span></span>
          <div className={styles.importMappingControl}>
            <MappingSelect columnKey="x_id" columnIndex={mapping.x_id} label={messages.ImportPage.xIdLabel} options={columnOptions} onChange={onColumnChange} disabled={disabled} />
            {hasSourceRows && mapping.x_id < 0 && <span className={styles.importMappingError}>{messages.ImportPage.xIdColumnNotDetected}</span>}
          </div>
        </div>

        <div className={styles.importMappingRow}>
          <span className={styles.importMappingLabel}>{messages.ImportPage.vrchatLinkLabel}</span>
          <div className={styles.importMappingControl}><MappingSelect columnKey="vrc_url" columnIndex={mapping.vrc_url} label={messages.ImportPage.vrchatLinkLabel} options={columnOptions} onChange={onColumnChange} disabled={disabled} /></div>
        </div>

        <div className={styles.importCastMappingSlot}>
          {mapping.castInputType === 'single' ? (
            /* 希望順位ごとに個別の列を割り当てる。 */
            <>
              <div className={styles.importMappingRow}>
                <span className={styles.importMappingLabel}>{messages.ImportPage.preferredCastColumn({ rank: 1 })}</span>
                <div className={styles.importMappingControl}><MappingSelect columnKey="cast1" columnIndex={mapping.cast1} label={messages.ImportPage.preferredCastColumn({ rank: 1 })} options={columnOptions} onChange={onColumnChange} disabled={disabled} /></div>
              </div>
              <div className={styles.importMappingRow}>
                <span className={styles.importMappingLabel}>{messages.ImportPage.preferredCastColumn({ rank: 2 })}</span>
                <div className={styles.importMappingControl}><MappingSelect columnKey="cast2" columnIndex={mapping.cast2} label={messages.ImportPage.preferredCastColumn({ rank: 2 })} options={columnOptions} onChange={onColumnChange} disabled={disabled} /></div>
              </div>
              <div className={styles.importMappingRow}>
                <span className={styles.importMappingLabel}>{messages.ImportPage.preferredCastColumn({ rank: 3 })}</span>
                <div className={styles.importMappingControl}><MappingSelect columnKey="cast3" columnIndex={mapping.cast3} label={messages.ImportPage.preferredCastColumn({ rank: 3 })} options={columnOptions} onChange={onColumnChange} disabled={disabled} /></div>
              </div>
            </>
          ) : (
            /* すべての希望キャストを含む1列を割り当てる。 */
            <div className={styles.importMappingRow}>
              <span className={styles.importMappingLabel}>{messages.ImportPage.preferredCasts}</span>
              <div className={styles.importMappingControl}><MappingSelect columnKey="cast1" columnIndex={mapping.cast1} label={messages.ImportPage.preferredCasts} options={columnOptions} onChange={onColumnChange} disabled={disabled} /></div>
            </div>
          )}
        </div>

        <div className={styles.importCastFormatRow}>
          <span className={styles.importCastFormatLabel}>{messages.ImportPage.castFormatLabel}</span>
          {/* biome-ignore lint/a11y/useSemanticElements: fieldset既定スタイルを使わずにレイアウトを保ったままWAI-ARIAのgroupとして構造化するため。 */}
          <div className={styles.importCastSegmented} role="group" aria-label={messages.ImportPage.castFormatAriaLabel}>
            <CastFormatButton inputType="single" selected={mapping.castInputType === 'single'} onSelect={onCastInputTypeChange} disabled={disabled}>{messages.ImportPage.rankedColumns}</CastFormatButton>
            <CastFormatButton inputType="multiple" selected={mapping.castInputType === 'multiple'} onSelect={onCastInputTypeChange} disabled={disabled}>{messages.ImportPage.unrankedCommaSeparated}</CastFormatButton>
          </div>
        </div>
      </div>
    </div>
  );
}

// 応募データをTSVから解析し、列設定と検証結果を確認して取り込むページ。

import { FileText, Upload } from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type ColumnMapping, createEmptyColumnMapping, detectColumnMapping } from '@/features/import/utils/importFormat';
import { getCachedImportColumnMapping, persistImportColumnMapping } from '@/features/import/utils/importMappingCache';
import { buildImportPreviewModel, UNUSED_COLUMN_VALUE } from '@/features/import/utils/importPreviewModel';
import { DelimitedParseError, parseTSV } from '@/features/import/utils/tsvParse';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { UserBean } from '@/types/entities';
import type { ImportPageInitialData, ImportSourceRow } from '@/types/import';
import type { PageType } from '@/types/navigation';
import { type ImportColumnKey, ImportMappingPanel } from './ImportMappingPanel';
import styles from './ImportPage.module.css';
import { ImportPreviewPanel } from './ImportPreviewPanel';
import { RawColumnsDialog } from './RawColumnsDialog';

export type { ImportPageInitialData };

interface ImportPageProps {
  onImportUsers: (users: UserBean[], nextPage?: PageType, settingsWarning?: string) => void;
  initialData?: ImportPageInitialData;
  onDraftChange?: (hasDraft: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function ImportPage({ onImportUsers, initialData, onDraftChange, onBusyChange }: ImportPageProps) {
  // 選択ファイル、列設定、補助ダイアログの表示状態。
  const inputRef = useRef<HTMLInputElement>(null);
  const fileReadGenerationRef = useRef(0);
  const fileReadInProgressRef = useRef(false);
  const mappingSaveInProgressRef = useRef(false);
  const [sourceRows, setSourceRows] = useState<ImportSourceRow[] | null>(() => initialData?.sourceRows ?? null);
  const [headers, setHeaders] = useState<string[]>(() => initialData?.headers ?? []);
  const [fileName, setFileName] = useState(() => initialData?.fileName ?? '');
  const [error, setError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>(() => initialData?.mapping ?? createEmptyColumnMapping());
  const [rawColumnsOpen, setRawColumnsOpen] = useState(false);
  const [fileAreaShake, setFileAreaShake] = useState(false);
  const [xIdShake, setXIdShake] = useState(false);
  const [mappingOpen, setMappingOpen] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [isFileReading, setIsFileReading] = useState(false);
  const [isMappingSaving, setIsMappingSaving] = useState(false);

  // プレビューと取込実行で同じ列変換・本人確認結果を共有する。
  const previewModel = useMemo(() => buildImportPreviewModel(headers, sourceRows, mapping), [headers, sourceRows, mapping]);

  useEffect(() => {
    onDraftChange?.(sourceRows !== null);
    return () => onDraftChange?.(false);
  }, [onDraftChange, sourceRows]);

  useEffect(() => {
    onBusyChange?.(isFileReading || isMappingSaving);
  }, [isFileReading, isMappingSaving, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => () => {
    fileReadGenerationRef.current += 1;
    fileReadInProgressRef.current = false;
  }, []);

  const handleColumnChange = (key: ImportColumnKey, value: string) => {
    if (mappingSaveInProgressRef.current) return;
    setMapping((current) => ({
      ...current,
      [key]: value === UNUSED_COLUMN_VALUE ? -1 : Number(value),
    }));
  };

  const handleCastInputTypeChange = (castInputType: ColumnMapping['castInputType']) => {
    if (mappingSaveInProgressRef.current) return;
    setMapping((current) => ({ ...current, castInputType }));
  };

  const resetSelectedFile = () => {
    setSourceRows(null);
    setHeaders([]);
    setFileName('');
    setMapping(createEmptyColumnMapping());
    setRawColumnsOpen(false);
    setMappingOpen(true);
    setPreviewOpen(true);
  };

  // ファイル境界で形式を検証し、元行番号を固定したまま画面状態へ取り込む。
  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (mappingSaveInProgressRef.current) return;
    const file = event.target.files?.[0];
    if (!file) return;
    const readGeneration = ++fileReadGenerationRef.current;
    fileReadInProgressRef.current = true;
    setIsFileReading(true);
    event.target.value = '';
    resetSelectedFile();
    setError(null);
    try {
      if (!file.name.toLowerCase().endsWith('.tsv')) {
        setError(messages.ImportPage.invalidExtension);
        setFileAreaShake(true);
        return;
      }
      const content = await file.text();
      if (readGeneration !== fileReadGenerationRef.current) return;
      const parsed = parseTSV(content);
      if (parsed.length <= 1) {
        setError(messages.ImportPage.noDataRows);
        return;
      }
      const [headerRow, ...dataRows] = parsed;
      const nextHeaders = headerRow ?? [];
      const nextMapping = getCachedImportColumnMapping(nextHeaders)
        ?? detectColumnMapping(nextHeaders);
      setHeaders(nextHeaders);
      setSourceRows(dataRows.map((cells, index) => ({ rowNumber: index + 1, cells })));
      setFileName(file.name);
      setMapping(nextMapping);
      setMappingOpen(true);
      setPreviewOpen(true);
      setError(null);
      if (nextMapping.x_id < 0) setXIdShake(true);
    } catch (caughtError) {
      if (readGeneration !== fileReadGenerationRef.current) return;
      setError(caughtError instanceof DelimitedParseError
        ? messages.ImportPage.invalidQuotedField({ line: caughtError.line, column: caughtError.column })
        : messages.ImportPage.readFailed);
    } finally {
      if (readGeneration === fileReadGenerationRef.current) {
        fileReadInProgressRef.current = false;
        setIsFileReading(false);
      }
    }
  };

  const importUsers = async (nextPage?: PageType) => {
    if (fileReadInProgressRef.current || mappingSaveInProgressRef.current) return;
    if (!previewModel.canImport) return;
    if (nextPage === 'lottery' && !previewModel.canProceedToLottery) return;
    mappingSaveInProgressRef.current = true;
    setIsMappingSaving(true);
    setError(null);
    const generation = fileReadGenerationRef.current;
    try {
      const saved = await persistImportColumnMapping(headers, mapping);
      if (generation !== fileReadGenerationRef.current) return;
      if (!saved) {
        onImportUsers(previewModel.mappedRows.map(({ user }) => user), nextPage, messages.ImportPage.mappingSaveFailed);
        return;
      }
      onImportUsers(previewModel.mappedRows.map(({ user }) => user), nextPage);
    } finally {
      mappingSaveInProgressRef.current = false;
      if (generation === fileReadGenerationRef.current) setIsMappingSaving(false);
    }
  };

  // JSXへ渡す画面操作と表示class。
  const handleFileAreaAnimationEnd = () => setFileAreaShake(false);
  const handleFilePickerClick = () => inputRef.current?.click();
  const handleXIdAnimationEnd = () => setXIdShake(false);
  const handleOpenRawColumns = () => setRawColumnsOpen(true);
  const handleImportAndOpenLottery = () => importUsers('lottery');
  const handleImportOnly = () => importUsers();
  const fileSectionClassName = `${styles.importFileSection}${fileAreaShake ? ` ${shared.shake}` : ''}`;
  const fileNameClassName = `${styles.importFileName}${fileName ? ` ${styles.importFileNameActive}` : ''}`;
  const filePickerLabel = isFileReading
    ? messages.ImportPage.readingTsv
    : sourceRows
      ? messages.ImportPage.reselectTsv
      : messages.ImportPage.selectTsv;

  return (
    <div className={styles.importFlow}>
      <input ref={inputRef} type="file" accept=".tsv,text/tab-separated-values" disabled={isMappingSaving} onChange={handleFileChange} className={styles.importHiddenInput} />

      <div className={fileSectionClassName} aria-busy={isFileReading} onAnimationEnd={handleFileAreaAnimationEnd}>
        <div className={styles.importFileRow}>
          <button type="button" className={styles.importFileBtn} disabled={isMappingSaving} onClick={handleFilePickerClick}><Upload size={14} />{filePickerLabel}</button>
          <span className={fileNameClassName}>{fileName ? <><FileText size={13} />{fileName}</> : messages.ImportPage.noFileSelected}</span>
        </div>
        {error && <p className={styles.importError}>{error}</p>}
      </div>

      {headers.length > 0 && (
        <ImportMappingPanel open={mappingOpen} mapping={mapping} columnOptions={previewModel.columnOptions} hasSourceRows={sourceRows !== null} disabled={isMappingSaving} xIdShake={xIdShake} onOpenChange={setMappingOpen} onColumnChange={handleColumnChange} onCastInputTypeChange={handleCastInputTypeChange} onXIdAnimationEnd={handleXIdAnimationEnd} />
      )}

      {!sourceRows ? (
        <div className={styles.importPreviewEmpty}>{messages.ImportPage.previewEmpty}</div>
      ) : (
        <ImportPreviewPanel open={previewOpen} sourceRowCount={sourceRows.length} castInputType={mapping.castInputType} model={previewModel} disabled={isFileReading || isMappingSaving} onOpenChange={setPreviewOpen} onOpenRawColumns={handleOpenRawColumns} onImportAndOpenLottery={handleImportAndOpenLottery} onImportOnly={handleImportOnly} />
      )}

      {sourceRows && rawColumnsOpen && (
        <RawColumnsDialog open={rawColumnsOpen} headers={headers} sourceRows={sourceRows} columnIndexes={previewModel.rawColumnIndexes} issueRowNumbers={previewModel.issueRowNumbers} xIdColumnIndex={previewModel.importMapping.x_id} onOpenChange={setRawColumnsOpen} />
      )}
    </div>
  );
}

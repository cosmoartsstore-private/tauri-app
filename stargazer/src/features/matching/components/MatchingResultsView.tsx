import { useMemo, useRef, useState } from 'react';
import { NoticeDialog } from '@/components/ConfirmModal';
import { downloadTsv } from '@/features/matching/utils/downloadTsv';
import type { MatchedCast, MatchingScoreSummary, TableSlot } from '@/features/matching/utils/matchingIo';
import { buildCastMatchingTsvRows, exportElementAsPng } from '@/features/matching/utils/matchingResultExport';
import { buildCastResultRows, buildResultRows, getAssignmentsForColumn, getCastResultColumnKeys, getCastResultColumnLabel, groupTableSlots } from '@/features/matching/utils/matchingResultView';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { CastBean, UserBean } from '@/types/entities';
import styles from './MatchingPage.module.css';
import { CastAssignmentList } from './MatchingResultCells';
import { MatchingTableRows } from './MatchingTableRows';

const DEFAULT_BACKUP_FILE_NAME = messages.MatchingPage.defaultBackupFileName;
const EXPORT_FILE_NAME_MAX_LENGTH = 200;
const CAST_RESULT_IMAGE_FILE_NAME = messages.MatchingPage.castResultImageFileName;
const TABLE_RESULT_IMAGE_FILE_NAME = messages.MatchingPage.tableResultImageFileName;

type PngExportTarget = 'cast' | 'table';

interface ExportError {
  title: string;
  message: string;
}

interface MatchingResultsViewProps {
  winners: UserBean[];
  casts: CastBean[];
  result: Map<string, MatchedCast[]> | null;
  tableSlots: TableSlot[] | undefined;
  scoreSummary: MatchingScoreSummary | null;
  showExportActions: boolean;
}

/** 現行結果と保存済み履歴で共通の、キャスト別・テーブル別結果を表示する。 */
export function MatchingResultsView({ winners, casts, result, tableSlots, scoreSummary, showExportActions }: MatchingResultsViewProps) {
  const castResultTableRef = useRef<HTMLDivElement>(null);
  const tableResultTableRef = useRef<HTMLDivElement>(null);
  // 再描画前の連続クリックと、二つの結果表の同時出力を同じロックで抑止する。
  const pngExportInProgressRef = useRef(false);
  const [pngExportTarget, setPngExportTarget] = useState<PngExportTarget | null>(null);
  const [exportError, setExportError] = useState<ExportError | null>(null);
  const [backupFileName, setBackupFileName] = useState(DEFAULT_BACKUP_FILE_NAME);
  const resultRows = useMemo(() => buildResultRows(winners, result), [result, winners]);
  const castResultRows = useMemo(() => buildCastResultRows(resultRows, casts), [casts, resultRows]);
  const castResultColumnKeys = useMemo(() => getCastResultColumnKeys(resultRows), [resultRows]);
  const groupedTables = useMemo(() => groupTableSlots(tableSlots), [tableSlots]);
  const castResultTableMinWidth = Math.max(760, 220 + castResultColumnKeys.length * 260);
  const totalAssignmentCount = scoreSummary
    ? scoreSummary.firstChoiceCount
      + scoreSummary.secondChoiceCount
      + scoreSummary.thirdChoiceCount
      + scoreSummary.flatPreferenceCount
      + scoreSummary.unpreferredCount
    : 0;

  const exportPng = async (target: PngExportTarget, node: HTMLElement | null, filename: string) => {
    if (pngExportInProgressRef.current) return;
    if (!node) {
      setExportError({ title: messages.MatchingPage.pngExportFailedTitle, message: messages.MatchingPage.pngExportFailed });
      return;
    }

    pngExportInProgressRef.current = true;
    setPngExportTarget(target);
    try {
      await exportElementAsPng(node, filename);
    } catch {
      setExportError({ title: messages.MatchingPage.pngExportFailedTitle, message: messages.MatchingPage.pngExportFailed });
    } finally {
      pngExportInProgressRef.current = false;
      setPngExportTarget(null);
    }
  };

  const handleExportCastResults = () => {
    void exportPng('cast', castResultTableRef.current, CAST_RESULT_IMAGE_FILE_NAME);
  };

  const handleExportTableResults = () => {
    void exportPng('table', tableResultTableRef.current, TABLE_RESULT_IMAGE_FILE_NAME);
  };

  const handleExportCastResultsAsTsv = () => {
    try {
      downloadTsv(buildCastMatchingTsvRows(castResultRows, castResultColumnKeys), backupFileName || DEFAULT_BACKUP_FILE_NAME);
    } catch {
      setExportError({ title: messages.MatchingPage.tsvExportFailedTitle, message: messages.MatchingPage.tsvExportFailed });
    }
  };

  return (
    <>
      {scoreSummary && (
        <section className={`${shared.sectionBlock} ${styles.scoreSummarySection}`}>
          <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleSm}`}>{messages.MatchingPage.scoreSummaryHeading}</h2>
          <p className={`${shared.pageHeaderSubtitle} ${styles.scoreSummaryDescription}`}>{messages.MatchingPage.scoreSummaryDescription}</p>
          <dl className={styles.scoreSummaryList}>
            <div className={styles.scoreSummaryItem}>
              <dt className={styles.scoreSummaryTerm}>{messages.MatchingPage.scoreSummaryTotalAssignments}</dt>
              <dd className={styles.scoreSummaryCount}>{messages.MatchingPage.scoreSummaryCount({ count: totalAssignmentCount })}</dd>
            </div>
            <div className={styles.scoreSummaryItem}>
              <dt className={styles.scoreSummaryTerm}>{messages.MatchingPage.scoreSummaryFirstChoice}</dt>
              <dd className={styles.scoreSummaryCount}>{messages.MatchingPage.scoreSummaryCount({ count: scoreSummary.firstChoiceCount })}</dd>
            </div>
            <div className={styles.scoreSummaryItem}>
              <dt className={styles.scoreSummaryTerm}>{messages.MatchingPage.scoreSummarySecondChoice}</dt>
              <dd className={styles.scoreSummaryCount}>{messages.MatchingPage.scoreSummaryCount({ count: scoreSummary.secondChoiceCount })}</dd>
            </div>
            <div className={styles.scoreSummaryItem}>
              <dt className={styles.scoreSummaryTerm}>{messages.MatchingPage.scoreSummaryThirdChoice}</dt>
              <dd className={styles.scoreSummaryCount}>{messages.MatchingPage.scoreSummaryCount({ count: scoreSummary.thirdChoiceCount })}</dd>
            </div>
            <div className={styles.scoreSummaryItem}>
              <dt className={styles.scoreSummaryTerm}>{messages.MatchingPage.scoreSummaryFlatPreference}</dt>
              <dd className={styles.scoreSummaryCount}>{messages.MatchingPage.scoreSummaryCount({ count: scoreSummary.flatPreferenceCount })}</dd>
            </div>
            <div className={styles.scoreSummaryItem}>
              <dt className={styles.scoreSummaryTerm}>{messages.MatchingPage.scoreSummaryUnpreferred}</dt>
              <dd className={styles.scoreSummaryCount}>{messages.MatchingPage.scoreSummaryCount({ count: scoreSummary.unpreferredCount })}</dd>
            </div>
          </dl>
          {scoreSummary.ngWarningCount > 0 && <p className={styles.scoreWarning} role="alert">{messages.MatchingPage.ngWarning({ count: scoreSummary.ngWarningCount })}</p>}
        </section>
      )}

      <section className={shared.sectionBlock} style={{ marginTop: 24 }}>
        <div className={`${styles.workflowSectionHeader} ${styles.workflowSectionHeaderRow}`}>
          <div>
            <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleMd}`}>{messages.MatchingPage.castResultsHeading}</h2>
            <p className={`${shared.pageHeaderSubtitle} ${shared.sectionSubtitleInline}`}>{messages.MatchingPage.castResultsDescription}</p>
          </div>
          {showExportActions && (
            <button type="button" className={shared.btnExportSecondary} aria-label={messages.MatchingPage.exportCastPngAriaLabel} aria-busy={pngExportTarget === 'cast'} disabled={pngExportTarget !== null} onClick={handleExportCastResults}>{pngExportTarget === 'cast' ? messages.MatchingPage.exportingPng : messages.MatchingPage.exportPng}</button>
          )}
        </div>

        <div ref={castResultTableRef} className={`${shared.tableContainer} ${shared.customScrollbar}`} style={{ marginTop: 16 }}>
          <table className={styles.matchingResultTable} style={{ minWidth: castResultTableMinWidth }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--surface-panel-muted)' }}>
                <th className={`${shared.tableHeaderCell} ${styles.matchingResultTable__cast}`}>{messages.MatchingPage.castHeader}</th>
                {castResultColumnKeys.map((columnKey) => (
                  <th key={columnKey ?? 'none'} className={shared.tableHeaderCell}>{getCastResultColumnLabel(columnKey)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {castResultRows.length === 0 && (
                <tr><td className={shared.tableCell} colSpan={castResultColumnKeys.length + 1} style={{ textAlign: 'center' }}>{messages.MatchingPage.noMatchingResults}</td></tr>
              )}
              {castResultRows.map((row) => (
                <tr key={row.cast.id}>
                  <td className={`${shared.tableCell} ${styles.matchingResultTable__cast}`}>{row.cast.name}</td>
                  {castResultColumnKeys.map((columnKey) => (
                    <td key={columnKey ?? 'none'} className={`${shared.tableCell} ${styles.matchingResultTable__matches}`}><CastAssignmentList assignments={getAssignmentsForColumn(row, columnKey)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {showExportActions && castResultRows.length > 0 && (
          <div className={styles.workflowResultToolbar} style={{ marginTop: 24 }}>
            <label className={`${shared.formGroup} ${styles.workflowResultToolbar__filename}`}>
              <span className={shared.formLabel}>{messages.MatchingPage.backupFileName}</span>
              <input type="text" className={shared.formInput} value={backupFileName} maxLength={EXPORT_FILE_NAME_MAX_LENGTH} onChange={(event) => setBackupFileName(event.target.value)} placeholder={DEFAULT_BACKUP_FILE_NAME} />
            </label>
            <button type="button" className={shared.btnExportPrimary} onClick={handleExportCastResultsAsTsv}>{messages.MatchingPage.saveTsv}</button>
          </div>
        )}
      </section>

      <section className={shared.sectionBlock} style={{ marginTop: 24 }}>
        <div className={`${styles.workflowSectionHeader} ${styles.workflowSectionHeaderRow}`}>
          <div>
            <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleMd}`}>{messages.MatchingPage.tableResultsHeading}</h2>
            <p className={`${shared.pageHeaderSubtitle} ${shared.sectionSubtitleInline}`}>{messages.MatchingPage.tableResultsDescription}</p>
          </div>
          {showExportActions && groupedTables.length > 0 && (
            <button type="button" className={shared.btnExportSecondary} aria-label={messages.MatchingPage.exportTablePngAriaLabel} aria-busy={pngExportTarget === 'table'} disabled={pngExportTarget !== null} onClick={handleExportTableResults}>{pngExportTarget === 'table' ? messages.MatchingPage.exportingPng : messages.MatchingPage.exportPng}</button>
          )}
        </div>

        {groupedTables.length === 0 ? (
          <div className={shared.pageCardNarrow} style={{ marginTop: 16, padding: 16 }}>{messages.MatchingPage.noTableResults}</div>
        ) : (
          <div ref={tableResultTableRef} className={`${shared.tableContainer} ${shared.customScrollbar}`} style={{ marginTop: 16 }}>
            <table className={`${styles.matchingResultTable} ${styles.matchingTableResultTable}`}>
              <thead>
                <tr style={{ backgroundColor: 'var(--surface-panel-muted)' }}>
                  <th className={`${shared.tableHeaderCell} ${styles.matchingResultTable__table}`}>{messages.MatchingPage.tableHeader}</th>
                  <th className={`${shared.tableHeaderCell} ${styles.matchingResultTable__seat}`}>{messages.MatchingPage.seatHeader}</th>
                  <th className={`${shared.tableHeaderCell} ${styles.matchingResultTable__guest}`}>{messages.MatchingPage.applicantHeader}</th>
                  <th className={`${shared.tableHeaderCell} ${styles.matchingResultTable__id}`}>{messages.MatchingPage.xIdHeader}</th>
                  <th className={`${shared.tableHeaderCell} ${styles.matchingResultTable__matches}`}>{messages.MatchingPage.assignedCastsHeader}</th>
                </tr>
              </thead>
              <tbody><MatchingTableRows groups={groupedTables} /></tbody>
            </table>
          </div>
        )}
      </section>

      {exportError && (
        <NoticeDialog title={exportError.title} message={exportError.message} closeLabel={messages.common.close} onClose={() => setExportError(null)} />
      )}
    </>
  );
}

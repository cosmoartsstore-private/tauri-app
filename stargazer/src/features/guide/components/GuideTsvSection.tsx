import { Download, MoreVertical, Sheet } from 'lucide-react';
import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import { formatXAccountIdForDisplay } from '@/utils/xId';
import styles from './GuidePage.module.css';

const SAMPLE_ROWS = [{ timestamp: '2026/7/25 20:14:08', username: messages.GuidePage.flow.applicantData.sampleUser1, xId: messages.GuidePage.flow.applicantData.sampleXId1, preference: messages.GuidePage.sample.castA }, { timestamp: '2026/7/25 20:18:42', username: messages.GuidePage.flow.applicantData.sampleUser2, xId: messages.GuidePage.flow.applicantData.sampleXId2, preference: messages.GuidePage.sample.castB }, { timestamp: '2026/7/25 20:23:11', username: messages.GuidePage.flow.applicantData.sampleUser3, xId: messages.GuidePage.flow.applicantData.sampleXId3, preference: messages.GuidePage.sample.castC }] as const;

function FormsResponseSample() {
  return (
    <figure className={styles.guideTsvSample}>
      <figcaption className={styles.guideTsvSampleCaption}>{messages.GuidePage.tsv.formsSampleCaption}</figcaption>
      <div className={styles.guideFormsMock}>
        <div className={styles.guideFormsTitlebar}>
          <strong>{messages.GuidePage.tsv.formTitle}</strong>
          <MoreVertical size={17} aria-hidden="true" />
        </div>
        <div className={styles.guideFormsTabs}>
          <span>{messages.GuidePage.tsv.questionsTab}</span>
          <span className={styles.guideFormsTabActive}>{messages.GuidePage.tsv.responsesTab}</span>
          <span>{messages.GuidePage.tsv.settingsTab}</span>
        </div>
        <div className={styles.guideFormsResponseCard}>
          <div>
            <strong>{messages.GuidePage.tsv.responseCount}</strong>
            <span>{messages.GuidePage.tsv.acceptingResponses}</span>
          </div>
          <div className={styles.guideFormsActions}>
            <span className={styles.guideFormsSheetIcon} aria-hidden="true"><Sheet size={19} /></span>
            <MoreVertical size={19} aria-hidden="true" />
          </div>
        </div>
        <div className={styles.guideFormsMenu}>
          <span className={styles.guideFormsMenuItemActive}>{messages.GuidePage.tsv.linkSpreadsheet}</span>
        </div>
        <div className={styles.guideFormsCallout}>{messages.GuidePage.tsv.clickHere}</div>
      </div>
    </figure>
  );
}

function SpreadsheetDownloadSample() {
  const menuLabels = [
    messages.GuidePage.tsv.fileMenu,
    messages.GuidePage.tsv.editMenu,
    messages.GuidePage.tsv.viewMenu,
    messages.GuidePage.tsv.insertMenu,
    messages.GuidePage.tsv.formatMenu,
    messages.GuidePage.tsv.dataMenu,
    messages.GuidePage.tsv.toolsMenu,
  ];

  return (
    <figure className={styles.guideTsvSample}>
      <figcaption className={styles.guideTsvSampleCaption}>{messages.GuidePage.tsv.sheetSampleCaption}</figcaption>
      <div className={styles.guideSpreadsheetMock}>
        <div className={styles.guideSpreadsheetTitlebar}>
          <span className={styles.guideSpreadsheetAppIcon} aria-hidden="true"><Sheet size={22} /></span>
          <strong>{messages.GuidePage.tsv.sampleFileName}</strong>
        </div>
        <div className={styles.guideSpreadsheetMenuBar}>
          {menuLabels.map((label, index) => (
            <span key={label} className={index === 0 ? styles.guideSpreadsheetMenuActive : undefined}>{label}</span>
          ))}
        </div>
        <div className={styles.guideSpreadsheetFormulaBar}>
          <span>A1</span>
          <span className={styles.guideSpreadsheetFormulaIcon}>fx</span>
          <span />
        </div>
        <div className={styles.guideSpreadsheetGridWrap}>
          <table className={styles.guideSpreadsheetGrid} aria-label={messages.GuidePage.tsv.sheetSampleCaption}>
            <thead>
              <tr>
                <th aria-label={messages.GuidePage.tsv.rowNumberHeader} />
                {['A', 'B', 'C', 'D'].map(column => <th key={column} scope="col">{column}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">1</th>
                <td className={styles.guideSpreadsheetHeaderCell}>{messages.GuidePage.tsv.timestampHeader}</td>
                <td className={styles.guideSpreadsheetHeaderCell}>{messages.GuidePage.label.userName}</td>
                <td className={styles.guideSpreadsheetHeaderCell}>{messages.GuidePage.label.xId}</td>
                <td className={styles.guideSpreadsheetHeaderCell}>{messages.GuidePage.label.preference1}</td>
              </tr>
              {SAMPLE_ROWS.map((row, index) => (
                <tr key={row.xId}>
                  <th scope="row">{index + 2}</th>
                  <td>{row.timestamp}</td>
                  <td>{row.username}</td>
                  <td>{formatXAccountIdForDisplay(row.xId)}</td>
                  <td>{row.preference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={styles.guideSpreadsheetTabs}>
          <span aria-hidden="true">＋</span>
          <strong>{messages.GuidePage.tsv.sampleSheetName}</strong>
        </div>
        <div className={styles.guideSpreadsheetFileMenu}>
          <span>{messages.GuidePage.tsv.newMenu}</span>
          <span>{messages.GuidePage.tsv.openMenu}</span>
          <span className={styles.guideSpreadsheetDownloadItem}>{messages.GuidePage.tsv.downloadMenu}<span aria-hidden="true">›</span></span>
        </div>
        <div className={styles.guideSpreadsheetDownloadMenu}>
          <span>{messages.GuidePage.tsv.excelFormat}</span>
          <span>{messages.GuidePage.tsv.csvFormat}</span>
          <strong>{messages.GuidePage.tsv.tsvFormat}</strong>
        </div>
      </div>
    </figure>
  );
}

/** スプレッドシートからTSVを準備する手順を表示する。 */
export function GuideTsvSection() {
  return (
    <section className={`${styles.guideSection} ${styles.guideTsvSection}`}>
      <h2 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleMd} ${styles.guideSectionTitle}`}><Sheet size={22} />{messages.GuidePage.tsv.title}</h2>
      <p className={`${shared.pageHeaderSubtitle} ${styles.guideTsvDescription}`}>{messages.GuidePage.tsv.description}</p>
      <div className={styles.guideStackVertical}>
        <article className={styles.guideCard}>
          <div className={styles.guideTsvStepLayout}>
            <div className={styles.guideTsvInstructions}>
              <h3 className={styles.guideTsvStepHeading}><Sheet size={18} />{messages.GuidePage.tsv.stepATitle}</h3>
              <ol className={styles.guideNumberedSteps}>
                <li>{messages.GuidePage.tsv.stepA1}</li>
                <li>{messages.GuidePage.tsv.stepA2}</li>
                <li>{messages.GuidePage.tsv.stepA3}</li>
              </ol>
            </div>
            <FormsResponseSample />
          </div>
        </article>
        <article className={styles.guideCard}>
          <div className={styles.guideTsvStepLayout}>
            <div className={styles.guideTsvInstructions}>
              <h3 className={styles.guideTsvStepHeading}><Download size={18} />{messages.GuidePage.tsv.stepBTitle}</h3>
              <ol className={styles.guideNumberedSteps}>
                <li>{messages.GuidePage.tsv.stepB1}</li>
                <li>{messages.GuidePage.tsv.stepB2}</li>
                <li>{messages.GuidePage.tsv.stepB3}</li>
              </ol>
            </div>
            <SpreadsheetDownloadSample />
          </div>
        </article>
      </div>
    </section>
  );
}

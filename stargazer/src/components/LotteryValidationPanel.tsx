// 抽選条件の検証結果と抽選開始操作を表示します。

import { messages } from '@/messages/ja';
import shared from '@/styles/shared.module.css';
import type { LotteryValidationResult } from '@/utils/lotteryValidation';
import styles from './LotteryValidationPanel.module.css';

interface LotteryValidationPanelProps {
  validation: LotteryValidationResult;
  onRunClick: () => void;
  title?: string;
  description?: string;
  readySubtext?: string;
  runLabel?: string;
  runDisabled?: boolean;
}

export function LotteryValidationPanel({ validation, onRunClick, title, description, readySubtext = messages.LotteryValidationPanel.defaultReadySubtext, runLabel = messages.LotteryValidationPanel.defaultRunLabel, runDisabled = false }: LotteryValidationPanelProps) {
  // 検証メッセージの有無から、表示するバッジと実行可否を決定する。
  const hasErrors = validation.errors.length > 0;
  const hasWarnings = validation.warnings.length > 0;
  const hasInfo = validation.info.length > 0;

  return (
    <div className={styles.lotteryFormCard}>
      {title && (
        <div className={styles.workflowColumnHeader}>
          <strong>{title}</strong>
          {description && <span>{description}</span>}
        </div>
      )}

      <div className={styles.lotteryValidationPanel}>
        <div className={styles.lotteryValidationHeader} aria-live="polite">
          {hasErrors && <span className={`${styles.lotteryValidationBadge} ${styles.lotteryValidationBadgeError}`}>{messages.LotteryValidationPanel.errorBadge}</span>}
          {hasWarnings && <span className={`${styles.lotteryValidationBadge} ${styles.lotteryValidationBadgeWarning}`}>{messages.LotteryValidationPanel.warningBadge}</span>}
          {hasInfo && <span className={`${styles.lotteryValidationBadge} ${styles.lotteryValidationBadgeInfo}`}>{messages.LotteryValidationPanel.infoBadge}</span>}
        </div>

        <div className={`${styles.lotteryValidationContent} ${shared.customScrollbar}`}>
          {!hasErrors && !hasWarnings && !hasInfo ? (
            /* 問題がない場合は、実行準備完了を表示する。 */
            <div className={styles.lotteryValidationEmpty}>
              <p className={styles.lotteryValidationEmptyText}>{messages.LotteryValidationPanel.noProblems}</p>
              <p className={styles.lotteryValidationEmptySubtext}>{readySubtext}</p>
            </div>
          ) : (
            /* 問題がある場合は、検証メッセージを一覧表示する。 */
            <div className={styles.lotteryValidationList}>
              {validation.info.map((message) => (
                <div key={`info-${message}`} className={`${styles.lotteryValidationItem} ${styles.lotteryValidationItemInfo}`}>
                  <strong className={styles.lotteryValidationItemLabel}>{messages.LotteryValidationPanel.infoBadge}</strong>
                  {message}
                </div>
              ))}
              {validation.errors.map((error) => (
                <div key={`error-${error}`} className={`${styles.lotteryValidationItem} ${styles.lotteryValidationItemError}`}>
                  <strong className={styles.lotteryValidationItemLabel}>{messages.LotteryValidationPanel.errorBadge}</strong>
                  {error}
                </div>
              ))}
              {validation.warnings.map((warning) => (
                <div key={`warning-${warning}`} className={`${styles.lotteryValidationItem} ${styles.lotteryValidationItemWarning}`}>
                  <strong className={styles.lotteryValidationItemLabel}>{messages.LotteryValidationPanel.warningBadge}</strong>
                  {warning}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className={styles.lotteryActionBar}>
        <button type="button" onClick={onRunClick} className={`${shared.btnPrimary} ${shared.btnPrimaryFull}`} disabled={hasErrors || runDisabled}>{runLabel}</button>
      </div>
    </div>
  );
}

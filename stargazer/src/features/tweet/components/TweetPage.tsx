// 投稿テンプレートの編集・保存と投稿文プレビューの生成を提供するページ。

import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NoticeDialog } from '@/components/ConfirmModal';
import { COPY_FEEDBACK_DURATION_MS } from '@/config/constants';
import { useTweetTemplate } from '@/features/tweet/hooks/useTweetTemplate';
import { buildTweetPreview, DEFAULT_TWEET_TEMPLATE, TWEET_POST_CHARACTER_LIMIT, TWEET_TEMPLATE_MAX_LENGTH } from '@/features/tweet/utils/tweetTemplate';
import { getOpenEventContext, isCurrentEventContext, waitForSuccessfulEventWrites } from '@/lib/db/repositories/commandContext';
import { registerPendingPageCommit } from '@/lib/pageCommitRegistry';
import { messages } from '@/messages/ja';
import { useAppContext } from '@/stores/useAppContext';
import shared from '@/styles/shared.module.css';
import styles from './TweetPage.module.css';

// 編集欄へ挿入できる投稿テンプレートの置換項目。
const PLACEHOLDERS = [{ key: '{casts}', label: messages.TweetPage.castsPlaceholder, ariaLabel: messages.TweetPage.insertCastsAriaLabel }, { key: '{event_name}', label: messages.TweetPage.eventNamePlaceholder, ariaLabel: messages.TweetPage.insertEventNameAriaLabel }];

type Placeholder = (typeof PLACEHOLDERS)[number];

interface PlaceholderButtonProps {
  placeholder: Placeholder;
  disabled: boolean;
  onSelect: (placeholder: string) => void;
}

function PlaceholderButton({ placeholder, disabled, onSelect }: PlaceholderButtonProps) {
  const handleClick = () => onSelect(placeholder.key);

  return (
    <button type="button" className={styles.tweetPlaceholderChip} disabled={disabled} onClick={handleClick} aria-label={placeholder.ariaLabel}>{placeholder.label}</button>
  );
}

export function TweetPage() {
  // イベント表示、コピー通知、永続化済みテンプレートの画面状態。
  const { casts: allCasts, currentEventName } = useAppContext();
  const [copied, setCopied] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);
  const { template, canEditTemplate, isLoading, alertMessage, setAlertMessage, updateTemplate, appendPlaceholder, flushTemplate } = useTweetTemplate(currentEventName);

  // 投稿テンプレートの書込み中は、失敗通知を表示するこの画面を確定前に破棄しない。
  useEffect(() => {
    return registerPendingPageCommit(async () => {
      if (currentEventName === null) return true;
      if (!await flushTemplate()) return false;
      const context = getOpenEventContext(currentEventName);
      if (context === null) return false;
      try {
        await waitForSuccessfulEventWrites(context);
        return isCurrentEventContext(context);
      } catch {
        return false;
      }
    });
  }, [currentEventName, flushTemplate]);

  useEffect(() => () => {
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
  }, []);

  // 現在の出席キャストとイベント名から投稿プレビューを生成する。
  const casts = useMemo(() => allCasts.filter((cast) => cast.is_present).map((cast) => cast.name), [allCasts]);
  const preview = useMemo(() => buildTweetPreview(template, casts, currentEventName ?? ''), [casts, currentEventName, template]);

  // 編集、クリップボード、確認ダイアログのUIイベント。
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        copyResetTimerRef.current = null;
        setCopied(false);
      }, COPY_FEEDBACK_DURATION_MS);
    } catch {
      setAlertMessage(messages.TweetPage.copyFailed);
    }
  };

  const handleAlertConfirm = () => {
    setAlertMessage(null);
  };

  const handleResetTemplate = () => {
    updateTemplate(DEFAULT_TWEET_TEMPLATE);
  };

  const handleTemplateInputChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    updateTemplate(event.target.value);
  };

  const handleTemplateBlur = () => {
    void flushTemplate();
  };

  const handleCopyClick = () => {
    void handleCopy();
  };

  // コピー結果と文字数に応じた表示状態。
  const copyButtonClassName = [
    styles.tweetCopyButton,
    copied ? styles.tweetCopyButtonCopied : '',
  ].filter(Boolean).join(' ');
  const characterCountClassName = [
    styles.tweetCharCount,
    preview.length > TWEET_POST_CHARACTER_LIMIT ? styles.tweetCharCountOverLimit : '',
  ].filter(Boolean).join(' ');
  const characterCountMessage = preview.length > TWEET_POST_CHARACTER_LIMIT
    ? messages.TweetPage.characterCountOverLimit({ count: preview.length })
    : messages.TweetPage.characterCount({ count: preview.length });
  const copyButtonLabel = copied ? messages.TweetPage.copyComplete : messages.TweetPage.copyToClipboard;

  return (
    <div className={`${shared.pageWrapper} ${shared.pageWrapperInner}`}>
      {alertMessage && (
        <NoticeDialog title={messages.TweetPage.pageTitle} message={alertMessage} closeLabel={messages.common.close} onClose={handleAlertConfirm} />
      )}
      <div className={`${shared.pageHeader} ${shared.pageHeaderTight}`}>
        <h1 className={`${shared.pageHeaderTitle} ${shared.pageHeaderTitleLg}`}>{messages.TweetPage.pageTitle}</h1>
        <p className={shared.pageHeaderSubtitle}>
          {messages.TweetPage.descriptionPrefix}
          <strong>{messages.TweetPage.attendingCasts}</strong>
          {messages.TweetPage.descriptionSuffix}
        </p>
      </div>

      <div className={styles.tweetLayout}>
        {/* 左: 編集 */}
        <div className={styles.tweetLayout__editor} aria-busy={isLoading}>
          <div className={styles.tweetEditorHeader}>
            <label className={shared.importSectionLabel} htmlFor="tweet-template">{messages.TweetPage.editorHeading}</label>
            <button type="button" className={`${shared.btnSecondary} ${styles.tweetResetButton}`} disabled={!canEditTemplate} onClick={handleResetTemplate}>{messages.TweetPage.resetTemplate}</button>
          </div>

          {isLoading && <p role="status" className={shared.pageHeaderSubtitle}>{messages.TweetPage.templateLoading}</p>}
          <textarea id="tweet-template" name="tweet-template" className={`${styles.tweetTemplateTextarea} ${shared.customScrollbar}`} value={template} maxLength={TWEET_TEMPLATE_MAX_LENGTH} disabled={!canEditTemplate} onChange={handleTemplateInputChange} onBlur={handleTemplateBlur} rows={10} spellCheck={false} />

          <div className={styles.tweetPlaceholderList}>
            <span className={`${shared.importSectionLabel} ${styles.tweetPlaceholderHeading}`}>{messages.TweetPage.placeholdersHeading}</span>
            {PLACEHOLDERS.map((placeholder) => (<PlaceholderButton key={placeholder.key} placeholder={placeholder} disabled={!canEditTemplate} onSelect={appendPlaceholder} />))}
          </div>

          {casts.length === 0 && (
            <p className={`${shared.importErrorMsg} ${styles.tweetNoAttendingCasts}`}>{messages.TweetPage.noAttendingCasts}</p>
          )}
        </div>

        {/* 右: プレビュー */}
        <div className={styles.tweetLayout__preview}>
          <span className={shared.importSectionLabel}>{messages.TweetPage.previewHeading}</span>
          <div className={`${styles.tweetPreviewBox} ${shared.customScrollbar}`}>{preview}</div>
          <div className={characterCountClassName}>{characterCountMessage}</div>

          <div className={styles.tweetActions}>
            <button type="button" className={copyButtonClassName} disabled={!canEditTemplate} onClick={handleCopyClick}>{copyButtonLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_TWEET_TEMPLATE, limitTweetTemplate, resolveTweetTemplate, TWEET_TEMPLATE_KEY } from '@/features/tweet/utils/tweetTemplate';
import { getOpenEventContext, isCurrentEventContext, waitForEventWritesToSettle } from '@/lib/db/repositories/commandContext';
import { getSetting, setSetting } from '@/lib/db/repositories/settingsRepository';
import { messages } from '@/messages/ja';

const TWEET_TEMPLATE_SAVE_DEBOUNCE_MS = 300;

interface PendingTemplateSave {
  value: string;
  mutationGeneration: number;
}

/** イベント単位の投稿テンプレートを読み書きし、失敗時の復元を調停する。 */
export function useTweetTemplate(currentEventName: string | null) {
  const [template, setTemplate] = useState(DEFAULT_TWEET_TEMPLATE);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<{ eventName: string | null; status: 'ready' | 'loading' | 'failed'; }>({ eventName: null, status: 'ready' });

  // 世代番号と最新入力値により、遅れて完了した読み書きが新しい編集を上書きしないようにする。
  const mutationGenerationRef = useRef(0);
  const templateValueRef = useRef(DEFAULT_TWEET_TEMPLATE);
  const pendingSaveRef = useRef<PendingTemplateSave | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const canEditTemplate = (
    currentEventName !== null
    && loadState.eventName === currentEventName
    && loadState.status === 'ready'
  );
  const canEditTemplateRef = useRef(canEditTemplate);
  canEditTemplateRef.current = canEditTemplate;
  const isLoading = currentEventName !== null && (
    loadState.eventName !== currentEventName || loadState.status === 'loading'
  );

  useEffect(() => {
    // イベント境界で世代を更新し、前イベントの表示値と通知を引き継がない。
    const mutationGeneration = mutationGenerationRef.current + 1;
    mutationGenerationRef.current = mutationGeneration;
    templateValueRef.current = DEFAULT_TWEET_TEMPLATE;
    setTemplate(DEFAULT_TWEET_TEMPLATE);
    setAlertMessage(null);
    setLoadState({
      eventName: currentEventName,
      status: currentEventName === null ? 'ready' : 'loading',
    });

    const context = getOpenEventContext(currentEventName);
    if (context === null) {
      if (currentEventName !== null) {
        setLoadState({ eventName: currentEventName, status: 'failed' });
        setAlertMessage(messages.TweetPage.loadFailed);
      }
      return undefined;
    }
    let isCurrentRequest = true;
    void (async () => {
      try {
        await waitForEventWritesToSettle(context);
        if (
          !isCurrentRequest
          || !isCurrentEventContext(context)
          || mutationGenerationRef.current !== mutationGeneration
        ) return;
        const saved = await getSetting(TWEET_TEMPLATE_KEY);
        if (
          !isCurrentRequest
          || !isCurrentEventContext(context)
          || mutationGenerationRef.current !== mutationGeneration
        ) return;
        const nextTemplate = resolveTweetTemplate(saved);
        templateValueRef.current = nextTemplate;
        setTemplate(nextTemplate);
        setLoadState({ eventName: currentEventName, status: 'ready' });
      } catch {
        if (
          !isCurrentRequest
          || !isCurrentEventContext(context)
          || mutationGenerationRef.current !== mutationGeneration
        ) return;
        setLoadState({ eventName: currentEventName, status: 'failed' });
        setAlertMessage(messages.TweetPage.loadFailed);
      }
    })();

    return () => {
      isCurrentRequest = false;
    };
  }, [currentEventName]);

  const persistTemplate = useCallback(async (value: string, mutationGeneration: number): Promise<boolean> => {
    const context = getOpenEventContext(currentEventName);
    if (context === null) return false;
    try {
      await setSetting(TWEET_TEMPLATE_KEY, value);
      return true;
    } catch {
      if (
        !isCurrentEventContext(context)
        || mutationGenerationRef.current !== mutationGeneration
      ) return false;
      try {
        await waitForEventWritesToSettle(context);
        if (
          !isCurrentEventContext(context)
          || mutationGenerationRef.current !== mutationGeneration
        ) return false;
        const saved = await getSetting(TWEET_TEMPLATE_KEY);
        if (
          !isCurrentEventContext(context)
          || mutationGenerationRef.current !== mutationGeneration
        ) return false;
        const nextTemplate = resolveTweetTemplate(saved);
        templateValueRef.current = nextTemplate;
        setTemplate(nextTemplate);
        setAlertMessage(messages.TweetPage.saveFailedRestored);
      } catch {
        if (
          isCurrentEventContext(context)
          && mutationGenerationRef.current === mutationGeneration
        ) {
          setAlertMessage(messages.TweetPage.saveFailedReloadRequired);
        }
      }
      return false;
    }
  }, [currentEventName]);

  /** 予約中の最新値を直ちに保存し、画面遷移側が完了を待てるようにする。 */
  const flushTemplate = useCallback(async (): Promise<boolean> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pendingSave = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pendingSave === null) return true;
    return persistTemplate(pendingSave.value, pendingSave.mutationGeneration);
  }, [persistTemplate]);

  /** 連続入力中のDB書込みを最新値一件へ集約する。 */
  const scheduleTemplatePersist = useCallback((pendingSave: PendingTemplateSave) => {
    pendingSaveRef.current = pendingSave;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const scheduledSave = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (scheduledSave !== null) {
        void persistTemplate(scheduledSave.value, scheduledSave.mutationGeneration);
      }
    }, TWEET_TEMPLATE_SAVE_DEBOUNCE_MS);
  }, [persistTemplate]);

  // 画面遷移は登録済みcommitが先にflushする。ここでは切替後に旧timerを残さない。
  useEffect(() => () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;
  }, [currentEventName]);

  const updateTemplate = (value: string) => {
    if (!canEditTemplateRef.current) return;
    const limitedValue = limitTweetTemplate(value);
    const mutationGeneration = mutationGenerationRef.current + 1;
    mutationGenerationRef.current = mutationGeneration;
    templateValueRef.current = limitedValue;
    setTemplate(limitedValue);
    scheduleTemplatePersist({ value: limitedValue, mutationGeneration });
  };

  const appendPlaceholder = (key: string) => {
    updateTemplate(templateValueRef.current + key);
  };

  return {
    template,
    canEditTemplate,
    isLoading,
    alertMessage,
    setAlertMessage,
    updateTemplate,
    appendPlaceholder,
    flushTemplate,
  };
}

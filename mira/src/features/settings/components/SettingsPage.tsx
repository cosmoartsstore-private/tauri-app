import { useCallback, useEffect, useRef, useState } from 'react';
import avatarImg from '@/assets/avatar.jpg';
import { REMIND_OPTIONS } from '@/config/constants';
import { setSetting, setViewHourRange } from '@/features/settings/api/settingsApi';
import {
  getSettings,
  getStartupInfo,
  registerToStellarecord,
  unregisterFromStellarecord,
} from '@/lib/commands';
import { confirmDialog } from '@/lib/confirmDialog';
import { showToast } from '@/lib/toast';
import { MESSAGES } from '@/messages/ja';
import { settings, stellaConnected } from '@/stores/store';
import { useStore } from '@/stores/useStore';
import { errMessage } from '@/utils/error';

const FONT_OPTIONS = [
  { value: 'Yomogi', label: 'Yomogi' },
  { value: 'Yusei Magic', label: 'Yusei Magic' },
  { value: 'Kiwi Maru', label: 'Kiwi Maru' },
  { value: 'Hachi Maru Pop', label: 'Hachi Maru Pop' },
] as const;

const FONT_SCOPE_OPTIONS = [
  { value: 'content_only', label: 'メモのみ' },
  { value: 'all', label: 'アプリ全体' },
] as const;

async function refreshSettings(): Promise<void> {
  const s = await getSettings();
  settings.set(s);
}

// 設定画面。フォント・表示・メモ・レビュー・通知音・StellaRecord 連携を DB と即時同期する。
export function SettingsPage() {
  const s = useStore(settings);
  const connected = useStore(stellaConnected);

  const [viewHourStartDraft, setViewHourStartDraft] = useState(String(s.view_hour_start));
  const [viewHourEndDraft, setViewHourEndDraft] = useState(String(s.view_hour_end));
  const [memoMaxLenDraft, setMemoMaxLenDraft] = useState(String(s.memo_max_length));
  const [optimisticStrings, setOptimisticStrings] = useState<Record<string, string>>({});
  const [optimisticBools, setOptimisticBools] = useState<Record<string, boolean>>({});
  const [integrationBusy, setIntegrationBusy] = useState(false);

  const toggleSeqRef = useRef<Record<string, number>>({});
  const toggleChainRef = useRef<Record<string, Promise<void>>>({});
  const lastCommittedNumRef = useRef({
    view_hour_start: s.view_hour_start,
    view_hour_end: s.view_hour_end,
    memo_max_length: s.memo_max_length,
  });
  const handledChangeRef = useRef<
    Record<'view_hour_start' | 'view_hour_end' | 'memo_max_length', boolean>
  >({
    view_hour_start: false,
    view_hour_end: false,
    memo_max_length: false,
  });
  const lastHandledChangeEventRef = useRef<Event | null>(null);
  const viewHourStartInputRef = useRef<HTMLInputElement>(null);
  const viewHourEndInputRef = useRef<HTMLInputElement>(null);
  const memoMaxLenInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    lastCommittedNumRef.current.view_hour_start = s.view_hour_start;
    setViewHourStartDraft(String(s.view_hour_start));
  }, [s.view_hour_start]);

  useEffect(() => {
    lastCommittedNumRef.current.view_hour_end = s.view_hour_end;
    setViewHourEndDraft(String(s.view_hour_end));
  }, [s.view_hour_end]);

  useEffect(() => {
    lastCommittedNumRef.current.memo_max_length = s.memo_max_length;
    setMemoMaxLenDraft(String(s.memo_max_length));
  }, [s.memo_max_length]);

  const currentFontScope = optimisticStrings.font_scope ?? (s.font_scope || 'content_only');
  const currentTransitionEnabled = optimisticBools.transition_enabled ?? s.transition_enabled;
  const currentSnapshotEnabled = optimisticBools.snapshot_enabled ?? s.snapshot_enabled;
  const currentSoundEnabled = optimisticBools.reminder_sound_enabled ?? s.reminder_sound_enabled;

  const handleFontChange = (nextFont: string) => {
    void (async () => {
      try {
        await setSetting('font_family', nextFont);
        await refreshSettings();
      } catch (err) {
        showToast({
          title: MESSAGES.errors.fontSaveFailed,
          body: errMessage(err),
          kind: 'error',
        });
      }
    })();
  };

  const enqueueToggleSave = (key: string, value: string, onDone: (isLatest: boolean) => void) => {
    const seq = (toggleSeqRef.current[key] ?? 0) + 1;
    toggleSeqRef.current[key] = seq;
    const prev = toggleChainRef.current[key] ?? Promise.resolve();
    const run = prev
      .then(async () => {
        try {
          await setSetting(key, value);
          if (toggleSeqRef.current[key] !== seq) return;
          const latest = await getSettings();
          if (toggleSeqRef.current[key] !== seq) return;
          settings.set(latest);
        } catch (err) {
          showToast({
            title: MESSAGES.errors.settingSaveFailed,
            body: errMessage(err),
            kind: 'error',
          });
        } finally {
          onDone(toggleSeqRef.current[key] === seq);
        }
      })
      .finally(() => {
        if (toggleChainRef.current[key] === run) {
          delete toggleChainRef.current[key];
        }
      });
    toggleChainRef.current[key] = run;
  };

  const handleStringToggle = (key: string, nextValue: string, currentValue: string) => {
    if (nextValue === currentValue) return;
    setOptimisticStrings((prev) => ({ ...prev, [key]: nextValue }));
    enqueueToggleSave(key, nextValue, (isLatest) => {
      if (!isLatest) return;
      setOptimisticStrings((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    });
  };

  const handleBoolToggle = (key: string, nextBool: boolean, currentBool: boolean) => {
    if (nextBool === currentBool) return;
    setOptimisticBools((prev) => ({ ...prev, [key]: nextBool }));
    enqueueToggleSave(key, nextBool ? '1' : '0', (isLatest) => {
      if (!isLatest) return;
      setOptimisticBools((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    });
  };

  const commitViewHour = useCallback((key: 'view_hour_start' | 'view_hour_end', raw: string) => {
    const min = key === 'view_hour_start' ? 0 : 1;
    const max = key === 'view_hour_start' ? 29 : 30;
    const cur = settings.get();
    const trimmed = raw.trim();
    const vRaw = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
    if (Number.isNaN(vRaw)) {
      if (key === 'view_hour_start') setViewHourStartDraft(String(cur.view_hour_start));
      else setViewHourEndDraft(String(cur.view_hour_end));
      return;
    }
    const v = Math.min(max, Math.max(min, vRaw));

    const start = key === 'view_hour_start' ? v : lastCommittedNumRef.current.view_hour_start;
    const end = key === 'view_hour_end' ? v : lastCommittedNumRef.current.view_hour_end;
    if (start >= end) {
      if (key === 'view_hour_start') setViewHourStartDraft(String(cur.view_hour_start));
      else setViewHourEndDraft(String(cur.view_hour_end));
      showToast({
        title: MESSAGES.errors.viewHourRangeInvalidTitle,
        body: MESSAGES.errors.viewHourRangeInvalidBody,
        kind: 'error',
      });
      return;
    }

    if (key === 'view_hour_start') setViewHourStartDraft(String(v));
    else setViewHourEndDraft(String(v));

    if (
      start === lastCommittedNumRef.current.view_hour_start &&
      end === lastCommittedNumRef.current.view_hour_end
    ) {
      return;
    }

    lastCommittedNumRef.current.view_hour_start = start;
    lastCommittedNumRef.current.view_hour_end = end;

    void (async () => {
      try {
        await setViewHourRange(start, end);
        await refreshSettings();
      } catch (err) {
        const latest = settings.get();
        lastCommittedNumRef.current.view_hour_start = latest.view_hour_start;
        lastCommittedNumRef.current.view_hour_end = latest.view_hour_end;
        if (key === 'view_hour_start') setViewHourStartDraft(String(latest.view_hour_start));
        else setViewHourEndDraft(String(latest.view_hour_end));
        showToast({
          title: MESSAGES.errors.viewHourSaveFailed,
          body: errMessage(err),
          kind: 'error',
        });
      }
    })();
  }, []);

  const commitMemoMaxLength = useCallback((raw: string) => {
    const cur = settings.get();
    const trimmed = raw.trim();
    const vRaw = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
    if (Number.isNaN(vRaw)) {
      setMemoMaxLenDraft(String(cur.memo_max_length));
      return;
    }
    const v = Math.min(100_000, Math.max(1, vRaw));
    setMemoMaxLenDraft(String(v));
    if (v === lastCommittedNumRef.current.memo_max_length) {
      return;
    }
    lastCommittedNumRef.current.memo_max_length = v;
    void (async () => {
      try {
        await setSetting('memo_max_length', String(v));
        await refreshSettings();
      } catch (err) {
        const latest = settings.get();
        lastCommittedNumRef.current.memo_max_length = latest.memo_max_length;
        setMemoMaxLenDraft(String(latest.memo_max_length));
        showToast({
          title: MESSAGES.errors.settingSaveFailed,
          body: errMessage(err),
          kind: 'error',
        });
      }
    })();
  }, []);

  // スピンボタン操作で即座に保存できるようネイティブ change イベントも購読する。
  // 直後に発生する同一イベント列の React onChange / onBlur による上書き・重複トーストを抑止する。
  useEffect(() => {
    const startEl = viewHourStartInputRef.current;
    const endEl = viewHourEndInputRef.current;
    const maxLenEl = memoMaxLenInputRef.current;

    const onStartChange = (ev: Event) => {
      if (!startEl) return;
      lastHandledChangeEventRef.current = ev;
      handledChangeRef.current.view_hour_start = true;
      commitViewHour('view_hour_start', startEl.value);
    };
    const onEndChange = (ev: Event) => {
      if (!endEl) return;
      lastHandledChangeEventRef.current = ev;
      handledChangeRef.current.view_hour_end = true;
      commitViewHour('view_hour_end', endEl.value);
    };
    const onMaxLenChange = (ev: Event) => {
      if (!maxLenEl) return;
      lastHandledChangeEventRef.current = ev;
      handledChangeRef.current.memo_max_length = true;
      commitMemoMaxLength(maxLenEl.value);
    };

    startEl?.addEventListener('change', onStartChange);
    endEl?.addEventListener('change', onEndChange);
    maxLenEl?.addEventListener('change', onMaxLenChange);
    return () => {
      startEl?.removeEventListener('change', onStartChange);
      endEl?.removeEventListener('change', onEndChange);
      maxLenEl?.removeEventListener('change', onMaxLenChange);
    };
  }, [commitViewHour, commitMemoMaxLength]);

  const handleRemindDefaultChange = (nextVal: number) => {
    void (async () => {
      try {
        await setSetting('remind_minutes_before_default', String(nextVal));
        settings.batchSet({ remind_minutes_before_default: nextVal });
      } catch (err) {
        showToast({
          title: MESSAGES.errors.remindDefaultSaveFailed,
          body: errMessage(err),
          kind: 'error',
        });
      }
    })();
  };

  const handleRegisterStella = () => {
    setIntegrationBusy(true);
    void (async () => {
      try {
        await registerToStellarecord();
        const info = await getStartupInfo();
        stellaConnected.set(info.stella_connected);
        showToast({
          title: 'StellaRecord へ登録しました',
          body: info.stella_connected
            ? undefined
            : '履歴の読み込みを反映するには Mira を再起動してください。',
          kind: 'success',
        });
      } catch (err) {
        showToast({
          title: '連携に失敗しました',
          body: errMessage(err),
          kind: 'error',
        });
      } finally {
        setIntegrationBusy(false);
      }
    })();
  };

  const handleUnregisterStella = () => {
    void (async () => {
      const ok = await confirmDialog(MESSAGES.ui.integrationConfirmUnregister);
      if (!ok) return;
      setIntegrationBusy(true);
      try {
        await unregisterFromStellarecord();
        stellaConnected.set(false);
      } catch (err) {
        showToast({
          title: MESSAGES.errors.integrationUnregisterFailed,
          body: errMessage(err),
          kind: 'error',
        });
      } finally {
        setIntegrationBusy(false);
      }
    })();
  };

  return (
    <div id="page-settings" className="settings-page" role="tabpanel">
      <div className="page-head">
        <h1>Settings</h1>
        <span className="sub">Mira の設定</span>
      </div>

      <div className="setting-section">
        <h2>メモ書体</h2>
        <div className="setting-row">
          <span className="label">書体</span>
          <select
            id="font-select"
            value={s.font_family}
            onChange={(e) => handleFontChange(e.target.value)}
          >
            {FONT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          <span className="label">書体適用範囲</span>
          <div className="toggle-row" data-toggle-group="font_scope">
            {FONT_SCOPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={opt.value === currentFontScope ? 'toggle-btn on' : 'toggle-btn'}
                data-value={opt.value}
                onClick={() => handleStringToggle('font_scope', opt.value, currentFontScope)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="setting-section">
        <h2>表示</h2>
        <div className="setting-row">
          <span className="label">ページ遷移アニメーション</span>
          <div className="toggle-row" data-bool-toggle="transition_enabled">
            <button
              type="button"
              className={currentTransitionEnabled ? 'toggle-btn on' : 'toggle-btn'}
              data-value="1"
              onClick={() =>
                handleBoolToggle('transition_enabled', true, currentTransitionEnabled)
              }
            >
              ON
            </button>
            <button
              type="button"
              className={!currentTransitionEnabled ? 'toggle-btn on' : 'toggle-btn'}
              data-value="0"
              onClick={() =>
                handleBoolToggle('transition_enabled', false, currentTransitionEnabled)
              }
            >
              OFF
            </button>
          </div>
        </div>
        <div className="setting-row">
          <span className="label">タイムライン開始時 (0-29)</span>
          <input
            ref={viewHourStartInputRef}
            type="number"
            id="view-hour-start"
            min={0}
            max={29}
            data-num-key="view_hour_start"
            value={viewHourStartDraft}
            onChange={(e) => {
              if (e.nativeEvent === lastHandledChangeEventRef.current) return;
              handledChangeRef.current.view_hour_start = false;
              setViewHourStartDraft(e.target.value);
            }}
            onBlur={(e) => {
              if (handledChangeRef.current.view_hour_start) {
                handledChangeRef.current.view_hour_start = false;
                return;
              }
              commitViewHour('view_hour_start', e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </div>
        <div className="setting-row">
          <span className="label">タイムライン終了時 (1-30)</span>
          <input
            ref={viewHourEndInputRef}
            type="number"
            id="view-hour-end"
            min={1}
            max={30}
            data-num-key="view_hour_end"
            value={viewHourEndDraft}
            onChange={(e) => {
              if (e.nativeEvent === lastHandledChangeEventRef.current) return;
              handledChangeRef.current.view_hour_end = false;
              setViewHourEndDraft(e.target.value);
            }}
            onBlur={(e) => {
              if (handledChangeRef.current.view_hour_end) {
                handledChangeRef.current.view_hour_end = false;
                return;
              }
              commitViewHour('view_hour_end', e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </div>
      </div>

      <div className="setting-section">
        <h2>メモ</h2>
        <div className="setting-row">
          <span className="label">メモ最大文字数</span>
          <input
            ref={memoMaxLenInputRef}
            type="number"
            id="memo-max-length"
            min={1}
            max={100_000}
            data-num-key="memo_max_length"
            value={memoMaxLenDraft}
            onChange={(e) => {
              if (e.nativeEvent === lastHandledChangeEventRef.current) return;
              handledChangeRef.current.memo_max_length = false;
              setMemoMaxLenDraft(e.target.value);
            }}
            onBlur={(e) => {
              if (handledChangeRef.current.memo_max_length) {
                handledChangeRef.current.memo_max_length = false;
                return;
              }
              commitMemoMaxLength(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </div>
      </div>

      <div className="setting-section">
        <h2>レビュー</h2>
        <div className="setting-row">
          <span className="label">スナップショット表示</span>
          <div className="toggle-row" data-bool-toggle="snapshot_enabled">
            <button
              type="button"
              className={currentSnapshotEnabled ? 'toggle-btn on' : 'toggle-btn'}
              data-value="1"
              onClick={() => handleBoolToggle('snapshot_enabled', true, currentSnapshotEnabled)}
            >
              ON
            </button>
            <button
              type="button"
              className={!currentSnapshotEnabled ? 'toggle-btn on' : 'toggle-btn'}
              data-value="0"
              onClick={() => handleBoolToggle('snapshot_enabled', false, currentSnapshotEnabled)}
            >
              OFF
            </button>
          </div>
        </div>
      </div>

      <div className="setting-section">
        <h2>リマインダー</h2>
        <div className="setting-row">
          <span className="label">通知音</span>
          <div className="toggle-row" data-bool-toggle="reminder_sound_enabled">
            <button
              type="button"
              className={currentSoundEnabled ? 'toggle-btn on' : 'toggle-btn'}
              data-value="1"
              onClick={() => handleBoolToggle('reminder_sound_enabled', true, currentSoundEnabled)}
            >
              ON
            </button>
            <button
              type="button"
              className={!currentSoundEnabled ? 'toggle-btn on' : 'toggle-btn'}
              data-value="0"
              onClick={() => handleBoolToggle('reminder_sound_enabled', false, currentSoundEnabled)}
            >
              OFF
            </button>
          </div>
        </div>
        <div className="setting-row">
          <span className="label">予定追加時のデフォルト通知</span>
          <select
            id="remind-default-select"
            value={s.remind_minutes_before_default}
            onChange={(e) => handleRemindDefaultChange(Number(e.target.value))}
          >
            {REMIND_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {m === 60 ? '1時間前' : `${m}分前`}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="setting-section">
        <h2>StellaRecord 連携</h2>
        <div className="setting-row">
          <span className="label">連携状態</span>
          <div className="integration-wrap">
            <span className="integration-status">
              {connected ? MESSAGES.ui.integrationConnected : MESSAGES.ui.integrationDisconnected}
            </span>
            <button
              type="button"
              className="toggle-btn"
              disabled={connected || integrationBusy}
              onClick={handleRegisterStella}
            >
              連携する
            </button>
            <button
              type="button"
              className="toggle-btn"
              disabled={!connected || integrationBusy}
              onClick={handleUnregisterStella}
            >
              {MESSAGES.ui.integrationUnregister}
            </button>
          </div>
        </div>
      </div>

      <div className="setting-section">
        <h2>制作者</h2>
        <div className="creator-profile">
          <div className="creator-top">
            <img
              className="creator-avatar"
              src={avatarImg}
              alt="作成者 ぷらねっと のプロフィール画像"
            />
            <div className="creator-name">ぷらねっと</div>
          </div>
          <div className="creator-links">
            <div className="creator-link-row">
              <span className="link-label">lit.link</span>
              <span className="link-url">- https://lit.link/planet_vrc</span>
            </div>
            <div className="creator-link-row">
              <span className="link-label">Twitter</span>
              <span className="link-url">- https://x.com/planet_vrc</span>
            </div>
            <div className="creator-link-row">
              <span className="link-label">お問い合わせ</span>
              <span className="link-url">- https://cosmo-arts-store.booth.pm/</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

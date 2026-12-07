import { useState } from 'react';
import { playSnapshot } from '@/features/debug/utils/snapshotAnimation';
import { playSummaryAnimation } from '@/features/debug/utils/summaryAnimation';
import './debug.css';
import './summary.css';
import {
  getDayFocusData,
  getMonthData,
  getSettings,
  getStartupInfo,
  getWeekLaneData,
} from '@/lib/commands';
import {
  activeTab,
  currentMonth,
  currentWeekStart,
  focusedDate,
  settings,
  stellaConnected,
} from '@/stores/store';
import { useStore } from '@/stores/useStore';
import { errMessage } from '@/utils/error';

const SEASONS: { label: string; season: 'spring' | 'summer' | 'autumn' | 'winter' }[] = [
  { label: '春 Q1', season: 'spring' },
  { label: '夏 Q2', season: 'summer' },
  { label: '秋 Q3', season: 'autumn' },
  { label: '冬 Q4', season: 'winter' },
];

// 開発専用ページ。Navbar から DEV ビルド時のみ到達可能。
export function DebugPage() {
  const tab = useStore(activeTab);
  const connected = useStore(stellaConnected);
  const weekStart = useStore(currentWeekStart);
  const focused = useStore(focusedDate);
  const month = useStore(currentMonth);
  const userSettings = useStore(settings);

  const [apiOutput, setApiOutput] = useState('コマンドを実行してください');

  const runCommand = (fn: () => Promise<unknown>) => {
    void (async () => {
      try {
        const result = await fn();
        setApiOutput(JSON.stringify(result, null, 2));
      } catch (e) {
        setApiOutput(`Error: ${errMessage(e)}`);
      }
    })();
  };

  const stateJson = JSON.stringify(
    {
      activeTab: tab,
      stellaConnected: connected,
      currentWeekStart: weekStart,
      focusedDate: focused,
      currentMonth: month,
      settings: userSettings,
    },
    null,
    2,
  );

  const envJson = JSON.stringify(
    {
      mode: import.meta.env.MODE,
      dev: import.meta.env.DEV,
      prod: import.meta.env.PROD,
      userAgent: navigator.userAgent,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      devicePixelRatio: window.devicePixelRatio,
    },
    null,
    2,
  );

  return (
    <div id="page-debug" className="debug-page" role="tabpanel">
      <div className="page-head">
        <h1>Debug</h1>
        <span className="sub">開発用パネル</span>
      </div>

      <div className="debug-section">
        <h2>Store State</h2>
        <pre className="debug-output">{stateJson}</pre>
      </div>

      <div className="debug-section">
        <h2>API Commands</h2>
        <div className="debug-btn-row">
          <button type="button" className="debug-btn" onClick={() => runCommand(getStartupInfo)}>
            getStartupInfo
          </button>
          <button type="button" className="debug-btn" onClick={() => runCommand(getSettings)}>
            getSettings
          </button>
          <button
            type="button"
            className="debug-btn"
            onClick={() => runCommand(() => getWeekLaneData(currentWeekStart.get()))}
          >
            getWeekLaneData
          </button>
          <button
            type="button"
            className="debug-btn"
            onClick={() => {
              const { year, month: m } = currentMonth.get();
              runCommand(() => getMonthData(year, m));
            }}
          >
            getMonthData
          </button>
          <button
            type="button"
            className="debug-btn"
            onClick={() => {
              const today = new Date();
              const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
              runCommand(() => getDayFocusData(d));
            }}
          >
            getDayFocusData (today)
          </button>
        </div>
        <pre className="debug-output">{apiOutput}</pre>
      </div>

      <div className="debug-section">
        <h2>Actions</h2>
        <div className="debug-btn-row">
          <button
            type="button"
            className="debug-btn"
            onClick={() => stellaConnected.set(true)}
          >
            stellaConnected = true
          </button>
          <button
            type="button"
            className="debug-btn"
            onClick={() => stellaConnected.set(false)}
          >
            stellaConnected = false
          </button>
          <button
            type="button"
            className="debug-btn"
            onClick={() => focusedDate.set(null)}
          >
            Clear focusedDate
          </button>
        </div>
      </div>

      <div className="debug-section">
        <h2>Animations</h2>
        <div className="debug-btn-row">
          <button type="button" className="debug-btn" onClick={() => playSummaryAnimation()}>
            Summary (今月)
          </button>
          <button type="button" className="debug-btn" onClick={() => playSummaryAnimation(4)}>
            春 (4月)
          </button>
          <button type="button" className="debug-btn" onClick={() => playSummaryAnimation(7)}>
            夏 (7月)
          </button>
          <button type="button" className="debug-btn" onClick={() => playSummaryAnimation(11)}>
            秋 (11月)
          </button>
          <button type="button" className="debug-btn" onClick={() => playSummaryAnimation(12)}>
            冬 (12月)
          </button>
        </div>
      </div>

      <div className="debug-section">
        <h2>振り返り演出</h2>
        <div className="debug-btn-row">
          {SEASONS.map(({ label, season }) => (
            <button
              key={season}
              type="button"
              className="debug-btn"
              onClick={() =>
                playSnapshot({
                  season,
                  greeting: `テスト — ${label}の四半期サマリー`,
                  stats: [
                    { label: 'Total Time', value: '142h' },
                    { label: 'Active Days', value: '68', unit: '日' },
                    { label: 'People Met', value: '87', unit: '人' },
                    { label: 'Photos', value: '284', unit: '枚' },
                  ],
                })
              }
            >
              {label}
            </button>
          ))}
          <button type="button" className="debug-btn" onClick={() => playSummaryAnimation()}>
            花びら
          </button>
        </div>
      </div>

      <div className="debug-section">
        <h2>Environment</h2>
        <pre className="debug-output">{envJson}</pre>
      </div>
    </div>
  );
}

export default DebugPage;

// React アプリケーションを DOM へマウントし、StrictMode で起動する。

import React from 'react';
import ReactDOM from 'react-dom/client';
import '@/styles/global.css';
import App from '@/app/App';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { initializeDeviceSettingsRestore } from '@/lib/tauri';
import { errorMessage } from '@/utils/error';

// Reactのマウント先とrootを起動時に一度だけ作成する。
const rootElement = document.getElementById('root') as HTMLElement;
const root = ReactDOM.createRoot(rootElement);

// 途中終了した復元の設定を判定するまで、テーマや最終イベントを読み出さない。
void initializeDeviceSettingsRestore().then(() => {
  root.render(<React.StrictMode><App /></React.StrictMode>);
}).catch((error: unknown) => {
  root.render(<ErrorBoundary initialError={errorMessage(error)} />);
});

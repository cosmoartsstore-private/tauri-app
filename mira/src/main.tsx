import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import '@/styles/tokens.css';
import '@/styles/global.css';
import '@/styles/layout.css';
import '@/features/home/components/home.css';
import '@/features/home/components/lane.css';
import '@/features/home/components/memo.css';
import '@/features/home/components/photos.css';
import '@/features/home/components/memokitto.css';
import '@/app/components/reminder.css';
import '@/features/calendar/components/calendar.css';
import '@/styles/animations.css';
import '@/app/components/snapshot.css';

const rootEl = document.getElementById('app');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

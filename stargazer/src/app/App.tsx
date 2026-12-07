// アプリケーション全体へ共有状態を提供し、主画面コンテナを構成する。

import { AppContainer } from '@/app/components/AppContainer';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AppProvider } from '@/stores/AppContext';

function App() {
  return (
    <ErrorBoundary>
      <AppProvider><AppContainer /></AppProvider>
    </ErrorBoundary>
  );
}

export default App;

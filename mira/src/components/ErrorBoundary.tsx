import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

// 未捕捉の描画エラーを捕捉し、利用者向けの案内へ切り替える。
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] uncaught render error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="empty-state startup-loading" role="alert">
          <div className="empty-state-icon">✦</div>
          <p className="empty-state-message">画面の表示中に問題が発生しました。</p>
          <p className="empty-state-hint">アプリを再起動してお試しください。</p>
        </div>
      );
    }
    return this.props.children;
  }
}

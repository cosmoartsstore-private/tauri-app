// 未捕捉の描画エラーを捕捉し、利用者向けの案内へ切り替える。

import { Component, type PropsWithChildren } from 'react';
import { reportClientError } from '@/lib/error';
import { messages } from '@/messages/ja';
import styles from './ErrorBoundary.module.css';

interface ErrorBoundaryState {
  hasError: boolean;
}

type ErrorBoundaryProps = PropsWithChildren;

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    reportClientError('ErrorBoundary', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className={styles.errorPage} role="alert">
          <div className={styles.errorPanel}>
            <h1 className={styles.errorHeading}>{messages.ErrorBoundary.heading}</h1>
            <p className={styles.errorGuidance}>{messages.ErrorBoundary.guidance}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

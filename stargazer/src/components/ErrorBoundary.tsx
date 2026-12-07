// 未捕捉の描画エラーを捕捉し、利用者向け案内へ切り替える。

import React from 'react';
import { messages } from '@/messages/ja';
import styles from './ErrorBoundary.module.css';

interface ErrorBoundaryState {
  hasError: boolean;
}

type ErrorBoundaryProps = React.PropsWithChildren<{ initialError?: string }>;

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: props.initialError !== undefined };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className={styles.errorPage}>
          <div className={styles.errorPanel}>
            <h1 className={styles.errorHeading}>{messages.ErrorBoundary.heading}</h1>
            {this.props.initialError !== undefined && <p role="alert" className={styles.errorGuidance}>{this.props.initialError}</p>}
            <p className={styles.errorGuidance}>{messages.ErrorBoundary.guidance}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

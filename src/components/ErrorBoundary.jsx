import React from 'react';
import { invoke } from '@tauri-apps/api/core';
import i18n from '../i18n';
import { reportFrontendError } from '../utils/frontendErrorReporter';
import './ErrorBoundary.css';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorStack: '',
      copied: false,
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error || 'Unknown error'),
      errorStack: error instanceof Error ? String(error.stack || '') : '',
    };
  }

  componentDidCatch(error, errorInfo) {
    const componentStack = errorInfo?.componentStack || '';
    reportFrontendError('react_error_boundary', error, componentStack);
    this.setState((prev) => ({
      errorStack: [prev.errorStack, componentStack].filter(Boolean).join('\n').trim(),
    }));
  }

  handleReload = () => {
    window.location.reload();
  };

  handleCopyDetails = async () => {
    const { errorMessage, errorStack } = this.state;
    const text = [
      'Qollect Frontend Error Report',
      `Message: ${errorMessage}`,
      errorStack ? `Stack:\n${errorStack}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      await invoke('copy_plain_text', { text });
      this.setState({ copied: true });
    } catch {
      try {
        await navigator.clipboard?.writeText(text);
        this.setState({ copied: true });
      } catch {
        // Ignore clipboard copy errors inside fallback screen
      }
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const t = (key, fallback) => i18n.t(key, { defaultValue: fallback });

    return (
      <div className="error-boundary-screen" role="alert">
        <div className="error-boundary-card">
          <h2 className="error-boundary-title">
            {t('errorBoundary.title', 'Interface encountered an unexpected error')}
          </h2>
          <p className="error-boundary-desc">
            {t(
              'errorBoundary.description',
              'Your clipboard history is safe in the local database, and this error has been written to crash.log.',
            )}
          </p>

          <details className="error-boundary-details">
            <summary>{t('errorBoundary.detailsLabel', 'Error Details')}</summary>
            <pre className="error-boundary-pre">
              {[this.state.errorMessage, this.state.errorStack].filter(Boolean).join('\n\n')}
            </pre>
          </details>

          <div className="error-boundary-actions">
            <button
              type="button"
              className="error-boundary-btn primary"
              onClick={this.handleReload}
            >
              {t('errorBoundary.reload', 'Reload Window')}
            </button>
            <button
              type="button"
              className="error-boundary-btn secondary"
              onClick={this.handleCopyDetails}
            >
              {this.state.copied
                ? t('errorBoundary.copied', 'Copied')
                : t('errorBoundary.copyDetails', 'Copy Error Details')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;

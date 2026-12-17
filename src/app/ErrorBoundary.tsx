import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Last line of defence: if rendering throws, show the error instead of a blank
 * page rather than leaving a blank page.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('FLOW crashed while rendering', error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash" role="alert" data-testid="crash">
        <h1>FLOW hit an unexpected error</h1>
        <pre>{error.message}</pre>
        <p>Your saved projects in this browser are not affected.</p>
        <button type="button" onClick={() => this.setState({ error: null })}>
          Try to continue
        </button>{' '}
        <button type="button" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

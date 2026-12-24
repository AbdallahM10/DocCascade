import { Component, type ReactNode } from 'react';
import { ErrorMessage } from './ui';

/**
 * Shows a message if something inside fails while rendering, so the rest of the page stays.
 * For example, the viewer's code cannot load after an update until the page is refreshed.
 * React supports this only in class components.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <ErrorMessage error={new Error('This part could not be shown. Refresh the page.')} />;
  }
}

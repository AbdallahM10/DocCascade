import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';

afterEach(cleanup);

it('replaces only the failed part of the page', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const Broken = () => {
    throw new Error('Failed to fetch dynamically imported module');
  };
  render(
    <>
      <p>Rest of the page</p>
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    </>,
  );
  log.mockRestore();
  expect(screen.getByText('Rest of the page')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Refresh the page');
});

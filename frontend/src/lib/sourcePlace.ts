import type { Source } from './api';

/** "page 14" for a PDF, the section title for a Word file. */
export function sourcePlace({ page, heading }: Pick<Source, 'page' | 'heading'>): string | null {
  return page === null ? heading : `page ${page}`;
}

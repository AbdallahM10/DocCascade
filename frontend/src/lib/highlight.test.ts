import { describe, expect, it } from 'vitest';
import { findHighlights } from './highlight';

const marked = (pieces: string[], snippet: string) =>
  [...findHighlights(pieces, snippet)].map(([i, { start, end }]) => pieces[i]?.slice(start, end));

describe('findHighlights', () => {
  it('marks a sentence spread over several pieces, and nothing else', () => {
    const pieces = ['Intro. Stop the', '', 'penicillin now. Then rest.'];
    expect(marked(pieces, 'Stop the\npenicillin now.')).toEqual(['Stop the', 'penicillin now']);
  });

  it('ignores hyphens at line ends, joined letters, case and spaces', () => {
    expect(marked(['Noti', 'fy the of-', 'ﬁce  today'], 'notify the office today')).toEqual([
      'Noti',
      'fy the of',
      'ﬁce  today',
    ]);
  });

  it('matches line by line when the reading order differs', () => {
    const pieces = ['Second line here', 'Page header', 'First line here'];
    expect(marked(pieces, 'First line here\nSecond line here')).toEqual([
      'First line here',
      'Second line here',
    ]);
  });

  it('works with Arabic and marks nothing when the text is absent', () => {
    expect(marked(['أوقف الدواء فورا', 'ثم'], 'الدواء فورا')).toEqual(['الدواء فورا']);
    expect(marked(['Something else'], 'Not on this page at all')).toEqual([]);
    expect(marked(['Something'], '...')).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { findSnippet, finishAnswer } from '../src/services/citations.js';
import { NOT_FOUND_ANSWER } from '../src/services/prompt.js';
import type { Passage } from '../src/services/search.js';

const passage = (text: string, n: number): Passage => ({
  chunkId: `d_${n}`,
  documentId: 'd',
  fileName: 'guide.pdf',
  page: n,
  heading: null,
  text,
});
const passages = ['Stop the drug. Eat well.', 'Call the physician.', 'Rest.'].map(passage);

describe('finishAnswer', () => {
  it('keeps only cited passages, whatever the bracket style', () => {
    const { content, citations } = finishAnswer(
      'Stop the drug【1】. Call the physician [2, 3]. Rest【3†L1-L2】.',
      passages,
    );
    expect(content).toBe('Stop the drug[1]. Call the physician [2][3]. Rest[3].');
    expect(citations.map((c) => c.number)).toEqual([1, 2, 3]);
  });

  it('removes citations of passages that do not exist', () => {
    const { content, citations } = finishAnswer('Rest [3][9]. Sleep [0, 7].', passages);
    expect(content).toBe('Rest [3]. Sleep .');
    expect(citations.map((c) => c.number)).toEqual([3]);
  });

  it('turns every form of "not found" into the exact sentence without sources', () => {
    for (const raw of [
      NOT_FOUND_ANSWER,
      'I couldn’t find this in your documents. [1]',
      "I couldn't find this in your documents",
    ]) {
      expect(finishAnswer(raw, passages)).toEqual({ content: NOT_FOUND_ANSWER, citations: [] });
    }
  });

  it('matches each citation with its own sentence of the answer', () => {
    const text = 'Visits end at 8 pm. Needles go in the yellow container.';
    const two = [passage(text, 1), passage(text, 2)];
    const { citations } = finishAnswer(
      'Visits end at 8 pm. [1] Use the yellow container. [2]',
      two,
    );
    expect(citations.map((c) => c.snippet)).toEqual([
      'Visits end at 8 pm.',
      'Needles go in the yellow container.',
    ]);
  });

  it('adds a forgotten citation only when a passage clearly contains the answer', () => {
    const forgotten = finishAnswer('Call the physician.', passages);
    expect(forgotten.content).toBe('Call the physician. [2]');
    expect(forgotten.citations.map((c) => c.chunkId)).toEqual([passages[1]?.chunkId]);

    const unsupported = finishAnswer('Give 500 mg of paracetamol to the child.', passages);
    expect(unsupported.citations).toEqual([]);
  });

  it('covers all the sentences before a single citation at the end', () => {
    const text = 'Request leave two weeks in advance. Managers reply within three days. Bye.';
    const answer = 'Request leave two weeks in advance. Managers reply within three days. [1]';
    const { citations } = finishAnswer(answer, [passage(text, 1)]);
    expect(citations[0]?.snippet).toBe(
      'Request leave two weeks in advance. Managers reply within three days.',
    );
  });
});

describe('findSnippet', () => {
  it('returns text exactly as it is in the document, with its line breaks', () => {
    const text = 'Intro here. Stop the\npenicillin and call\nthe physician. The end.';
    expect(findSnippet(text, 'Stop penicillin, call the physician')).toBe(
      'Stop the\npenicillin and call\nthe physician.',
    );
  });

  it('includes the next sentence when it supports the claim too', () => {
    const text = 'Nothing. Stop the penicillin. Record the reaction in the chart. Nothing.';
    expect(findSnippet(text, 'Stop penicillin and record the reaction in the chart')).toBe(
      'Stop the penicillin. Record the reaction in the chart.',
    );
  });

  it('returns the whole passage when no word matches', () => {
    expect(findSnippet('Stop the drug. Rest.', 'توقف عن الدواء')).toBe('Stop the drug. Rest.');
  });
});

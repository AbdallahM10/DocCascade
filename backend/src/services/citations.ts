import type { Citation } from '../models/message.js';
import { NOT_FOUND_ANSWER } from './prompt.js';
import type { Passage } from './search.js';

const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
const MAX_SNIPPET_SENTENCES = 3;
/** Share of the answer's words a passage must contain to be used when the model cites nothing. */
const MIN_SUPPORT = 0.6;

export interface FinishedAnswer {
  content: string;
  citations: Citation[];
}

/** Some models write 【1】 instead of [1]. */
export function normalizeBrackets(text: string): string {
  return text.replaceAll('【', '[').replaceAll('】', ']');
}

/** Cleans the model's text and finds the exact part of each passage that supports it. */
export function finishAnswer(raw: string, passages: Passage[]): FinishedAnswer {
  const text = normalizeBrackets(raw)
    .replace(/\[(\d+)†[^\]]*\]/g, '[$1]')
    .trim();
  if (text.replaceAll('’', "'").startsWith(NOT_FOUND_ANSWER.slice(0, -1))) {
    return { content: NOT_FOUND_ANSWER, citations: [] };
  }

  const cited = new Set<number>();
  // "[1, 9]" becomes "[1]" when there is no passage 9: a citation must always lead somewhere.
  let content = text
    .replace(CITATION, (_match, list: string) => {
      const valid = list
        .split(',')
        .map(Number)
        .filter((n) => n >= 1 && n <= passages.length);
      valid.forEach((n) => cited.add(n));
      return valid.map((n) => `[${n}]`).join('');
    })
    .trim();

  if (cited.size === 0) {
    const number = findSupport(content, passages);
    if (number !== null) {
      content += ` [${number}]`;
      cited.add(number);
    }
  }

  const citations = [...cited]
    .sort((a, b) => a - b)
    .flatMap((number) => {
      const passage = passages[number - 1];
      if (!passage) return [];
      const { chunkId, documentId, fileName, page, heading } = passage;
      const snippet = findSnippet(passage.text, claimsFor(content, number));
      return [{ number, chunkId, documentId, fileName, page, heading, snippet }];
    });
  return { content, citations };
}

/** The passage that clearly contains the answer, for when the model forgot to cite it. */
function findSupport(answer: string, passages: Passage[]): number | null {
  const wanted = [...words(answer)];
  let best = { number: 0, share: 0 };
  passages.forEach((passage, i) => {
    const found = words(passage.text);
    const share = wanted.filter((word) => found.has(word)).length / Math.max(1, wanted.length);
    if (share > best.share) best = { number: i + 1, share };
  });
  return best.share >= MIN_SUPPORT ? best.number : null;
}

/**
 * The sentences of the answer that this passage supports. Models often write several sentences
 * and cite once at the end, so sentences without a citation belong to the next one.
 */
function claimsFor(content: string, number: number): string {
  const claims: string[] = [];
  let uncited: string[] = [];
  for (const sentence of content.split(/(?<=[.!?؟。]\s*(?:\[\d+\]\s*)*)(?=\s+[^\s[])|\n+/)) {
    uncited.push(sentence);
    if (!/\[\d+\]/.test(sentence)) continue;
    if (sentence.includes(`[${number}]`)) claims.push(...uncited);
    uncited = [];
  }
  return claims.join(' ');
}

/**
 * The one to three sentences of the passage that share the most words with the claim.
 * Returns the whole passage if no word matches, for example when the answer is in another
 * language than the document.
 */
export function findSnippet(passage: string, claim: string): string {
  const wanted = words(claim);
  const sentences = passage.split(/(?<=[.!?؟。])\s+|\n\s*\n|\n(?=\s*[•▪‣*-]\s)/);
  const matches = sentences.map((s) => new Set([...words(s)].filter((w) => wanted.has(w))));

  let start = 0;
  matches.forEach((found, i) => {
    if (found.size > (matches[start]?.size ?? 0)) start = i;
  });
  const covered = new Set(matches[start]);
  if (covered.size === 0) return passage;

  // Add a neighbour while it supports at least two more words of the claim.
  let end = start;
  const gain = (i: number) => [...(matches[i] ?? [])].filter((w) => !covered.has(w)).length;
  while (end - start + 1 < MAX_SNIPPET_SENTENCES) {
    const [before, after] = [gain(start - 1), gain(end + 1)];
    if (Math.max(before, after) < 2) break;
    const added = after >= before ? ++end : --start;
    matches[added]?.forEach((w) => covered.add(w));
  }

  // Cut from the original text, so the snippet matches the document exactly.
  const from = positionOf(passage, sentences, start);
  const last = sentences[end] ?? '';
  return passage.slice(from, positionOf(passage, sentences, end) + last.length).trim();
}

function positionOf(passage: string, sentences: string[], index: number): number {
  let position = 0;
  for (let i = 0; i <= index; i++) {
    position = passage.indexOf(sentences[i] ?? '', position);
    if (i < index) position += (sentences[i] ?? '').length;
  }
  return position;
}

/** Words of three letters or more, and all numbers: "5 mg" matters. */
function words(text: string): Set<string> {
  const withoutCitations = text.replace(CITATION, ' ').toLowerCase();
  return new Set(withoutCitations.match(/\p{L}{3,}|\p{N}+/gu) ?? []);
}

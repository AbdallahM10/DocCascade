/** The part of one text piece to highlight: from `start` up to, not including, `end`. */
export interface Range {
  start: number;
  end: number;
}

const MIN_LINE_LETTERS = 8;

/**
 * Finds a snippet in the text pieces of a PDF page and returns what to highlight in each piece.
 *
 * The snippet was extracted by another program (PyMuPDF), so spaces, hyphens at line ends and
 * joined letters such as "ﬁ" can differ. Only letters and digits are compared.
 */
export function findHighlights(pieces: string[], snippet: string): Map<number, Range> {
  let letters = '';
  const origins: { piece: number; index: number; length: number }[] = [];
  pieces.forEach((text, piece) => {
    let index = 0;
    for (const char of text) {
      const plain = simplify(char);
      letters += plain;
      for (let i = 0; i < plain.length; i++) origins.push({ piece, index, length: char.length });
      index += char.length;
    }
  });

  const ranges = new Map<number, Range>();
  const mark = (target: string): boolean => {
    const from = target ? letters.indexOf(target) : -1;
    if (from === -1) return false;
    for (const { piece, index, length } of origins.slice(from, from + target.length)) {
      const range = ranges.get(piece);
      ranges.set(piece, {
        start: Math.min(range?.start ?? index, index),
        end: Math.max(range?.end ?? 0, index + length),
      });
    }
    return true;
  };

  if (!mark(simplify(snippet))) {
    // The two programs read the page in a different order: match line by line instead.
    for (const line of snippet.split('\n').map(simplify)) {
      if (line.length >= MIN_LINE_LETTERS) mark(line);
    }
  }
  return ranges;
}

/** Lower-case letters and digits only. NFKC turns "ﬁ" into "fi". */
function simplify(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

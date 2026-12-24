import { useCallback, useMemo, useState } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import { escapeHtml, findHighlights } from '../lib/highlight';
import { ErrorMessage, Loading } from './ui';

// PDFs are read in a separate thread, so the page never freezes.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const MAX_WIDTH = 900;
const loadError = (
  <ErrorMessage error={new Error('Could not open the file. It may have been deleted.')} />
);

const logError = (error: Error) => console.error('PDF viewer:', error);

interface PdfPageProps {
  url: string;
  page: number;
  snippet: string;
}

/** One page of a PDF with a passage highlighted. Loaded only when needed: pdf.js is large. */
export default function PdfPage({ url, page, snippet }: PdfPageProps) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [pieces, setPieces] = useState<string[]>([]);
  const highlights = useMemo(() => findHighlights(pieces, snippet), [pieces, snippet]);

  // pdf.js draws the page as a picture, with invisible text on top. The highlight goes there.
  const renderText = useCallback(
    ({ str, itemIndex }: { str: string; itemIndex: number }) => {
      const range = highlights.get(itemIndex);
      if (!range) return escapeHtml(str);
      const [before, marked, after] = [
        str.slice(0, range.start),
        str.slice(range.start, range.end),
        str.slice(range.end),
      ].map(escapeHtml);
      return `${before}<mark class="bg-yellow-300/50 text-transparent">${marked}</mark>${after}`;
    },
    [highlights],
  );

  return (
    <div ref={setBox}>
      {box && (
        // With `suspense`, loading would hide this component, reset `box`, and start again forever.
        <Document
          file={url}
          suspense={false}
          loading={<Loading />}
          error={loadError}
          onSourceError={logError}
          onLoadError={logError}
        >
          <Page
            pageNumber={page}
            width={Math.min(box.clientWidth, MAX_WIDTH)}
            className="mx-auto w-fit shadow"
            loading={<Loading />}
            error={loadError}
            renderAnnotationLayer={false}
            customTextRenderer={renderText}
            onGetTextSuccess={({ items }) =>
              setPieces(items.map((item) => ('str' in item ? item.str : '')))
            }
            onRenderTextLayerSuccess={() =>
              box.querySelector('mark')?.scrollIntoView({ block: 'center' })
            }
          />
        </Document>
      )}
    </div>
  );
}

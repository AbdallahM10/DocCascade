import path from 'node:path';

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Finds the file type from its extension and its first bytes. The type the browser
 * sends is ignored because the client can set it to anything. Null means not accepted.
 */
export function detectMimeType(fileName: string, data: Buffer): string | null {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === '.pdf' && data.subarray(0, 1024).includes('%PDF-')) return PDF_MIME;
  if (extension === '.docx' && data.subarray(0, 2).equals(Buffer.from('PK'))) return DOCX_MIME;
  return null;
}

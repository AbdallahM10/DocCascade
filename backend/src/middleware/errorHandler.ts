import type { ErrorRequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { HttpError } from '../lib/errors.js';

/** Turns every error into `{ error, fields? }`. Unknown errors are logged, never shown. */
export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) fields[issue.path.join('.')] ??= issue.message;
    res.status(400).json({ error: 'Please check the form', fields });
    return;
  }
  if (err instanceof multer.MulterError) {
    const tooLarge = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? 'The file is larger than 20 MB' : 'Send one file in the "file" field',
    });
    return;
  }
  // express.json() errors: malformed JSON (400) or a body that is too large (413).
  if (err instanceof Error && 'type' in err && 'status' in err && typeof err.status === 'number') {
    if (err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ error: 'Invalid request body' });
      return;
    }
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
};

import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { idParams, uuid } from './primitives.js';

/** What people may add. The server looks at the content, not at the name or the header. */
export const UPLOAD_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/csv',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export const storedFile = z.object({
  id: uuid,
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.int(),
});

/**
 * Answer of an endpoint with `download: true`. The bytes travel as they are, and the name and
 * type in headers. To open a file in a tab, link to its address instead of calling it.
 */
export interface FileAnswer {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}
export const fileAnswer = z.custom<FileAnswer>(
  (v) => typeof v === 'object' && v !== null && 'bytes' in v && v.bytes instanceof Uint8Array,
);
/** Body of an endpoint with `upload: true`. */
export const fileBytes = z.instanceof(Uint8Array);

export const files = {
  /** Then put the id in the form that needs it, for example a check scan. */
  upload: endpoint({
    id: 'files.upload',
    method: 'POST',
    path: '/api/v1/files',
    access: { audience: 'tenant' },
    upload: UPLOAD_MAX_BYTES,
    query: z.object({ name: z.string().trim().min(1).max(255) }),
    body: fileBytes,
    response: storedFile,
    status: 201,
  }),
  /**
   * Only for the person who added it, to look at it again before saving a form. A saved record
   * serves its own files, under its own permission.
   */
  read: endpoint({
    id: 'files.read',
    method: 'GET',
    path: '/api/v1/files/:id',
    access: { audience: 'tenant' },
    params: idParams,
    response: fileAnswer,
    download: true,
  }),
};

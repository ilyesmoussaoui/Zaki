import type { FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import { AppError } from '../kernel/index.js';

const LIMIT_BYTES = 2 * 1024 * 1024;
const invalid = (code: string) => new AppError('request.invalid', { fields: [{ path: '', code }] });

/**
 * Reads the JSON body. The kernel calls this after the entitlement check, not Fastify
 * before it: a malformed body sent to a closed feature must also get the plain 404.
 */
export async function readBody(req: FastifyRequest): Promise<unknown> {
  const stream = req.body as Readable | null | undefined;
  if (!stream) return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > LIMIT_BYTES) throw invalid('too_large');
    chunks.push(chunk);
  }
  if (size === 0) return undefined;
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw invalid('content_type');
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'), (key, value: unknown) => {
      if (key === '__proto__') throw new Error('Forbidden key');
      return value;
    });
  } catch {
    throw invalid('malformed_json');
  }
}

import type { FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import { AppError } from '../kernel/index.js';

export const DEFAULT_BODY_BYTES = 2 * 1024 * 1024;
const invalid = (code: string) => new AppError('request.invalid', { fields: [{ path: '', code }] });

export async function readBytes(req: FastifyRequest, limit: number): Promise<Buffer> {
  const stream = req.body as Readable | null | undefined;
  if (!stream) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw invalid('too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The body as text. A device signs this text, so it is checked before it is parsed. */
export const readText = async (req: FastifyRequest, limit = DEFAULT_BODY_BYTES): Promise<string> =>
  (await readBytes(req, limit)).toString('utf8');

/**
 * Reads the JSON body. The kernel calls this after the entitlement check, not Fastify
 * before it: a malformed body sent to a closed feature must also get the plain 404.
 */
export const readBody = async (req: FastifyRequest): Promise<unknown> =>
  parseBody(req, await readText(req));

export function parseBody(req: FastifyRequest, text: string): unknown {
  if (text === '') return undefined;
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw invalid('content_type');
  }
  try {
    return JSON.parse(text, (key, value: unknown) => {
      if (key === '__proto__') throw new Error('Forbidden key');
      return value;
    });
  } catch {
    throw invalid('malformed_json');
  }
}

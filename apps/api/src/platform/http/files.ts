import type { FileAnswer } from '@zaki/contracts';
import type { FastifyReply } from 'fastify';

/** Types a browser may open in a tab. Anything else is saved to disk. */
const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

export function sendFile(reply: FastifyReply, file: FileAnswer) {
  const ascii = file.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const name = encodeURIComponent(file.name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16)}`,
  );
  const how = INLINE.has(file.mimeType) ? 'inline' : 'attachment';
  return (
    reply
      .header('content-disposition', `${how}; filename="${ascii}"; filename*=UTF-8''${name}`)
      // A file is somebody else's content: it never runs as part of the application.
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .type(file.mimeType)
      .send(Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength))
  );
}

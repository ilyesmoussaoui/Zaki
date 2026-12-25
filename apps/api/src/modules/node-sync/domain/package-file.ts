import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { createGunzip, createGzip } from 'node:zlib';
import type { TrustedKeys } from '../../entitlements/index.js';
import { readBundle, readPackageEnd, type Bundle, type BundleSigner } from './bundle.js';

/**
 * A file for a USB key: gzip of text lines. First the signed bundle; then, for an activation, one
 * line per page of records; last a signed line that seals everything before it. A page is a table
 * name, a tab, and the rows as PostgreSQL wrote them.
 */
export interface Page {
  readonly table: string;
  readonly rows: string;
}
export const pageLine = (page: Page): string => `${page.table}\t${page.rows}`;
export function parsePage(line: string): Page | null {
  const at = line.indexOf('\t');
  return at > 0 ? { table: line.slice(0, at), rows: line.slice(at + 1) } : null;
}

export async function writePackage(
  signer: BundleSigner,
  bundle: string,
  pages: AsyncIterable<Page>,
): Promise<Buffer> {
  const zip = createGzip();
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    zip.on('data', (chunk: Buffer) => chunks.push(chunk));
    zip.on('end', resolve);
    zip.on('error', reject);
  });
  const sum = createHash('sha256');
  const add = async (line: string, isSummed = true) => {
    const text = `${line}\n`;
    if (isSummed) sum.update(text);
    if (!zip.write(text)) await new Promise((resolve) => zip.once('drain', resolve));
  };
  await add(bundle);
  let count = 0;
  for await (const page of pages) {
    await add(pageLine(page));
    count += 1;
  }
  await add(await signer.packageEnd({ sha256: sum.digest('hex'), pages: count }), false);
  zip.end();
  await done;
  return Buffer.concat(chunks);
}

/** Splits at \n only: rows may hold other characters that Node counts as line ends. */
async function* lines(file: Uint8Array): AsyncGenerator<string> {
  // Slices, so that the whole unzipped text is never in memory.
  const slices = function* () {
    for (let at = 0; at < file.length; at += 65_536) yield file.subarray(at, at + 65_536);
  };
  const decoder = new StringDecoder('utf8');
  let rest: string[] = [];
  const unzip = createGunzip();
  Readable.from(slices()).pipe(unzip);
  for await (const chunk of unzip as AsyncIterable<Buffer>) {
    const [head = '', ...others] = decoder.write(chunk).split('\n');
    rest.push(head);
    for (const next of others) {
      yield rest.join('');
      rest = [next];
    }
  }
  if (rest.join('') !== '') throw new Error('The last line is cut');
}

export interface PackageFile {
  readonly token: string;
  readonly bundle: Bundle;
  pages(): AsyncIterable<Page>;
}

/** Reads the file twice: the seal is checked to the end before anything is used. */
export async function openPackage(
  keys: TrustedKeys,
  file: Uint8Array,
): Promise<PackageFile | null> {
  const sum = createHash('sha256');
  let first: string | null = null;
  let previous: string | null = null;
  let count = -1;
  try {
    for await (const line of lines(file)) {
      if (previous !== null) sum.update(`${previous}\n`);
      first ??= line;
      previous = line;
      count += 1;
    }
  } catch {
    return null;
  }
  if (first === null || previous === null) return null;
  const [content, end] = [await readBundle(keys, first), await readPackageEnd(keys, previous)];
  if (!content || end?.sha256 !== sum.digest('hex') || end.pages !== count - 1) return null;
  const total = count;
  return {
    token: first,
    bundle: content,
    async *pages() {
      let at = -1;
      for await (const line of lines(file)) {
        at += 1;
        if (at === 0 || at === total) continue;
        const page = parsePage(line);
        if (page) yield page;
      }
    },
  };
}

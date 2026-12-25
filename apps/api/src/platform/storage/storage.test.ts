import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectType } from './detect.js';
import { diskStore } from './disk.js';

const text = (value: string) => new TextEncoder().encode(value);
const TENANT = '0193f000-0000-7000-8000-000000000001';
const key = (last: string) => `${TENANT}/2026-12/0193f000-0000-7000-8000-00000000000${last}`;

describe('the type of an uploaded file', () => {
  it('comes from its content, not from its name', () => {
    expect(detectType(text('%PDF-1.7 …'), 'photo.png')).toBe('application/pdf');
    expect(detectType(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0), 'scan.pdf')).toBe('image/jpeg');
    expect(detectType(text('badge;heure\n1;08:00'), 'pointage.csv')).toBe('text/csv');
  });
  it('refuses pages, drawings, programs, other archives and empty files', () => {
    for (const bad of ['<!DOCTYPE html><script>', '<svg onload="x">', '\ufeff  <html>', '']) {
      expect(detectType(text(bad), 'a.csv')).toBeNull();
    }
    expect(detectType(Uint8Array.of(0x4d, 0x5a, 0x00, 0x03), 'a.txt')).toBeNull();
    expect(detectType(Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x20), 'a.xlsx')).toBeNull();
  });
});

describe('the disk store', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'zaki-files-'));
  });
  afterAll(() => rm(root, { recursive: true }));

  it('gives back what it was given, and nothing under an unknown key', async () => {
    const store = diskStore(root);
    await store.put(key('1'), text('bonjour'));
    expect((await store.get(key('1')))?.toString()).toBe('bonjour');
    expect(await store.get(key('2'))).toBeNull();
    await store.delete(key('1'));
    expect(await store.get(key('1'))).toBeNull();
  });
  it('refuses a key that leaves its folder', async () => {
    await expect(diskStore(root).get(`${TENANT}/2026-12/../../etc/passwd`)).rejects.toThrow('key');
  });
  it('lists old files and clears what an interrupted write left', async () => {
    const store = diskStore(root);
    await store.put(key('3'), text('old'));
    await store.put(key('4'), text('new'));
    const old = new Date('2026-01-01');
    await writeFile(join(root, `${key('5')}.x.part`), 'half');
    await utimes(join(root, key('3')), old, old);
    await utimes(join(root, `${key('5')}.x.part`), old, old);
    const found = [];
    for await (const group of store.olderThan(new Date('2026-06-01'))) found.push(group);
    expect(found).toEqual([{ prefix: TENANT, keys: [key('3')] }]);
    expect((await readdir(join(root, TENANT, '2026-12'))).some((f) => f.endsWith('.part'))).toBe(
      false,
    );
  });
});

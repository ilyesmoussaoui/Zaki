import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

const FACES = [
  ['ibm-plex-sans', 'IBM Plex Sans', 'latin', [400, 600, 700]],
  ['ibm-plex-sans-arabic', 'IBM Plex Sans Arabic', 'arabic', [400, 600, 700]],
  ['ibm-plex-sans-condensed', 'IBM Plex Sans Condensed', 'latin', [400, 600, 700]],
] as const;

let cached: string | undefined;

/** The three families as data URIs, so a page needs no network and no installed font. */
export function embeddedFontCss(): string {
  cached ??= FACES.flatMap(([name, family, subset, weights]) => {
    const folder = dirname(require.resolve(`@fontsource/${name}/package.json`));
    return weights.map((weight) => {
      const file = join(folder, 'files', `${name}-${subset}-${weight.toString()}-normal.woff2`);
      const data = readFileSync(file).toString('base64');
      return `@font-face{font-family:"${family}";font-weight:${weight.toString()};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
    });
  }).join('\n');
  return cached;
}

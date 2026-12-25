/** Colours of `docs/design/tokens.css`. A test compares the two. */
export const TOKENS = {
  ink: '#14162B',
  ink2: '#4A4D63',
  ink3: '#676A7E',
  rule: '#D3D4DB',
  rule2: '#E7E7EC',
  desk: '#E4E4E8',
  sheet: '#FFFFFF',
  well: '#F5F5F7',
  carbon: '#2B2F9B',
  'carbon-deep': '#1A1C52',
  'carbon-wash': '#E6E7FA',
  devis: '#C5E6BC',
  bc: '#B4DAF7',
  bl: '#FFE07A',
  avoir: '#F9BCCB',
  transfert: '#F4CB9C',
  stamp: '#B8102B',
  'stamp-wash': '#FCE5E8',
  ok: '#0A6847',
  'ok-wash': '#DDF1E7',
  warn: '#8A4B00',
  'warn-wash': '#FFEFD2',
} as const;

export const FONT_UI = '"IBM Plex Sans","IBM Plex Sans Arabic",sans-serif';
export const FONT_ARABIC = '"IBM Plex Sans Arabic","IBM Plex Sans",sans-serif';
export const FONT_FIGURE =
  '"IBM Plex Sans Condensed","IBM Plex Sans Arabic","Arial Narrow",sans-serif';

export const tokensCss = (paperColour: keyof typeof TOKENS): string =>
  `:root{${Object.entries(TOKENS)
    .map(([name, value]) => `--${name}:${value}`)
    .join(';')};--paper:${TOKENS[paperColour]};--font-ui:${FONT_UI};--font-figure:${FONT_FIGURE}}`;

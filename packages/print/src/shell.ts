import { directionOf, formatDate } from '@zaki/i18n';
import { isThermal, type Paper, THERMAL_DOTS } from './kinds.js';
import { proofQrSvg, shortHash } from './proof.js';
import { escapeHtml } from './template/render.js';
import { FONT_ARABIC, FONT_FIGURE, FONT_UI, TOKENS, tokensCss } from './tokens.js';
import { type PrintTranslator, translatorFor } from './view/format.js';
import type { DocumentView, PrintLocale } from './view/index.js';

/**
 * The page around a template: paper, margins, footer, marks and signature space. A template
 * cannot reach any of it, so it cannot hide the cancelled mark or the audit reference.
 */

/** Reprints say so. A file sent by WhatsApp or e-mail is a copy, never the legal original. */
export type CopyKind = 'ORIGINAL' | 'DUPLICATA' | 'COPY';

/** A CSS string literal that nothing inside `text` can end. */
const cssString = (text: string): string =>
  `"${text.replace(/[^\p{L}\p{N} .,:/-]/gu, (c) => `\\${(c.codePointAt(0) ?? 32).toString(16)} `)}"`;

const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_LOGO = 700_000;

export function buildSlots(
  document: DocumentView,
  locale: PrintLocale,
  logo: string | null,
): Record<string, string> {
  const t = translatorFor(locale);
  if (logo !== null && (logo.length > MAX_LOGO || !LOGO.test(logo))) {
    throw new TypeError('The logo must be a PNG or JPEG data URI under 500 KB');
  }
  const cancelled = document.cancelledBy
    ? `<p class="zk-cancelled-by">${escapeHtml(
        t('cancelledBy', { number: '#', date: formatDate(document.cancelledBy.issueDate) }),
      ).replace(
        '#',
        () => `<span class="n">${escapeHtml(document.cancelledBy?.number ?? '')}</span>`,
      )}</p>`
    : '';
  const scan = escapeHtml(t('scan'));
  const proof = document.proof
    ? `${proofQrSvg(document.proof, scan)}<div>${cancelled}<p class="zk-scan">${scan}</p></div>`
    : cancelled;
  return {
    logo: logo === null ? '' : `<img class="zk-logo" alt="" src="${logo}">`,
    proof: proof === '' ? '' : `<div class="zk-proof">${proof}</div>`,
    signatures: `<div class="zk-signatures">${document.signatures
      .map((key) => `<p>${escapeHtml(t(key as 'signatureSeller'))}</p>`)
      .join('')}</div>`,
  };
}

function markOf(document: DocumentView, locale: PrintLocale): string {
  const texts = document.cancelledBy
    ? // The decree gives the French words, so they stay on an Arabic page too.
      [
        ...new Set([
          translatorFor('fr')(document.cancelledMark),
          translatorFor(locale)(document.cancelledMark),
        ]),
      ]
    : document.isDraft
      ? [translatorFor(locale)('draft')]
      : [];
  if (texts.length === 0) return '';
  const spans = texts.map((text) => `<span>${escapeHtml(text)}</span>`).join('');
  return `<div class="zk-mark${document.cancelledBy ? '' : ' zk-draft'}" aria-hidden="true"><div>${spans}</div></div>`;
}

const SHARED = `
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;color:var(--ink);font-family:var(--font-ui);background:var(--sheet)}
html[lang=ar] body{font-family:${FONT_ARABIC}}
.zk-doc{isolation:isolate}
.zk-qr{display:block;fill:currentColor}
.zk-logo{display:block;object-fit:contain}
.zk-proof{display:flex}
.zk-proof p,.zk-signatures p,.zk-foot p{margin:0}
.zk-signatures{display:grid;grid-template-columns:1fr 1fr}
`;

function sheetCss(document: DocumentView, paper: 'A4' | 'A5', texts: PageTexts, isRtl: boolean) {
  const small = paper === 'A5';
  // The A4 layout, a little smaller: at full size the columns of an invoice do not fit on A5.
  const zoom = small ? '.8' : '1';
  const height = small ? '210mm' : '297mm';
  const [side, top, bottom] = small ? ['9mm', '9mm', '15mm'] : ['12.7mm', '12mm', '18mm'];
  const box = `font:400 12px/1.4 ${isRtl ? FONT_ARABIC : FONT_UI};color:${TOKENS.ink2};direction:${isRtl ? 'rtl' : 'ltr'}`;
  const foot = `${box};border-top:1px solid ${TOKENS.ink};padding-top:7px;vertical-align:top`;
  const [near, far] = isRtl ? ['right', 'left'] : ['left', 'right'];
  const page = `${cssString(`${texts.page} `)} counter(page) ${cssString(` ${texts.pageOf} `)} counter(pages)`;
  const copy = texts.copy
    ? `@top-${far}{${box};content:${cssString(texts.copy)};color:${TOKENS.stamp};font-weight:600;white-space:nowrap}`
    : '';
  return `
@page{size:${paper};margin:18mm ${side} ${bottom};
@top-${near}{${box};content:${cssString(texts.running)};white-space:nowrap}
${copy}
@bottom-${near}{${foot};content:${cssString(texts.registry)};width:78%;text-align:${near}}
@bottom-${far}{${foot};content:${page};width:22%;text-align:${far}}
}
@page:first{margin-top:${top};@top-${near}{content:none}}
.zk-doc{zoom:${zoom};min-height:calc((${height} - ${top} - ${bottom} - .5mm) / ${zoom});display:flex;flex-direction:column}
.zk-qr{width:84px;height:84px;flex:none}
.zk-logo{max-height:64px;max-width:200px;margin-bottom:8px}
.zk-proof{gap:14px;font-size:12.5px;line-height:1.42}
.zk-scan{color:var(--ink2);max-width:210px}
.zk-cancelled-by{color:var(--stamp);font-weight:600;font-size:13.5px;max-width:230px}
.zk-signatures{gap:14px;font-size:12.5px;line-height:1.42}
.zk-signatures p{min-height:76px}
.zk-mark{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;pointer-events:none}
.zk-mark div{transform:rotate(-42deg);color:var(--stamp);opacity:.3;border:7px solid var(--stamp);padding:0 26px;text-align:center;font-weight:700;font-size:${small ? '46px' : isRtl ? '66px' : '76px'};line-height:1.3;white-space:nowrap}
.zk-mark.zk-draft div{color:var(--ink3);border-color:var(--ink3)}
.zk-mark span{display:block;font-family:${FONT_UI}}
.zk-mark span+span{font-family:${FONT_ARABIC};font-size:.62em}
@media print{.zk-foot,.zk-copy{display:none}}
@media screen{
html{background:var(--desk)}
body{width:${small ? '148mm' : '210mm'};min-height:${height};margin:24px auto;padding:${top} ${side} 0;position:relative}
.zk-mark{position:absolute}
.zk-foot{border-top:1px solid var(--ink);padding:7px 0 20px;font-size:12px;color:var(--ink2)}
.zk-copy{color:var(--stamp);font-weight:600;font-size:12px;text-align:end;margin:0 0 6px}
}
`;
}

/** Black on white, no tint: a thermal head only knows burnt or not. */
const thermalCss = (dots: number) => `
:root{--ink2:var(--ink);--ink3:var(--ink);--rule:var(--ink);--stamp:var(--ink)}
body{width:${dots.toString()}px;padding:8px 0 24px;font-size:24px;line-height:1.35;font-weight:500}
.zk-qr{width:${dots > 400 ? '232px' : '200px'};height:${dots > 400 ? '232px' : '200px'};margin:0 auto}
.zk-proof{flex-direction:column;gap:10px;text-align:center}
.zk-scan{font-size:20px}
.zk-cancelled-by{font-weight:700}
.zk-signatures{gap:12px;margin-top:16px;font-size:22px}
.zk-signatures p{min-height:130px;border-top:2px solid var(--ink);padding-top:4px}
.zk-logo{max-height:140px;max-width:70%;margin:0 auto 8px}
.zk-mark{border:5px solid var(--ink);margin-bottom:14px;text-align:center;font-weight:700;font-size:${dots > 400 ? '46px' : '32px'};line-height:1.35}
.zk-mark span{display:block}
.zk-copy{text-align:center;font-weight:700;margin:0 0 10px}
.zk-foot{margin-top:14px;border-top:2px solid var(--ink);padding-top:6px;text-align:center;font-size:20px}
`;

interface PageTexts {
  readonly running: string;
  readonly registry: string;
  readonly copy: string;
  readonly page: string;
  readonly pageOf: string;
}

function pageTexts(document: DocumentView, copy: CopyKind, t: PrintTranslator): PageTexts {
  return {
    running: [document.title, document.number].filter(Boolean).join(' '),
    registry: document.proof
      ? t('registry', {
          sequence: document.proof.sequenceNo.replace(/\B(?=(\d{3})+$)/g, '\u00a0'),
          hash: shortHash(document.proof.recordHash),
        })
      : '',
    copy: copy === 'ORIGINAL' ? '' : t(copy === 'COPY' ? 'copy' : 'duplicata'),
    page: t('page'),
    pageOf: t('pageOf'),
  };
}

export interface ShellOptions {
  readonly locale: PrintLocale;
  readonly paper: Paper;
  readonly copy: CopyKind;
  /** `@font-face` rules with embedded files, from `@zaki/print/node` or the web build. */
  readonly fontCss: string;
}

/** Joins everything into one self-contained page that loads nothing. */
export function wrapPage(
  document: DocumentView,
  body: string,
  templateCss: string,
  options: ShellOptions,
): string {
  const { locale, paper } = options;
  const t = translatorFor(locale);
  const texts = pageTexts(document, options.copy, t);
  const thermal = isThermal(paper);
  const css = [
    options.fontCss,
    tokensCss(document.paperColour),
    SHARED,
    thermal ? thermalCss(THERMAL_DOTS[paper]) : sheetCss(document, paper, texts, locale === 'ar'),
    `.n{font-family:${FONT_FIGURE};font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate;white-space:nowrap}`,
  ].join('\n');
  const mark = markOf(document, locale);
  const copy = texts.copy ? `<p class="zk-copy">${escapeHtml(texts.copy)}</p>` : '';
  const foot = texts.registry
    ? `<div class="zk-foot"><p>${escapeHtml(texts.registry)}</p></div>`
    : '';
  const title = escapeHtml([document.title, document.number].filter(Boolean).join(' '));
  return [
    `<!doctype html><html lang="${locale}" dir="${directionOf(locale)}"><head><meta charset="utf-8">`,
    // Second lock after the checks on the template: no script, no request, no form.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">`,
    `<title>${title}</title><style>${css}</style><style>${templateCss.replaceAll('<', '\\3c ')}</style></head><body>`,
    thermal ? mark : '',
    copy,
    `<div class="zk-doc">${body}</div>`,
    foot,
    thermal ? '' : mark,
    '</body></html>',
  ].join('');
}

import { readFileSync } from 'node:fs';
import type { Catalog, Catalogs } from '@zaki/i18n';
import { findCatalogProblems } from '@zaki/i18n/testing';
import { describe, expect, it } from 'vitest';
import { missingLegalFields } from './legal.js';
import { type Paper, PAPERS } from './kinds.js';
import { printMessages } from './messages.js';
import { printSnapshot, type PrintSnapshotInput } from './model/index.js';
import { renderDocument } from './render-document.js';
import { encodeProof, parseProof } from './proof.js';
import {
  SAMPLES,
  sampleCancelledFacture,
  sampleDraft,
  sampleExpense,
  samplePrepaidFacture,
  sampleFacture,
  sampleStatement,
  sampleRefund,
  sampleZClosing,
  sampleFullFacture,
} from './samples/index.js';
import { buildSlots } from './shell.js';
import { compileTemplate } from './template/compile.js';
import { renderTemplate } from './template/render.js';
import { standardTemplate } from './templates/index.js';
import { TOKENS } from './tokens.js';
import { buildView } from './view/index.js';

const render = (
  input: PrintSnapshotInput,
  options: Partial<Parameters<typeof renderDocument>[1]> = {},
) => renderDocument(input, { locale: 'fr', fontCss: '', ...options });
const SHEET_ONLY = new Set(['CUSTOMER_STATEMENT', 'PURCHASE_DOCUMENT']);
const papersOf = (input: PrintSnapshotInput): readonly Paper[] =>
  SHEET_ONLY.has(input.type) ? ['A4', 'A5'] : PAPERS;

describe('standard layouts', () => {
  const cases = Object.entries(SAMPLES).flatMap(([name, input]) =>
    papersOf(input).flatMap((paper) =>
      (['fr', 'ar'] as const).map((locale) => ({ name, input, paper, locale })),
    ),
  );

  it.each(cases)(
    '$name on $paper in $locale shows every legal mention',
    ({ input, paper, locale }) => {
      const snapshot = printSnapshot.parse(input);
      const document = buildView(snapshot, locale);
      const slots = buildSlots(document, locale, null);
      const template = compileTemplate(standardTemplate(snapshot, paper).html);
      const result = renderTemplate(template, document.view, slots);
      expect(result.unknown).toEqual([]);
      expect(missingLegalFields(document.legal, document.view, slots, result.shown)).toEqual([]);
    },
  );

  it('says what was paid with the BL, and asks for no stamp duty again', () => {
    const text = (input: PrintSnapshotInput, locale: 'fr' | 'ar', paper: Paper) =>
      render(input, { locale, paper })
        .html.replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
    for (const paper of ['A4', 'THERMAL_80'] as const) {
      const french = text(samplePrepaidFacture, 'fr', paper);
      expect(french).toMatch(/Déjà payé \(DA\) -400 671,50/);
      expect(french).toMatch(/Reste à payer \(DA\) 0,00/);
      expect(french).toContain('REC-V03-2026-000017');
      expect(french).toContain('Droit de timbre déjà acquitté sur le reçu.');
      expect(french).not.toContain('Droit de timbre dû');
      expect(text(samplePrepaidFacture, 'ar', paper)).toContain('الباقي للدفع (دج) 0,00');
      expect(text(sampleFacture, 'fr', paper)).not.toContain('Déjà payé');
    }
  });

  it('prints identifiers as text, with their leading zeros', () => {
    const { html } = render(sampleFacture);
    for (const value of [
      '16/00-0000123 B 19',
      '000016000012345',
      '000009010004567',
      '09000000456',
    ]) {
      expect(html).toContain(value);
    }
  });

  it('writes the total before stamp duty, then the amount to pay, in both languages', () => {
    const { html } = render(sampleFacture);
    expect(html).toContain(
      'Quatre cent mille six cent soixante et onze dinars algériens et cinquante centimes.',
    );
    expect(html).toContain(
      'Quatre cent huit mille six cent quatre-vingt-cinq dinars algériens et cinquante centimes.',
    );
    expect(html).toContain('أربعمائة ألف وستمائة وواحد وسبعون ديناراً جزائرياً وخمسون سنتيماً.');
  });

  it('shows no stamp amount on a credit sale, only the sentence when cash is planned', () => {
    const onCredit = {
      ...sampleFacture,
      stampDuty: '0',
      netPayable: sampleFacture.totalTtc,
      payment: { mode: 'CASH' as const, date: '2027-01-24' },
    };
    const { html } = render(onCredit);
    expect(html).toContain('Droit de timbre dû au règlement en espèces.');
    expect(html).not.toContain('>Droit de timbre</span>');
  });

  it('leaves no trace of what a document does not have', () => {
    const { html } = render({
      ...sampleFacture,
      lines: sampleFacture.lines.slice(0, 1),
      totalHt: '56400',
      totalTva: '10716',
      totalTtc: '67116',
      taxes: [{ tvaRate: '19', baseHt: '56400', tvaAmount: '10716' }],
      stampDuty: '0',
      netPayable: '67116',
      payment: null,
    });
    for (const label of [
      'Rem.',
      'Remise',
      'Lot',
      'Chauffeur',
      'Droit de timbre',
      'Mode de paiement',
    ]) {
      expect(html).not.toContain(label);
    }
  });
});

describe('the statement of a client', () => {
  const paid = { ...sampleStatement, entries: [], closingBalance: sampleStatement.openingBalance };
  const wordsOf = (html: string) => html.replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|');

  it('asks for the deliveries still to invoice along with the rest', () => {
    const words = wordsOf(render({ ...paid, uninvoicedDeliveries: '15500' }).html);
    expect(words).toMatch(/Livraisons à facturer\|15\s500,00\|Solde dû \(DA\)\|100\s000,00/);
  });
  it('asks for nothing when they were paid on delivery', () => {
    const advance = { ...paid, openingBalance: '-1190', closingBalance: '-1190' };
    const { html } = render({ ...advance, uninvoicedDeliveries: '1190' }, { locale: 'ar' });
    expect(wordsOf(html)).toMatch(/تسليمات للفوترة\|1\s190,00\|الرصيد المستحق \(دج\)\|0,00/);
  });
  it('does not mention them when there are none', () => {
    const { html } = render({ ...paid, uninvoicedDeliveries: '0' });
    expect(html).not.toContain('Livraisons à facturer');
  });
});

describe('marks', () => {
  it('crosses a cancelled invoice and names the avoir', () => {
    const { html } = render(sampleCancelledFacture);
    expect(html).toContain('FACTURE ANNULÉE');
    expect(html).toContain('AVO-2026-000093');
  });
  it('keeps the French words on an Arabic page', () => {
    const { html } = render(sampleCancelledFacture, { locale: 'ar' });
    expect(html).toContain('FACTURE ANNULÉE');
    expect(html).toContain('فاتورة ملغاة');
  });
  it('gives a draft no number and no proof', () => {
    const { html } = render(sampleDraft);
    expect(html).toContain('BROUILLON');
    expect(html).not.toContain('class="zk-qr"');
  });
  it('marks reprints and copies', () => {
    expect(render(sampleFacture, { copy: 'DUPLICATA' }).html).toContain('DUPLICATA');
    expect(render(sampleFacture, { copy: 'COPY' }).html).toContain('COPIE.');
    expect(render(sampleFacture).html).not.toMatch(/DUPLICATA|COPIE/);
  });
});

describe('refusals', () => {
  it.each([
    ['total HT', { totalHt: '339850.01' }],
    ['total TVA', { totalTva: '60821.49' }],
    ['net to pay', { netPayable: '400671.5' }],
    ['document discount', { globalDiscountAmount: '10' }],
  ])('does not print when the %s disagrees with its parts', (_, change) => {
    expect(() => render({ ...sampleFacture, ...change })).toThrow(/add up/);
  });
  it('checks what was paid, given back and moved', () => {
    expect(() => render({ ...sampleRefund, stampCredit: '0' })).toThrow(/miss the total/);
    expect(() => render({ ...sampleExpense, label: null })).toThrow(/neither/);
    const { cash } = sampleZClosing;
    expect(() => render({ ...sampleZClosing, cash: { ...cash, other: '-500' } })).toThrow(/add up/);
    expect(() => render({ ...sampleZClosing, cash: { ...cash, supplierPayments: '0' } })).toThrow(
      /add up/,
    );
  });
  it('accepts only an embedded PNG or JPEG logo', () => {
    expect(() => render(sampleFacture, { logo: 'https://example.com/a.png' })).toThrow(TypeError);
    expect(() => render(sampleFacture, { logo: 'data:image/svg+xml;base64,AAAA' })).toThrow(
      TypeError,
    );
    expect(render(sampleFacture, { logo: 'data:image/png;base64,AAAA' }).html).toContain('zk-logo');
  });
});

describe('data written on the page', () => {
  it('is escaped, and is never read as a placeholder', () => {
    const { html } = render({
      ...sampleFacture,
      buyer: { ...sampleFacture.buyer, legalName: '<script>alert(1)</script> {{totalTtc}} "x"' },
    });
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; {{totalTtc}} &quot;x&quot;');
  });
  it('cannot end a CSS string in the page footer', () => {
    const { html } = render({ ...sampleFacture, number: 'F"}</style><img src=x>' });
    expect(html).not.toContain('<img');
    expect(html.match(/<\/style>/g)).toHaveLength(2);
  });
  it('cannot reorder digits with invisible characters', () => {
    const { html } = render({ ...sampleFacture, notes: 'a\u202e123\u202c' });
    expect(html).toContain('a123');
  });
});

it('keeps a number in front of its unit, whichever language the unit is in', () => {
  const { html } = render(SAMPLES.chargement, { locale: 'ar', paper: 'THERMAL_80' });
  // One isolated piece: the browser orders it by its first letter.
  expect(html).toContain('<bdi>90\u00a0Fardeau × 6</bdi>');
  expect(html).toContain('<bdi>20\u00a0كرتون × 24</bdi>');
});

describe('proof', () => {
  const proof = {
    sellerNif: '000016000012345',
    number: 'FAC-2026-004812',
    issueDate: '2026-12-24',
    totalTtc: '400671.5',
    sequenceNo: '18204',
    recordHash: 'ab'.repeat(32),
  };
  it('survives a scan', () => {
    expect(parseProof(encodeProof(proof))).toEqual({ ...proof, totalTtc: '400671.50' });
  });
  it.each(['', 'https://example.com', 'ZAKI1|1|2|3'])('ignores %j', (text) => {
    expect(parseProof(text)).toBeNull();
  });
});

it('uses the colours of the design system', () => {
  const css = readFileSync(new URL('../../../docs/design/tokens.css', import.meta.url), 'utf8');
  for (const [name, value] of Object.entries(TOKENS)) expect(css).toContain(`--${name}: ${value};`);
});

it('has every label in French and Arabic', () => {
  expect(findCatalogProblems(printMessages as unknown as Catalogs<Catalog>)).toEqual([]);
});

it('lists every BL when a summary has many BLs', () => {
  const { html } = render(sampleFullFacture);
  expect(html.match(/BL-V03-2027-0000\d\d/g)).toHaveLength(8);
});

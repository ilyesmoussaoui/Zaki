import {
  api,
  PAPERS_OF_KIND,
  type Paper,
  type ResponseOf,
  type TemplateKind,
} from '@zaki/contracts';
import { renderDocument } from '@zaki/print';
import {
  checkTemplate,
  previewSample,
  starterTemplate,
  templateFields,
  type CustomKey,
} from '@zaki/print/check';
import { MockProblem, route } from '@zaki/ui/testing';
import { found, nothing, uuid, type MockArea } from './kit.js';

type Detail = ResponseOf<typeof api.printTemplates.get>;

const KEYS: readonly CustomKey[] = [
  { key: 'quai', labelFr: 'Quai de chargement', labelAr: 'رصيف الشحن' },
  { key: 'jour_tournee', labelFr: 'Jour de tournée', labelAr: 'يوم الجولة' },
];

/** The fonts of this page as data: the preview frame may not load anything, as in production. */
export async function embeddedFonts(): Promise<string> {
  const faces = [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .filter((rule) => rule instanceof CSSFontFaceRule);
  const embedded = await Promise.all(
    faces.map(async ({ cssText }) => {
      const address = /url\("([^"]+\.woff2[^"]*)"\)/.exec(cssText)?.[1];
      if (!address) return '';
      if (address.startsWith('data:')) return cssText;
      const bytes = new Uint8Array(await (await sampleFetch(address)).arrayBuffer());
      const data = btoa(bytes.reduce((text, byte) => text + String.fromCharCode(byte), ''));
      return cssText.replace(/src:[^;]+;/, `src: url(data:font/woff2;base64,${data});`);
    }),
  );
  return embedded.join('');
}
/** Before the sample answers replace it. */
const sampleFetch = globalThis.fetch;
let fontCss: string | undefined;

/** The real checker and the real layouts, on the sample documents of the print engine. */
export const printTemplates: MockArea = (state) => {
  const dossierId = state.me?.dossiers[0]?.id ?? null;
  const make = (kind: TemplateKind, paper: Paper, more: Partial<Detail>): Detail => ({
    ...{ id: uuid(), kind, paper, name: '', dossierId, isDefault: false, versionNo: 1, version: 1 },
    updatedAt: new Date().toISOString(),
    ...starterTemplate(kind, paper),
    ...more,
  });
  const facture = starterTemplate('FACTURE', 'A4');
  let templates: Detail[] = [
    make('FACTURE', 'A4', {
      name: 'Facture Tell Négoce',
      isDefault: true,
      versionNo: 3,
      updatedAt: '2027-01-18T09:12:00Z',
      html: `${facture.html}\n<p class="merci">Merci de votre confiance. Réclamations sous 48 heures.</p>`,
      css: `${facture.css}\n.merci { margin-top: 14px; font-weight: 600; text-align: center }`,
    }),
    make('FACTURE', 'A4', { name: 'Ramadan', updatedAt: '2027-02-02T08:00:00Z' }),
    make('THERMAL_RECEIPT', 'THERMAL_80', {
      name: 'Ticket comptoir',
      isDefault: true,
      dossierId: null,
      updatedAt: '2026-12-03T10:30:00Z',
    }),
  ];
  const summaryOf = ({ html: _html, css: _css, ...rest }: Detail) => rest;
  const mustPass = (kind: TemplateKind, source: { html: string; css: string }) => {
    const { issues } = checkTemplate(kind, source, KEYS);
    if (issues.length > 0) throw new MockProblem('printing.template_rejected');
  };
  const change = (id: string, version: number, next: Partial<Detail>) => {
    const item = found(templates.find((one) => one.id === id));
    if (item.version !== version) throw new MockProblem('resource.version_conflict');
    const after = { ...item, ...next, version: version + 1, updatedAt: new Date().toISOString() };
    templates = templates.map((one) => (one === item ? after : unlessDefault(one, after)));
    return after;
  };
  const unlessDefault = (one: Detail, chosen: Detail): Detail =>
    chosen.isDefault &&
    one.kind === chosen.kind &&
    one.paper === chosen.paper &&
    one.dossierId === chosen.dossierId
      ? { ...one, isDefault: false }
      : one;
  return [
    route(api.printTemplates.list, () => ({ items: templates.map(summaryOf) })),
    route(api.printTemplates.starter, ({ query: { kind, paper } }) => {
      if (!PAPERS_OF_KIND[kind].includes(paper)) throw new MockProblem('request.invalid');
      if (fontCss === undefined) {
        // Ready well before the first preview, which waits for the typing to pause.
        fontCss = '';
        void embeddedFonts().then((css) => (fontCss = css));
      }
      return { ...starterTemplate(kind, paper), fields: templateFields(kind, KEYS) };
    }),
    route(api.printTemplates.preview, ({ body: { kind, paper, locale = 'fr', html, css } }) => {
      const { template, issues } = checkTemplate(kind, { html, css }, KEYS);
      if (!template) return { page: null, issues: [...issues] };
      return {
        page: renderDocument(previewSample(kind, KEYS), {
          locale,
          paper,
          template,
          fontCss: fontCss ?? '',
        }).html,
        issues: [],
      };
    }),
    route(api.printTemplates.get, ({ params }) =>
      found(templates.find((item) => item.id === params.id)),
    ),
    route(api.printTemplates.create, ({ body }) => {
      const { kind, paper, isShared, ...rest } = body;
      mustPass(kind, rest);
      const created = make(kind, paper, { ...rest, dossierId: isShared ? null : dossierId });
      templates = [...templates.map((one) => unlessDefault(one, created)), created];
      return created;
    }),
    route(api.printTemplates.publish, ({ params, body: { version, html, css } }) => {
      const item = found(templates.find((one) => one.id === params.id));
      mustPass(item.kind, { html, css });
      return change(item.id, version, { html, css, versionNo: item.versionNo + 1 });
    }),
    route(api.printTemplates.update, ({ params, body: { version, name, isDefault } }) =>
      change(params.id, version, {
        ...(name === undefined ? {} : { name }),
        ...(isDefault === undefined ? {} : { isDefault }),
      }),
    ),
    route(api.printTemplates.archive, ({ params }) => {
      templates = templates.filter((item) => item.id !== params.id);
      return nothing;
    }),
  ];
};

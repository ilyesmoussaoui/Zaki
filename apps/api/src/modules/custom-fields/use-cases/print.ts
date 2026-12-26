import { isOpen, type api, type FileAnswer } from '@zaki/contracts';
import {
  isThermal,
  PaperNotSupportedError,
  PrintDataError,
  printSnapshot,
  renderDocument,
  templateKindOf,
  type CopyKind,
  type PreparedTemplate,
  type PrintSnapshotInput,
  type RenderedDocument,
} from '@zaki/print';
import { checkTemplate } from '@zaki/print/check';
import { RendererError, type PdfRenderer } from '@zaki/print/node';
import { encodeEscPos } from '@zaki/print/thermal';
import type { z } from 'zod';
import {
  recordAudit,
  type AuditEntry,
  type Database,
  type TenantScope,
  type TenantTx,
} from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import type { CompanyPrintSource, PrintSources } from '../ports.js';
import {
  countOtherPrints,
  countSalesPrints,
  defaultVersion,
  firstSalesPrint,
  lockPrints,
  printAction,
} from '../repository.js';
import { customFieldsToPrint } from '../values.js';

type Request = z.output<typeof api.prints.payment.body>;
type Kind = Parameters<typeof checkTemplate>[0];
type Company = Awaited<ReturnType<CompanyPrintSource>>;

/** One thing that can be printed, and how to find it. */
interface Subject {
  readonly entityType:
    'sales_document' | 'payment' | 'daily_closing' | 'stock_transfer' | 'purchase_document' | null;
  readonly id: string;
  readonly load: (
    tx: TenantTx,
    ctx: DossierContext,
    company: Company['party'],
  ) => Promise<PrintSnapshotInput | null>;
}

export interface PrintDeps {
  readonly db: Database;
  readonly company: CompanyPrintSource;
  /** A document whose module is not connected yet answers 404. */
  readonly sources: Partial<PrintSources>;
  /** Null when the installation has no PDF service. HTML still works. */
  readonly renderer: PdfRenderer | null;
  readonly fontCss: () => string;
}

const invalid = (path: string) =>
  new AppError('request.invalid', { fields: [{ path, code: 'unsupported' }] });

/** Who prints. A client of the order portal is not a user, and leaves no entry in the journal. */
interface Printer {
  readonly dossier: DossierContext;
  /** A support session stays on the read-only role. */
  readonly scope: TenantScope;
  readonly journal: (tx: TenantTx, entry: AuditEntry) => Promise<void>;
}
export const asStaff = (ctx: TenantContext): Printer => ({
  dossier: inDossier(ctx),
  scope: ctx,
  journal: (tx, entry) => recordAudit(tx, ctx, entry),
});

export function createPrintUseCases(deps: PrintDeps) {
  const { db, company, sources, renderer, fontCss } = deps;
  const prepared = preparedTemplates();

  async function print({ dossier, scope, journal }: Printer, request: Request, subject: Subject) {
    const { paper, locale, format, channel } = request;
    if (format === 'escpos' && !isThermal(paper)) throw invalid('format');
    const isPaper = channel === 'PRINTER';
    const paperChannel = isThermal(paper) ? 'THERMAL' : 'PRINTER';

    const count = (tx: TenantTx) =>
      subject.entityType === 'sales_document'
        ? countSalesPrints(tx, dossier, subject.id)
        : subject.entityType
          ? countOtherPrints(tx, dossier.tenantId, subject.entityType, subject.id)
          : 0;

    /** The layout of the first print, else the current one. */
    const versionFor = async (tx: TenantTx, kind: Kind) => {
      if (subject.entityType === 'sales_document') {
        const first = await firstSalesPrint(tx, dossier, subject.id, paperChannel);
        if (first && !first.templateVersion) return null;
        if (first?.templateVersion?.template.paper === paper) return first.templateVersion;
      }
      const gate = { module: 'wholesale_core', flag: 'enable_custom_print_templates' } as const;
      return isOpen(gate, dossier.entitlements)
        ? defaultVersion(tx, dossier, { kind, paper })
        : null;
    };

    const attempt = async (): Promise<FileAnswer | null> => {
      const job = await db.withTenant(scope, async (tx) => {
        const { party, logo } = await company(tx, dossier);
        const found = await subject.load(tx, dossier, party);
        if (!found) throw new AppError('resource.not_found');
        const snapshot = printSnapshot.parse(found);
        const kind = templateKindOf(snapshot, paper);
        const version = kind && (await versionFor(tx, kind));
        return { snapshot, kind, version, logo, printed: await count(tx) };
      });
      const { snapshot, kind, version, logo, printed } = job;
      const number = 'number' in snapshot ? snapshot.number : null;
      const isCounted = subject.entityType !== null && number !== null;
      const copy: CopyKind = !isCounted
        ? 'ORIGINAL'
        : !isPaper
          ? 'COPY'
          : printed === 0
            ? 'ORIGINAL'
            : 'DUPLICATA';

      const page = refusals(() =>
        renderDocument(snapshot, {
          locale,
          paper,
          copy,
          logo,
          fontCss: fontCss(),
          template: kind && version ? prepared(kind, version) : null,
        }),
      );
      const file = await toFile(page, number ?? page.title, format);
      if (!isCounted) return file;

      // Counted only once the page exists, so a failure does not turn the original into a copy.
      const isRecorded = await db.withTenant(scope, async (tx) => {
        await lockPrints(tx, subject.id);
        const now = await count(tx);
        if (copy === 'ORIGINAL' && now > 0) return false;
        const copyNo = isPaper ? now + 1 : 0;
        const how = isPaper ? paperChannel : channel;
        if (subject.entityType === 'sales_document') {
          await tx.documentPrint.create({
            data: {
              tenantId: dossier.tenantId,
              dossierId: dossier.dossierId,
              documentId: subject.id,
              templateVersionId: page.replacedTemplateBecause ? null : (version?.id ?? null),
              copyNo,
              channel: how,
              userId: dossier.userId,
              printedAt: dossier.now,
            },
          });
        } else if (subject.entityType) {
          await journal(tx, {
            action: printAction(isPaper),
            entityType: subject.entityType,
            entityId: subject.id,
            after: { copyNo, channel: how },
          });
        }
        return true;
      });
      return isRecorded ? file : null;
    };

    // Two people printing at once: the second one starts again, as a duplicate.
    const file = (await attempt()) ?? (await attempt());
    if (!file) throw new Error('A second attempt can only be a duplicate');
    return file;
  }

  async function toFile(
    page: RenderedDocument,
    name: string,
    format: Request['format'],
  ): Promise<FileAnswer> {
    if (format === 'html') {
      return {
        name: `${name}.html`,
        mimeType: 'text/html; charset=utf-8',
        bytes: new TextEncoder().encode(page.html),
      };
    }
    if (!renderer) throw new AppError('printing.renderer_unavailable');
    try {
      return format === 'pdf'
        ? { name: `${name}.pdf`, mimeType: 'application/pdf', bytes: await renderer.pdf(page) }
        : {
            name: `${name}.bin`,
            mimeType: 'application/octet-stream',
            bytes: encodeEscPos(await renderer.ticket(page)),
          };
    } catch (error) {
      if (error instanceof RendererError) throw new AppError('printing.renderer_unavailable');
      throw error;
    }
  }

  const withCompany =
    <T extends object>(
      source: ((tx: TenantTx, ctx: DossierContext, id: string) => Promise<T | null>) | undefined,
      id: string,
    ) =>
    async (tx: TenantTx, ctx: DossierContext, party: Company['party']) => {
      const found = await source?.(tx, ctx, id);
      return found ? { ...found, company: party } : null;
    };

  return {
    salesDocument: (by: Printer, id: string, request: Request) =>
      print(by, request, {
        entityType: 'sales_document',
        id,
        load: async (tx, dossier) => {
          const found = await sources.salesDocument?.(tx, dossier, id);
          if (!found) return null;
          const fields = await customFieldsToPrint(tx, dossier, found.customFields, request.locale);
          return {
            ...found,
            customFields: fields.document,
            // Lines come in their order, numbered from one.
            lines: found.lines.map((line, index) => ({
              ...line,
              customFields: fields.line(index + 1),
            })),
          };
        },
      }),
    payment: (ctx: TenantContext, id: string, request: Request) =>
      print(asStaff(ctx), request, {
        entityType: 'payment',
        id,
        load: withCompany(sources.payment, id),
      }),
    dailyClosing: (ctx: TenantContext, id: string, request: Request) =>
      print(asStaff(ctx), request, {
        entityType: 'daily_closing',
        id,
        load: withCompany(sources.dailyClosing, id),
      }),
    stockTransfer: (ctx: TenantContext, id: string, request: Request) =>
      print(asStaff(ctx), request, {
        entityType: 'stock_transfer',
        id,
        load: withCompany(sources.stockTransfer, id),
      }),
    purchaseDocument: (ctx: TenantContext, id: string, request: Request) =>
      print(asStaff(ctx), request, {
        entityType: 'purchase_document',
        id,
        load: withCompany(sources.purchaseDocument, id),
      }),
    clientStatement: (
      ctx: TenantContext,
      id: string,
      { from, to, ...request }: Request & { from: string; to: string },
    ) => {
      if (from > to)
        throw new AppError('request.invalid', { fields: [{ path: 'to', code: 'before_start' }] });
      return print(asStaff(ctx), request, {
        entityType: null,
        id,
        load: withCompany(
          sources.clientStatement &&
            ((tx, dossier, clientId) =>
              sources.clientStatement?.(tx, dossier, { clientId, from, to }) ??
              Promise.resolve(null)),
          id,
        ),
      });
    },
  };
}

function refusals<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof PaperNotSupportedError) throw invalid('paper');
    if (error instanceof PrintDataError) throw new AppError('printing.document_inconsistent');
    throw error;
  }
}

const REMEMBERED = 200;

/**
 * Checks a stored version again before use, since the rules may have become stricter, and
 * remembers the answer: versions never change. A refused one gives the standard layout.
 */
function preparedTemplates() {
  const known = new Map<string, PreparedTemplate | null>();
  return (kind: Kind, version: { id: string; html: string; css: string }) => {
    let template = known.get(version.id);
    if (template === undefined) {
      // A field deleted since then prints as nothing. It must not cost the whole layout.
      const keys = [...version.html.matchAll(/\bcustom\.([A-Za-z]\w*)/g)].map(([, key = '']) => ({
        key,
        labelFr: key,
        labelAr: key,
      }));
      ({ template } = checkTemplate(kind, version, keys));
      const [oldest] = known.keys();
      if (known.size >= REMEMBERED && oldest) known.delete(oldest);
      known.set(version.id, template);
    }
    return template;
  };
}

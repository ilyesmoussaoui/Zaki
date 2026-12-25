import {
  consumeQuota,
  createEntitlements,
  releaseQuota,
  type QuotaRequest,
} from './modules/entitlements/index.js';
import { createAuth, type Auth, type UserQuotaPort } from './modules/auth-rbac/index.js';
import { createSuperAdmin, impersonationPort } from './modules/super-admin/index.js';
import { createCatalog, provisionCatalog, tvaRatesFrom } from './modules/catalog-colisage/index.js';
import { createInventory, provisionInventory } from './modules/inventory/index.js';
import { createPartners } from './modules/partners/index.js';
import { clientTerms, createSales } from './modules/sales-wholesale/index.js';
import {
  createAuditIsca,
  type AuditIsca,
  type ChainSerializer,
} from './modules/audit-isca/index.js';
import {
  createFiscalDz,
  fiscalDz,
  g50Serializer,
  rulesetDefects,
  type DeclarationProbe,
} from './modules/fiscal-dz/index.js';
import {
  createPayrollHr,
  payrollPreflight,
  payrollRunSerializer,
} from './modules/payroll-hr/index.js';
import { companyPrintSource, createCompany } from './modules/company/index.js';
import { createCustomFields } from './modules/custom-fields/index.js';
import { createReportsExports } from './modules/reports-exports/index.js';
import { createPdfRenderer, embeddedFontCss } from '@zaki/print/node';
import { createFiles, diskStore, type Files } from './platform/storage/index.js';
import type {
  ApiModule,
  SessionReader,
  SnapshotProvider,
  TenantContext,
} from './platform/kernel/index.js';
import type { Runtime } from './runtime.js';

export interface App {
  readonly modules: readonly ApiModule[];
  readonly sessions: SessionReader;
  readonly snapshots: SnapshotProvider;
  readonly auth: Auth;
  readonly files: Files;
  readonly auditIsca: AuditIsca;
}

/** The one place where modules meet. Nothing connects before `start`. */
export function createApp({ config, db, cache }: Omit<Runtime, 'log'>): App {
  if (config.role === 'local') {
    // Rights come from a licence bound to the server's own key, which registration creates.
    throw new Error('ZAKI_ROLE=local is not available yet: see SPEC.md, section 19, Phase 5');
  }
  const entitlements = createEntitlements({
    config,
    db,
    cache,
    preflightChecks: [payrollPreflight],
  });
  if (!entitlements.cloud) throw new Error('The cloud resolves rights itself');
  const seat = (ctx: TenantContext): QuotaRequest => ({
    snapshot: ctx.entitlements,
    key: 'max_users',
    fiscalDate: ctx.fiscalDate,
  });
  const quota: UserQuotaPort = {
    take: async (tx, ctx) => void (await consumeQuota(tx, seat(ctx))),
    release: async (tx, ctx) => void (await releaseQuota(tx, seat(ctx))),
  };
  const auth = createAuth({
    config,
    db,
    cache,
    snapshots: entitlements.snapshots,
    quota,
    impersonation: impersonationPort({ db }),
  });
  const superAdmin = createSuperAdmin({
    config,
    db,
    cache,
    entitlements: entitlements.cloud,
    auth,
    provisionCompany: async (tx, company) => {
      await provisionCatalog(tx, company);
      await provisionInventory(tx, company);
    },
  });
  const storage = createFiles({
    db,
    store: diskStore(config.storagePath),
    takeSpace: async (tx, ctx, amount) =>
      void (await consumeQuota(tx, {
        snapshot: ctx.entitlements,
        key: 'storage_mb',
        fiscalDate: ctx.fiscalDate,
        amount,
      })),
  });
  const { files } = storage;
  if (!config.cloudNode) throw new Error('The cloud needs its node key');
  /** Each module that validates records adds the function that rebuilds them from its rows. */
  const serializers: ChainSerializer[] = [g50Serializer];
  const auditIsca = createAuditIsca({
    db,
    own: { kind: 'CLOUD' },
    sealKey: config.cloudNode.privateKey,
    serializers,
    rulesetDefects,
    tenants: () =>
      db.withPlatform(async (tx) =>
        (await tx.tenant.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(
          (row) => row.id,
        ),
      ),
    clock: () => new Date(),
  });
  /** What each module knows that matters before a return is filed. */
  const probes: DeclarationProbe[] = [auditIsca.declarationCheck];
  const returns = createFiscalDz({
    db,
    chain: auditIsca.calls,
    probes,
    // Without the client directory a statement uses the identity printed on the last invoice,
    // and says that it was never verified.
    clients: () => Promise.resolve(new Map()),
  });
  const audit = auditIsca.calls;
  const renderer = config.rendererUrl ? createPdfRenderer({ url: config.rendererUrl }) : null;
  const stock = createInventory({ db, audit, fiscal: fiscalDz });
  const products = createCatalog({
    db,
    stock: stock.stock,
    clients: clientTerms,
    tva: tvaRatesFrom(fiscalDz),
  });
  const sales = createSales({ db, audit, partners: createPartners({}) });
  serializers.push(...stock.serializers, payrollRunSerializer);
  return {
    modules: [
      entitlements.module,
      auth.module,
      superAdmin,
      storage.module,
      createCompany({ db, files }),
      auditIsca.module,
      returns,
      createReportsExports({
        db,
        files,
        evidence: auditIsca.evidence,
        fiscal: fiscalDz,
        pdf:
          renderer &&
          ((page) => renderer.pdf({ ...page, paper: 'A4', replacedTemplateBecause: null })),
        fonts: embeddedFontCss,
        version: config.version,
      }),
      products.module,
      stock.module,
      sales.module,
      createPayrollHr({ db, files, audit, fiscal: fiscalDz }),
      createCustomFields({
        db,
        company: companyPrintSource(files),
        // Each module that owns a document adds its source here.
        sources: {},
        renderer,
      }),
    ],
    sessions: auth.sessions,
    snapshots: entitlements.snapshots,
    auth,
    files,
    auditIsca: auditIsca.calls,
  };
}

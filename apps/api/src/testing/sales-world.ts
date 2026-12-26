import {
  api,
  FLAG_KEYS,
  HEADERS,
  MODULE_KEYS,
  PERMISSIONS,
  QUOTA_KEYS,
  type Endpoint,
  type EntitlementSnapshot,
  type FlagKey,
  type ModuleKey,
  type PermissionKey,
} from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { createMemoryCache, type Cache } from '../platform/cache/index.js';
import type { TenantTx } from '../platform/database/index.js';
import { buildServer } from '../platform/http/index.js';
import {
  AppError,
  type ApiModule,
  type SnapshotProvider,
  type TenantIdentity,
  type ValidationScope,
} from '../platform/kernel/index.js';
import { createTenant, createTestDatabase, memoryFiles } from './index.js';
import { dossierContext, giveHomeNode, publishLegalRulesets, testAuditIsca } from './legal.js';
import {
  createCatalog,
  provisionCatalog,
  tvaRatesFrom,
} from '../modules/catalog-colisage/index.js';
import { createCustomFields } from '../modules/custom-fields/index.js';
import { fiscalDz } from '../modules/fiscal-dz/index.js';
import {
  createInventory,
  createPackagingDeposits,
  provisionInventory,
  type InventoryModule,
} from '../modules/inventory/index.js';
import type { NewLot } from '../modules/inventory/contract.js';
import { createPartners } from '../modules/partners/index.js';
import { createTreasury, type TreasuryModule } from '../modules/treasury/index.js';
import {
  clientTerms,
  createSales,
  createSalesSettlement,
  sales,
  type SalesDeps,
} from '../modules/sales-wholesale/index.js';

type Rights = {
  readonly modules?: Partial<Record<ModuleKey, boolean>>;
  readonly flags?: Partial<Record<FlagKey, boolean>>;
  readonly monthlyInvoices?: number;
};
export interface CallInput {
  readonly params?: Record<string, string>;
  readonly query?: Record<string, string>;
  readonly body?: unknown;
  readonly key?: string;
  readonly approvals?: readonly string[];
}
export interface Answer<T> {
  readonly status: number;
  readonly problem: {
    readonly code?: string;
    readonly params?: Record<string, unknown>;
    readonly approvable?: string;
    readonly fields?: { path: string; code: string }[];
  };
  readonly body: T;
}
export type World = Awaited<ReturnType<typeof createWorld>>;
export type Company = Awaited<ReturnType<World['company']>>;
export type Document = z.output<typeof api.salesDocument>;

/** What a module of a higher layer is made of. */
export interface WorldParts extends SalesDeps {
  readonly cache: Cache;
  readonly snapshots: SnapshotProvider;
  readonly treasury: TreasuryModule;
  readonly vanStock: InventoryModule['vanStock'];
  readonly clock: () => Date;
}

/**
 * The sales API as in production, on a real database with the real number series, hash chain,
 * tax entries, stock, prices and cash. Only login and entitlements are stand-ins.
 *
 * `more` adds the modules that read sales, such as commissions.
 */
export async function createWorld(more: (parts: WorldParts) => readonly ApiModule[] = () => []) {
  const t = await createTestDatabase();
  await publishLegalRulesets(t);
  const { db } = t;
  const clock = { now: new Date('2026-06-15T09:00:00.000Z') };
  const cache = createMemoryCache(() => clock.now.getTime());
  const proof = testAuditIsca(db, { clock: () => clock.now });
  const audit = proof.calls;
  const partners = createPartners({ CUSTOMER: createSalesSettlement(fiscalDz) });
  const stock = createInventory({ db, audit, fiscal: fiscalDz });
  const packaging = createPackagingDeposits({ db, audit, partners });
  const products = createCatalog({
    db,
    stock: stock.stock,
    tva: tvaRatesFrom(fiscalDz),
    clients: clientTerms,
  });

  const treasury = createTreasury({
    db,
    files: memoryFiles(db).files,
    partners,
    fiscalDz,
    auditIsca: audit,
    sales,
    purchases: { avoirsOf: async () => [], references: async () => new Map() },
  });

  const people = new Map<string, TenantIdentity>();
  const rights = new Map<string, Rights>();
  const invoices = new Map<string, number>();
  const every = <K extends string, V>(keys: readonly K[], value: V) =>
    Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>;
  const snapshotOf = (tenantId: string): EntitlementSnapshot => ({
    tenantId,
    version: 1,
    revision: '1',
    lifecycle: 'ACTIVE',
    preset: null,
    modules: { ...every(MODULE_KEYS, true), ...rights.get(tenantId)?.modules },
    flags: {
      ...every(FLAG_KEYS, false),
      enable_promo_free_units: true,
      ...rights.get(tenantId)?.flags,
    },
    quotas: every(QUOTA_KEYS, null),
    resolvedAt: '2026-01-01T00:00:00Z',
  });

  const deps: SalesDeps = {
    db,
    partners,
    catalog: products.catalog,
    inventory: stock.inventory,
    deposits: packaging.deposits,
    fiscal: fiscalDz,
    audit,
    quota: {
      async take(_tx, ctx) {
        const limit = rights.get(ctx.tenantId)?.monthlyInvoices;
        const used = (invoices.get(ctx.tenantId) ?? 0) + 1;
        if (limit !== undefined && used > limit) throw new AppError('quota.exceeded');
        invoices.set(ctx.tenantId, used);
      },
      async record(_tx, ctx) {
        invoices.set(ctx.tenantId, (invoices.get(ctx.tenantId) ?? 0) + 1);
      },
    },
    settlement: treasury.calls,
  };

  const snapshots: SnapshotProvider = { current: async (tenantId) => snapshotOf(tenantId) };
  const modules = [
    products.module,
    stock.module,
    packaging.module,
    createSales(deps),
    treasury.module,
    proof.module,
    createCustomFields({
      db,
      company: () => Promise.reject(new Error('These suites print nothing')),
      sources: {},
      renderer: null,
    }),
    ...more({
      ...deps,
      cache,
      snapshots,
      treasury,
      vanStock: stock.vanStock,
      clock: () => clock.now,
    }),
  ];
  const server = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: [],
      // No test expects a 500, so its cause is printed.
      logLevel: 'error',
      key: () => Buffer.alloc(32, 1),
    },
    db,
    cache,
    sessions: {
      readTenant: async (cookies) => people.get(cookies.as ?? '') ?? null,
      readPlatform: async () => null,
    },
    snapshots,
    modules,
    clock: () => clock.now,
  });

  async function send<E extends Endpoint>(
    userId: string,
    e: E,
    input: CallInput = {},
  ): Promise<Answer<z.output<E['response']>>> {
    const response = await server.inject({
      method: e.method,
      url: e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? ''),
      cookies: { as: userId },
      ...(input.query ? { query: input.query } : {}),
      ...(input.body === undefined ? {} : { payload: input.body as object }),
      headers: {
        ...(e.idempotent ? { [HEADERS.idempotencyKey]: input.key ?? randomUUID() } : {}),
        ...(input.approvals ? { [HEADERS.approval]: input.approvals.join(',') } : {}),
      },
    });
    const body = response.body === '' ? null : response.json();
    return {
      status: response.statusCode,
      problem: response.statusCode >= 400 ? body : {},
      body,
    };
  }

  async function company(own: Rights = {}) {
    const tenant = await createTenant(t);
    const { tenantId, dossierId } = tenant;
    rights.set(tenantId, own);
    await giveHomeNode(t, tenant);
    await db.withTenant({ tenantId }, async (tx) => {
      await provisionCatalog(tx, { tenantId, now: clock.now });
      const snapshot = snapshotOf(tenantId);
      await provisionInventory(tx, { tenantId, dossierId, snapshot, now: clock.now });
    });

    /** Someone with these permissions. They may work in every depot. */
    async function person(permissions: readonly PermissionKey[], userId?: string) {
      const username = `u${people.size}`;
      const id =
        userId ??
        String(
          (
            await t.insert('users', {
              id: randomUUID(),
              tenant_id: tenantId,
              username,
              full_name: username,
              password_hash: '!',
              status: 'ACTIVE',
              is_tenant_owner: false,
              must_change_password: false,
            })
          ).id,
        );
      people.set(id, {
        tenantId,
        userId: id,
        username,
        sessionId: id,
        locale: 'fr',
        isTenantOwner: true,
        mustChangePassword: false,
        dossiers: new Map([[dossierId, new Set(permissions)]]),
        defaultDossierId: dossierId,
        impersonation: null,
      });
      const call = <E extends Endpoint>(endpoint: E, input?: CallInput) =>
        send(id, endpoint, input);
      return { userId: id, call };
    }
    const all = Object.keys(PERMISSIONS) as PermissionKey[];
    const owner = await person(all, tenant.userId);
    const { items: units } = ok(await owner.call(api.units.list));
    const { items: depots } = ok(await owner.call(api.warehouses.list));
    const { items: tiers } = ok(await owner.call(api.priceTiers.list));
    // Clients without a tier buy at the last one.
    const tierId = tiers.at(-1)?.id;
    const tariff = ok(
      await owner.call(api.priceLists.create, {
        body: {
          code: 'TARIF',
          name: 'Tarif',
          validFrom: '2026-01-01',
          target: { kind: 'TIER', tierId },
        },
      }),
    );
    async function setPrice(productId: string, packagingId: string, unitPriceHt: string) {
      const params = { id: tariff.id };
      const { version } = ok(await owner.call(api.priceLists.get, { params }));
      const products = [{ productId, rows: [{ packagingId, unitPriceHt }] }];
      ok(await owner.call(api.priceLists.saveItems, { params, body: { version, products } }));
    }
    const piece = units.find((unit) => unit.code === 'PCE');
    const depotId = depots[0]?.id ?? '';
    const context = () => dossierContext(tenant, clock.now, snapshotOf(tenantId));

    /** Runs a call of another module, in a validating transaction. */
    const validating = <T>(work: (tx: TenantTx, v: ValidationScope) => Promise<T>) =>
      db.withTenant({ tenantId }, async (tx) => work(tx, await audit.begin(tx, context())));

    return {
      ...tenant,
      ...owner,
      person,
      all,
      setPrice,
      depotId,
      context,
      validating,
      /** Switches modules and flags, as the publisher does. */
      grant: (next: Rights) => void rights.set(tenantId, next),
      read: <T>(work: (tx: TenantTx) => Promise<T>) => db.withTenant({ tenantId }, work),

      /** A product sold by the piece or by the carton of 24, with a price and some stock. */
      async product(
        facts: {
          price?: string;
          cost?: string;
          stock?: string;
          lots?: readonly NewLot[];
          [key: string]: unknown;
        } = {},
      ) {
        const {
          price = '100.0000',
          cost = '60.0000',
          stock: quantity = '10000',
          lots,
          ...body
        } = facts;
        const product = ok(
          await owner.call(api.products.create, {
            body: {
              sku: `P${randomUUID().slice(0, 8)}`,
              nameFr: 'Eau minérale 1,5 L',
              nameAr: 'ماء معدني',
              baseUnitId: piece?.id,
              tvaCode: 'TVA19',
              packagings: [
                {
                  level: 'BASE',
                  nameFr: 'Bouteille',
                  nameAr: 'قارورة',
                  containsQuantity: '1',
                  isSalesDefault: true,
                },
                { level: 'CARTON', nameFr: 'Carton', containsQuantity: '24' },
              ],
              ...body,
            },
          }),
        );
        const packagingId = product.packagings.find((p) => p.level === 'BASE')?.id ?? '';
        const cartonId = product.packagings.find((p) => p.level === 'CARTON')?.id ?? '';
        await setPrice(product.id, packagingId, price);
        if (body.kind !== 'SERVICE' && Number(quantity) > 0) {
          await receive(product.id, packagingId, quantity, cost, lots);
        }
        return { id: product.id, packagingId, cartonId };
      },

      /** A client that a sale can go to. Money terms can be given. */
      async client(more: Record<string, unknown> = {}) {
        return ok(
          await owner.call(api.clients.create, {
            body: {
              kind: 'COMPANY',
              legalName: `SARL Client ${randomUUID().slice(0, 6)}`,
              legalForm: 'SARL',
              activityLabel: 'Commerce de détail',
              address: '12 rue Larbi Ben M’hidi, Oran',
              rc: '31/00-0123456B20',
              nif: String(Math.floor(Math.random() * 1e15)).padStart(15, '1'),
              nis: '001631010012345',
              ai: '31010012345',
              creditLimit: '100000000.0000',
              ...more,
            },
          }),
        );
      },

      /** A draft of one or more lines. */
      async draft(
        type: 'DEVIS' | 'BC' | 'BL' | 'FACTURE',
        clientId: string,
        lines: readonly Record<string, unknown>[],
        header: Record<string, unknown> = {},
      ): Promise<Document> {
        const body = { type, clientId, lines, ...header };
        return ok(await owner.call(api.salesDocuments.create, { body }));
      },

      validate: (
        document: Document,
        input: { body?: object; approvals?: string[]; key?: string } = {},
        by = owner,
      ) =>
        by.call(api.salesDocuments.validate, {
          ...input,
          params: { id: document.id },
          body: {
            version: document.version,
            expectedTotalTtc: document.totals.ttc,
            ...input.body,
          },
        }),

      /** A supervisor typed a PIN for this refusal. */
      async approve(refusal: Answer<unknown>, documentId: string, requestedById: string) {
        const id = randomUUID();
        await t.insert('supervisor_approvals', {
          id,
          tenant_id: tenantId,
          scope_dossier_id: dossierId,
          requested_by_id: requestedById,
          approved_by_id: tenant.userId,
          permission_key: refusal.problem.approvable,
          subject_type: 'sales_document',
          subject_id: documentId,
          facts: JSON.stringify(refusal.problem.params),
          expires_at: new Date(clock.now.getTime() + 60_000),
          created_at: clock.now,
        });
        return id;
      },
    };

    async function receive(
      productId: string,
      packagingId: string,
      quantity: string,
      cost: string,
      lots?: readonly NewLot[],
    ) {
      const where = { tenant_id: tenantId, dossier_id: dossierId };
      const supplierId = randomUUID();
      await t.insert('partners', {
        id: supplierId,
        tenant_id: tenantId,
        code: supplierId.slice(0, 8),
        legal_name: 'SPA Fournisseur',
        is_supplier: true,
      });
      const documentId = randomUUID();
      const lineId = randomUUID();
      await t.insert('purchase_documents', {
        ...where,
        id: documentId,
        type: 'BON_RECEPTION',
        issue_date: '2026-01-05',
        partner_id: supplierId,
        currency_code: 'DZD',
      });
      await t.insert('purchase_document_lines', {
        ...where,
        id: lineId,
        document_id: documentId,
        line_no: 1,
        product_id: productId,
        description: 'Eau',
        packaging_quantity: quantity,
        quantity,
        unit_price_ht: cost,
        line_ht: '1',
        tva_code: 'TVA19',
        tva_rate: '19',
      });
      await validating((tx, v) =>
        stock.inventory.receivePurchase(tx, v, {
          purchaseDocumentId: documentId,
          date: v.fiscalDate,
          lines: [
            {
              purchaseLineId: lineId,
              productId,
              warehouseId: depotId,
              quantity,
              packagingId,
              packagingQuantity: quantity,
              unitCost: cost,
              ...(lots ? { lots } : {}),
            },
          ],
        }),
      );
    }
  }

  return {
    t,
    db,
    clock,
    partners,
    audit,
    deps,
    modules,
    rights,
    server,
    proof,
    invoicesOf: (tenantId: string) => invoices.get(tenantId) ?? 0,
    inventory: stock.inventory,
    company,
    /** Switches modules or options of a company while it works. */
    setRights: (tenantId: string, own: Rights) => void rights.set(tenantId, own),
    async close() {
      await server.close();
      await t.close();
    },
  };
}

/** The body, or a failure that shows the problem instead of a missing property later on. */
export function ok<T>(answer: Answer<T>): T {
  if (answer.status >= 400) throw new Error(`${answer.status} ${JSON.stringify(answer.problem)}`);
  return answer.body;
}

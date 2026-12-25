import {
  api,
  FLAG_KEYS,
  HEADERS,
  MODULE_KEYS,
  PERMISSIONS,
  QUOTA_KEYS,
  type Endpoint,
  type EntitlementSnapshot,
  type ErrorCode,
  type FlagKey,
  type PermissionKey,
  type Problem,
} from '@zaki/contracts';
import { chainGenesis, ChainVerifier, canonicalize, D } from '@zaki/fiscal-engine';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { z } from 'zod';
import { createMemoryCache } from '../../../platform/cache/index.js';
import type { TenantTx } from '../../../platform/database/index.js';
import { buildServer } from '../../../platform/http/index.js';
import type { TenantIdentity, ValidationScope } from '../../../platform/kernel/index.js';
import {
  createTenant,
  createTestDatabase,
  dossierContext,
  giveHomeNode,
  newId,
  publishLegalRulesets,
} from '../../../testing/index.js';
import { createAuditIsca } from '../../audit-isca/index.js';
import { fiscalDz } from '../../fiscal-dz/index.js';
import { createPartners } from '../../partners/index.js';
import type { Sales, SalesTotals } from '../../sales-wholesale/index.js';
import { createTreasury } from '../index.js';

export const NO_SALES: SalesTotals = {
  salesCount: 0,
  avoirCount: 0,
  salesHt: '0.0000',
  salesTva: '0.0000',
  salesTtc: '0.0000',
  avoirHt: '0.0000',
  avoirTva: '0.0000',
  avoirTtc: '0.0000',
  byRate: [],
  numbers: [],
};

export interface Answer<T> {
  readonly status: number;
  readonly code: ErrorCode | undefined;
  readonly problem: Partial<Problem>;
  readonly body: T;
}
interface Options {
  /** Everything by default. */
  readonly without?: readonly PermissionKey[];
  readonly approval?: string;
  readonly key?: string;
  readonly as?: Company;
}

export type World = Awaited<ReturnType<typeof createWorld>>;
export type Company = Awaited<ReturnType<World['company']>>;

/**
 * The real kernel, database, ledger, numbering, tax entries and hash chain. Only sessions,
 * sales and purchasing are stand-ins.
 */
export async function createWorld() {
  const t = await createTestDatabase();
  await publishLegalRulesets(t);
  let now = new Date('2027-03-10T08:00:00.000Z');
  const { db } = t;
  const flagsOff = new Set<FlagKey>();
  const flagged: string[] = [];
  const avoirs = new Map<string, string[]>();
  const sales = { totals: NO_SALES, ranges: [] as [bigint, bigint][] };
  const sessions = new Map<string, TenantIdentity>();

  const follow = { settlementChanged: async () => undefined };
  const partners = createPartners({ CUSTOMER: follow, SUPPLIER: follow });
  const auditIsca = createAuditIsca({ db, own: { kind: 'CLOUD' } }).calls;
  const salesPort: Sales = {
    flagBouncedCheck: async (_tx, _v, { partnerId }) => void flagged.push(partnerId),
    totalsBetween: async (_tx, _ctx, r) => {
      sales.ranges.push([r.afterSequenceNo, r.throughSequenceNo]);
      return sales.totals;
    },
  };
  const treasury = createTreasury({
    db,
    partners,
    fiscalDz,
    auditIsca,
    sales: salesPort,
    purchases: {
      avoirsOf: async (_tx, id) => avoirs.get(id) ?? [],
      references: async (_tx, ids) => new Map(ids.map((id) => [id, `REF-${id.slice(-4)}`])),
    },
  });
  const snapshot = (tenantId: string): EntitlementSnapshot => ({
    tenantId,
    version: 1,
    revision: '1',
    lifecycle: 'ACTIVE',
    preset: null,
    modules: Object.fromEntries(
      MODULE_KEYS.map((k) => [k, true]),
    ) as EntitlementSnapshot['modules'],
    flags: Object.fromEntries(
      FLAG_KEYS.map((k) => [k, !flagsOff.has(k)]),
    ) as EntitlementSnapshot['flags'],
    quotas: Object.fromEntries(QUOTA_KEYS.map((k) => [k, null])) as EntitlementSnapshot['quotas'],
    resolvedAt: '2027-01-01T00:00:00Z',
  });
  const app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db,
    cache: createMemoryCache(() => now.getTime()),
    sessions: {
      readTenant: async (cookies) => sessions.get(cookies['__Host-zaki_session'] ?? '') ?? null,
      readPlatform: async () => null,
    },
    snapshots: { current: async (tenantId) => snapshot(tenantId) },
    modules: [treasury.module],
    clock: () => now,
  });

  async function company() {
    const tenant = await createTenant(t);
    const nodeId = await giveHomeNode(t, tenant);
    return { ...tenant, nodeId };
  }
  let current = await company();

  async function call<E extends Endpoint>(
    e: E,
    input: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown } = {},
    options: Options = {},
  ): Promise<Answer<z.output<E['response']>>> {
    const as = options.as ?? current;
    const denied = new Set<string>(options.without);
    const all = Object.keys(PERMISSIONS) as PermissionKey[];
    const session = randomUUID();
    sessions.set(session, {
      tenantId: as.tenantId,
      userId: as.userId,
      username: 'owner',
      sessionId: session,
      locale: 'fr',
      isTenantOwner: false,
      mustChangePassword: false,
      dossiers: new Map([[as.dossierId, new Set(all.filter((p) => !denied.has(p)))]]),
      defaultDossierId: as.dossierId,
      impersonation: null,
    });
    const response = await app.inject({
      method: e.method,
      url: e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? ''),
      ...(input.query ? { query: input.query } : {}),
      ...(input.body === undefined ? {} : { payload: input.body as object }),
      headers: {
        cookie: `__Host-zaki_session=${session}`,
        ...(options.approval ? { [HEADERS.approval]: options.approval } : {}),
        ...(e.idempotent ? { [HEADERS.idempotencyKey]: options.key ?? randomUUID() } : {}),
      },
    });
    const body = response.body === '' ? null : response.json();
    const failed = response.statusCode >= 400;
    return {
      status: response.statusCode,
      code: failed ? body.code : undefined,
      problem: failed ? body : {},
      body,
    };
  }
  /** The answer of a call that must succeed. */
  async function ok<E extends Endpoint>(...args: Parameters<typeof call<E>>) {
    const answer = await call(...args);
    if (answer.code) throw new Error(`${args[0].id}: ${JSON.stringify(answer.problem)}`);
    return answer.body;
  }

  /** Runs something in the company's own transaction, under the lock of its chain. */
  const validate = <T>(work: (tx: TenantTx, v: ValidationScope) => Promise<T>): Promise<T> => {
    const ctx = dossierContext(current, now, snapshot(current.tenantId));
    return db.withTenant(ctx, async (tx) => work(tx, await auditIsca.begin(tx, ctx)));
  };

  const partner = (role: 'CUSTOMER' | 'SUPPLIER', legalName = `SARL ${role}`) =>
    validate(async (tx, v) => (await partners.directory.create(tx, v, role, { legalName })).id);

  /** A debt with a document behind it, as sales or purchasing would post it. */
  async function invoice(
    side: 'CUSTOMER' | 'SUPPLIER',
    partnerId: string,
    amount: string,
    reference: string,
    dueDate = '2027-04-10',
  ) {
    const documentId = await newId(t);
    const owner = { id: documentId, tenant_id: current.tenantId, dossier_id: current.dossierId };
    const sold = side === 'CUSTOMER';
    await t.insert(sold ? 'sales_documents' : 'purchase_documents', {
      ...owner,
      issue_date: '2027-03-01',
      partner_id: partnerId,
      ...(sold
        ? { type: 'FACTURE', invoice_kind: 'STANDARD' }
        : { type: 'FACTURE_FOURNISSEUR', currency_code: 'DZD' }),
    });
    const { entryId } = await validate((tx, v) =>
      partners.ledger.post(tx, v, {
        partnerId,
        side,
        kind: 'FACTURE',
        amount: D(amount).toFixed(4),
        date: '2027-03-01',
        dueDate,
        reference,
        label: null,
        ...(sold ? { salesDocumentId: documentId } : { purchaseDocumentId: documentId }),
      }),
    );
    return { entryId, documentId };
  }

  const account = (kind: 'CASHBOX' | 'BANK' | 'CCP', code: string, openingBalance?: string) =>
    ok(api.treasuryAccounts.create, {
      body: { code, name: `Compte ${code}`, kind, ...(openingBalance ? { openingBalance } : {}) },
    });
  const balanceOf = async (id: string) =>
    (await ok(api.treasuryAccounts.get, { params: { id } })).balance;
  const openItems = (partnerId: string, side: 'CUSTOMER' | 'SUPPLIER' = 'CUSTOMER') =>
    ok(api.payments.openItems, { query: { partnerId, side } });
  /** `{ F1: '600.0000' }` */
  const owed = async (partnerId: string, side?: 'CUSTOMER' | 'SUPPLIER') =>
    Object.fromEntries((await openItems(partnerId, side)).items.map((i) => [i.reference, i.left]));
  const exposure = (partnerId: string) =>
    validate((tx, v) => partners.ledger.balance(tx, v, { partnerId, side: 'CUSTOMER' }));

  /** Replays the chain, then rebuilds every treasury record from its rows. */
  async function verifyBooks(): Promise<number> {
    const { tenantId } = current;
    const entries = await t.sql<Record<string, string> & { occurred_at: Date }>(
      `SELECT * FROM isca_chain_entries WHERE tenant_id = $1 ORDER BY sequence_no`,
      [tenantId],
    );
    const [first] = entries;
    if (!first) return 0;
    const chainId = first.chain_id ?? '';
    const chain = await t.sql<{ genesis_hash?: string }>(
      'SELECT * FROM isca_chains WHERE id = $1',
      [chainId],
    );
    const { dossierId, nodeId } = current;
    const genesis =
      chain[0]?.genesis_hash ?? chainGenesis({ tenantId, dossierId, nodeId, chainId } as never);
    const verifier = new ChainVerifier({ chainId, genesis });
    for (const e of entries) {
      const findings = verifier.check({
        sequenceNo: String(e.sequence_no),
        recordType: String(e.record_type).toLowerCase(),
        recordId: String(e.record_id),
        occurredAt: e.occurred_at.toISOString(),
        canonicalText: String(e.canonical_text),
        payloadHash: String(e.payload_hash),
        prevHash: String(e.prev_hash),
        recordHash: String(e.record_hash),
      });
      expect(findings).toEqual([]);
    }
    for (const serializer of treasury.serializers) {
      const mine = entries.filter((e) => e.record_type === serializer.type);
      const ids = mine.map((e) => String(e.record_id));
      const payloads = await db.withTenant(current, (tx) => serializer.payloads(tx, ids));
      for (const e of mine) {
        const payload = payloads.get(String(e.record_id));
        expect(payload && canonicalize(payload)).toBe(e.canonical_text);
      }
    }
    return entries.length;
  }

  return {
    t,
    db,
    app,
    partners,
    auditIsca,
    treasury,
    flagsOff,
    flagged,
    avoirs,
    sales,
    call,
    ok,
    validate,
    company,
    partner,
    invoice,
    account,
    balanceOf,
    openItems,
    owed,
    exposure,
    verifyBooks,
    /** A fresh customer, so tests do not see each other's books. */
    async reset(at = '2027-03-10T08:00:00.000Z') {
      now = new Date(at);
      flagsOff.clear();
      flagged.length = 0;
      sales.totals = NO_SALES;
      sales.ranges.length = 0;
      current = await company();
    },
    current: () => current,
    at(instant: string) {
      now = new Date(instant);
    },
    async close() {
      await app.close();
      await t.close();
    },
  };
}

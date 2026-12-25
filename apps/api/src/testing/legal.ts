import { rulesetHash } from '@zaki/fiscal-engine';
import type { EntitlementSnapshot } from '@zaki/contracts';
import { rulesetParts, toContent } from '../modules/fiscal-dz/rulesets.js';
import { fiscalDateOf, type DossierContext } from '../platform/kernel/index.js';
import type { TestDatabase } from './database.js';
import { newId, type TestTenant } from './fixtures.js';

/** Publishes the seeded drafts as they are, which only an accountant may do for real. */
export async function publishLegalRulesets(t: TestDatabase): Promise<void> {
  const drafts = await t.db.withPlatform((tx) =>
    tx.legalRuleset.findMany({ where: { status: 'DRAFT' }, include: rulesetParts }),
  );
  const day = (date: Date) => date.toISOString().slice(0, 10);
  for (const draft of drafts) {
    const header = {
      code: draft.code,
      version: draft.version,
      legalReference: draft.legalReference,
      effectiveFrom: day(draft.effectiveFrom),
      effectiveTo: draft.effectiveTo && day(draft.effectiveTo),
    };
    await t.sql(
      `UPDATE legal_rulesets SET status = 'PUBLISHED', published_at = now(), content_sha256 = $2
        WHERE id = $1`,
      [draft.id, rulesetHash(header, toContent(draft))],
    );
  }
}

/** Gives the company a machine that may validate its documents. Returns the node's id. */
export async function giveHomeNode(
  t: TestDatabase,
  tenant: Pick<TestTenant, 'tenantId' | 'dossierId'>,
  node: { kind?: 'CLOUD' | 'LOCAL_SERVER'; publicKeyPem?: string } = {},
): Promise<string> {
  const row = await t.insert('sync_nodes', {
    tenant_id: tenant.tenantId,
    id: await newId(t),
    code: 'HOME',
    name: 'Home',
    kind: node.kind ?? 'CLOUD',
    status: 'ACTIVE',
    public_key: node.publicKeyPem ?? 'test',
  });
  await t.sql('UPDATE dossiers SET home_node_id = $2 WHERE id = $1', [tenant.dossierId, row.id]);
  return String(row.id);
}

/** What `inDossier(ctx)` gives in a request. Pass a snapshot when the code reads rights. */
export function dossierContext(
  tenant: Pick<TestTenant, 'tenantId' | 'dossierId' | 'userId'>,
  now: Date,
  entitlements?: EntitlementSnapshot,
): DossierContext {
  return {
    tenantId: tenant.tenantId,
    dossierId: tenant.dossierId,
    userId: tenant.userId,
    requestId: 'test',
    now,
    fiscalDate: fiscalDateOf(now),
    entitlements: entitlements ?? ({} as EntitlementSnapshot),
  };
}

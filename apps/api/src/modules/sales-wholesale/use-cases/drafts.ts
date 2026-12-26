import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import { toDbDate } from '../domain/calendar.js';
import { newIds, requireDocument, takeDraft } from '../repository/documents.js';
import { requireClient } from '../repository/clients.js';
import { clearLines, type draftingUseCases, type DraftHeader } from './drafting.js';

interface EmptyDraft extends Pick<DraftHeader, 'partnerId' | 'issueDate' | 'invoiceKind'> {
  readonly type: DraftHeader['type'] | 'AVOIR';
  /** Left out: typed in the office. */
  readonly channel?: 'PORTAL';
  readonly periodStart?: string | null;
  readonly periodEnd?: string | null;
  readonly avoir?: {
    readonly correctsId: string;
    /** The commission goes back to whoever earned it. */
    readonly salesRepId: string | null;
    readonly avoirKind: 'FULL' | 'PARTIAL';
    readonly avoirReason: NonNullable<z.output<typeof api.avoirReason>>;
  };
}

/** The row that a draft's lines hang on. It has no number and may still disappear. */
export async function createEmptyDraft(
  tx: TenantTx,
  d: DossierContext,
  draft: EmptyDraft,
): Promise<string> {
  const [id] = await newIds(tx, 1);
  if (!id) throw new Error('uuidv7() returned nothing');
  await tx.salesDocument.create({
    data: {
      id,
      tenantId: d.tenantId,
      dossierId: d.dossierId,
      type: draft.type,
      ...(draft.channel && { channel: draft.channel }),
      invoiceKind: draft.invoiceKind,
      partnerId: draft.partnerId,
      issueDate: toDbDate(draft.issueDate),
      periodStart: draft.periodStart ? toDbDate(draft.periodStart) : null,
      periodEnd: draft.periodEnd ? toDbDate(draft.periodEnd) : null,
      ...draft.avoir,
      // Short enough to say on the phone. The end of the id is its random part.
      draftRef: `BR-${id.slice(-6).toUpperCase()}`,
      createdById: d.userId,
    },
  });
  return id;
}

export function draftUseCases(drafting: ReturnType<typeof draftingUseCases>) {
  return {
    async create(
      tx: TenantTx,
      d: DossierContext,
      { type, ...input }: z.output<typeof api.salesDocuments.create.body>,
    ): Promise<string> {
      await requireClient(tx, d.dossierId, input.clientId);
      const id = await createEmptyDraft(tx, d, {
        type,
        partnerId: input.clientId,
        issueDate: d.fiscalDate,
        invoiceKind: type === 'FACTURE' ? 'STANDARD' : null,
      });
      await drafting.compose(tx, d, id, type, input, null);
      return id;
    },

    async save(
      tx: TenantTx,
      d: DossierContext,
      id: string,
      { version, ...input }: z.output<typeof api.salesDocuments.save.body>,
    ): Promise<void> {
      await takeDraft(tx, d.dossierId, id, version);
      const before = await requireDocument(tx, d.dossierId, id);
      // Both follow other documents line by line. To change one, discard it and make it again.
      if (before.type === 'AVOIR' || before.invoiceKind === 'RECAPITULATIVE') {
        throw new AppError('resource.invalid_state', { params: { state: 'DERIVED' } });
      }
      await drafting.compose(tx, d, id, before.type, input, before);
    },

    /** It never had a number, so nothing is missing afterwards. */
    async discard(
      tx: TenantTx,
      d: DossierContext,
      id: string,
      input: { readonly version: number; readonly reason?: string | undefined },
    ): Promise<null> {
      await takeDraft(tx, d.dossierId, id, input.version);
      await clearLines(tx, id);
      await tx.salesDocument.updateMany({
        where: { id, dossierId: d.dossierId },
        data: { status: 'DISCARDED', discardedAt: d.now, discardReason: input.reason ?? null },
      });
      return null;
    },
  };
}

import { api, type BodyOf } from '@zaki/contracts';
import { recordAudit, type Database } from '../../platform/database/index.js';
import {
  AppError,
  inDossier,
  route,
  type ApiModule,
  type TenantContext,
} from '../../platform/kernel/index.js';
import type { Files } from '../../platform/storage/index.js';
export { companyPrintSource } from './print-source.js';
import { readCompany, type CompanyProfile } from './repository.js';
export { findCompany, readCompany } from './repository.js';

type Patch = BodyOf<typeof api.company.update>;

const invalid = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });

/** Text fields sent empty mean "remove it". */
const cleaned = (changes: Omit<Patch, 'version'>) =>
  Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, value === '' ? null : value]),
  );

export function createCompany({ db, files }: { db: Database; files: Files }): ApiModule {
  const update = (ctx: TenantContext, { version, ...body }: Patch): Promise<CompanyProfile> => {
    const { tenantId, dossierId } = inDossier(ctx);
    return db.withTenant(ctx, async (tx) => {
      const before = await readCompany(tx, { tenantId, dossierId });
      const changes = cleaned(body);
      const after = { ...before, ...changes };
      if ((after.blAuthorizationNo === null) !== (after.blAuthorizationDate === null)) {
        throw invalid(
          after.blAuthorizationNo === null ? 'blAuthorizationNo' : 'blAuthorizationDate',
          'required',
        );
      }
      if (after.blAuthorizationDate !== null && after.blAuthorizationDate > ctx.fiscalDate) {
        throw invalid('blAuthorizationDate', 'in_future');
      }
      if (after.logoFileId !== null && after.logoFileId !== before.logoFileId) {
        const logo = await tx.storedFile.findFirst({
          where: { tenantId, id: after.logoFileId, uploadedById: ctx.identity.userId },
        });
        if (!logo) throw invalid('logoFileId', 'unknown');
        if (!['image/png', 'image/jpeg'].includes(logo.mimeType)) {
          throw invalid('logoFileId', 'file_type');
        }
        if (logo.sizeBytes > api.LOGO_MAX_BYTES) throw invalid('logoFileId', 'file_too_big');
      }
      const { blAuthorizationDate, ...columns } = changes as Partial<CompanyProfile>;
      const { count } = await tx.dossier.updateMany({
        where: { tenantId, id: dossierId, version },
        data: {
          ...columns,
          ...(blAuthorizationDate === undefined
            ? {}
            : { blAuthorizationDate: blAuthorizationDate && new Date(blAuthorizationDate) }),
          version: { increment: 1 },
        } as Parameters<typeof tx.dossier.updateMany>[0]['data'],
      });
      if (count === 0) throw new AppError('resource.version_conflict');
      const previous = Object.fromEntries(
        Object.keys(changes).map((key) => [key, before[key as keyof CompanyProfile] as string]),
      );
      await recordAudit(tx, ctx, {
        action: 'company.dossier.updated',
        entityType: 'dossier',
        entityId: dossierId,
        before: previous,
        after: changes as typeof previous,
      });
      return readCompany(tx, { tenantId, dossierId });
    });
  };

  return {
    name: 'company',
    routes: [
      route(api.company.read, (_, ctx) =>
        db.withTenant(ctx, (tx) => readCompany(tx, inDossier(ctx))),
      ),
      route(api.company.update, ({ body }, ctx) => update(ctx, body)),
      route(api.company.logo, (_, ctx) =>
        db.withTenant(ctx, async (tx) => {
          const { logoFileId } = await readCompany(tx, inDossier(ctx));
          if (logoFileId === null) throw new AppError('resource.not_found');
          return files.read(tx, ctx.tenantId, logoFileId);
        }),
      ),
    ],
  };
}

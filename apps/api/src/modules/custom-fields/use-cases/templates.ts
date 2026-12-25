import { PAPERS_OF_KIND, type api, type BodyOf, type ResponseOf } from '@zaki/contracts';
import { renderDocument } from '@zaki/print';
import {
  checkTemplate,
  previewSample,
  starterTemplate,
  templateFields,
  type CustomKey,
} from '@zaki/print/check';
import type { z } from 'zod';
import { recordAudit, type Database, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { activeFields, clearDefault, listTemplates, readTemplate } from '../repository.js';

type Contract = typeof api.printTemplates;
type Detail = z.input<Contract['get']['response']>;
type Kind = Detail['kind'];
type PaperName = Detail['paper'];
type Source = { readonly html: string; readonly css: string };

function supported(kind: Kind, paper: PaperName) {
  if (!PAPERS_OF_KIND[kind].includes(paper)) {
    throw new AppError('request.invalid', { fields: [{ path: 'paper', code: 'unsupported' }] });
  }
}

const customKeys = async (tx: TenantTx, tenantId: string): Promise<CustomKey[]> =>
  [
    ...(await activeFields(tx, tenantId, 'SALES_DOCUMENT')),
    ...(await activeFields(tx, tenantId, 'PARTNER')),
  ]
    .filter((field) => field.showOnPrint)
    .map(({ key, labelFr, labelAr }) => ({ key, labelFr, labelAr }));

type Row = Awaited<ReturnType<typeof listTemplates>>[number];
const summary = (row: Omit<Row, 'printTemplateVersions'>, versionNo: number) => ({
  id: row.id,
  kind: row.kind as Kind,
  paper: row.paper,
  name: row.name,
  dossierId: row.scopeDossierId,
  isDefault: row.isDefault,
  versionNo,
  updatedAt: row.updatedAt.toISOString(),
  version: row.version,
});

async function detail(tx: TenantTx, ctx: TenantContext, id: string): Promise<Detail> {
  const { row, published } = await readTemplate(tx, inDossier(ctx), id);
  return { ...summary(row, published.versionNo), html: published.html, css: published.css };
}

async function mustPass(tx: TenantTx, tenantId: string, kind: Kind, source: Source) {
  const { issues } = checkTemplate(kind, source, await customKeys(tx, tenantId));
  if (issues.length) {
    throw new AppError('printing.template_rejected', { params: { issues: issues.length } });
  }
}

export function createTemplateUseCases({ db, fontCss }: { db: Database; fontCss: () => string }) {
  return {
    list: (ctx: TenantContext) =>
      db.withTenant(ctx, async (tx) => {
        const rows = await listTemplates(tx, inDossier(ctx));
        return {
          items: rows.map((row) => summary(row, row.printTemplateVersions[0]?.versionNo ?? 0)),
        };
      }),

    get: (ctx: TenantContext, id: string) => db.withTenant(ctx, (tx) => detail(tx, ctx, id)),

    async starter(ctx: TenantContext, { kind, paper }: { kind: Kind; paper: PaperName }) {
      supported(kind, paper);
      const keys = await db.withTenant(ctx, (tx) => customKeys(tx, ctx.tenantId));
      return { ...starterTemplate(kind, paper), fields: templateFields(kind, keys) };
    },

    async preview(
      ctx: TenantContext,
      {
        kind,
        paper,
        locale,
        html,
        css,
      }: Source & { kind: Kind; paper: PaperName; locale: 'fr' | 'ar' },
    ): Promise<ResponseOf<Contract['preview']>> {
      supported(kind, paper);
      const keys = await db.withTenant(ctx, (tx) => customKeys(tx, ctx.tenantId));
      const { template, issues } = checkTemplate(kind, { html, css }, keys);
      if (!template) return { page: null, issues: [...issues] };
      const page = renderDocument(previewSample(kind, keys), {
        locale,
        paper,
        template,
        fontCss: fontCss(),
      });
      return { page: page.html, issues: [] };
    },

    async create(
      tx: TenantTx,
      ctx: TenantContext,
      { kind, paper, name, isDefault, isShared, html, css }: z.output<Contract['create']['body']>,
    ) {
      supported(kind, paper);
      const { tenantId, dossierId } = inDossier(ctx);
      await mustPass(tx, tenantId, kind, { html, css });
      const scope = { tenantId, scopeDossierId: isShared ? null : dossierId, kind, paper };
      if (isDefault) await clearDefault(tx, scope);
      const { id } = await tx.printTemplate.create({ data: { ...scope, name, isDefault } });
      await tx.printTemplateVersion.create({
        data: {
          tenantId,
          templateId: id,
          versionNo: 1,
          html,
          css,
          publishedById: ctx.identity.userId,
        },
      });
      await recordAudit(tx, ctx, {
        action: 'printing.template.created',
        entityType: 'print_template',
        entityId: id,
        after: { kind, paper, name, isDefault, isShared },
      });
      return detail(tx, ctx, id);
    },

    async publish(
      tx: TenantTx,
      ctx: TenantContext,
      id: string,
      { html, css, version }: BodyOf<Contract['publish']>,
    ) {
      const { row, published } = await readTemplate(tx, inDossier(ctx), id);
      await mustPass(tx, ctx.tenantId, row.kind as Kind, { html, css });
      // Before the insert: whoever loses the race must not take the version number.
      await bump(tx, ctx, id, version, {});
      const versionNo = published.versionNo + 1;
      await tx.printTemplateVersion.create({
        data: {
          tenantId: ctx.tenantId,
          templateId: id,
          versionNo,
          html,
          css,
          publishedById: ctx.identity.userId,
        },
      });
      await recordAudit(tx, ctx, {
        action: 'printing.template.published',
        entityType: 'print_template',
        entityId: id,
        after: { versionNo },
      });
      return detail(tx, ctx, id);
    },

    update: (
      ctx: TenantContext,
      id: string,
      { version, name, isDefault }: BodyOf<Contract['update']>,
    ) =>
      db.withTenant(ctx, async (tx) => {
        const { row } = await readTemplate(tx, inDossier(ctx), id);
        const after = { name: name ?? row.name, isDefault: isDefault ?? row.isDefault };
        const { tenantId, scopeDossierId, paper } = row;
        await bump(tx, ctx, id, version, { name: after.name });
        if (after.isDefault && !row.isDefault) {
          await clearDefault(tx, { tenantId, scopeDossierId, kind: row.kind as Kind, paper });
        }
        await tx.printTemplate.updateMany({
          where: { tenantId, id },
          data: { isDefault: after.isDefault },
        });
        await recordAudit(tx, ctx, {
          action: 'printing.template.updated',
          entityType: 'print_template',
          entityId: id,
          before: { name: row.name, isDefault: row.isDefault },
          after,
        });
        return detail(tx, ctx, id);
      }),

    archive: (ctx: TenantContext, id: string, version: number) =>
      db.withTenant(ctx, async (tx) => {
        await readTemplate(tx, inDossier(ctx), id);
        await bump(tx, ctx, id, version, { archivedAt: ctx.now, isDefault: false });
        await recordAudit(tx, ctx, {
          action: 'printing.template.archived',
          entityType: 'print_template',
          entityId: id,
        });
        return null;
      }),
  };
}

async function bump(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  version: number,
  data: { name?: string; archivedAt?: Date; isDefault?: boolean },
) {
  const { count } = await tx.printTemplate.updateMany({
    where: { tenantId: ctx.tenantId, id, version, archivedAt: null },
    data: { ...data, version: { increment: 1 } },
  });
  if (count === 0) throw new AppError('resource.version_conflict');
}

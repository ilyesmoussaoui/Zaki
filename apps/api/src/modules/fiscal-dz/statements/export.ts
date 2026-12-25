import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import {
  buildXlsx,
  XLSX_TYPE,
  type Cell,
  type Column,
  type Sheet,
} from '../../../platform/archive/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { letterhead } from '../g50/views.js';
import type { Deps } from '../ports.js';
import type { CheckedRow } from './rows.js';
import { statementOf, type Statement, type Target } from './statement.js';

const text = (header: string, width: number): Column => ({ header, width, type: 'text' });
const amount = (header: string): Column => ({ header, width: 20, type: 'amount' });

/** The seven columns of art. 183 ter CIDTA, in their order. */
const ANNUAL: { columns: Column[]; cells: (r: CheckedRow) => Cell[]; before: number } = {
  columns: [
    text('Nom et prénom ou raison sociale', 42),
    text('NIF', 24),
    text('N° RC', 22),
    text("Article d'imposition", 20),
    text('Adresse précise', 50),
    amount('Montant des ventes HT'),
    amount('TVA facturée'),
  ],
  cells: (r) => [r.name, r.nif, r.rc, r.ai, r.address, r.ht, r.tva],
  before: 4,
};
const CLIENTS: typeof ANNUAL = {
  columns: [
    text('NIF', 24),
    text('Nom et prénom ou raison sociale', 42),
    text('Adresse', 50),
    text('N° RC', 22),
    text("Article d'imposition", 20),
    text("N° d'enregistrement DGI", 24),
    { header: 'Date facture', width: 13, type: 'date' },
    text('N° facture', 22),
    amount('Montant HT'),
    amount('TVA'),
  ],
  cells: (r) => [
    r.nif,
    r.name,
    r.address,
    r.rc,
    r.ai,
    r.dgiRegistrationNo,
    r.documentDate,
    r.documentNumber,
    r.ht,
    r.tva,
  ],
  before: 7,
};
const SUPPLIERS: typeof ANNUAL = {
  columns: [
    text('NIF', 24),
    text('Fournisseur', 42),
    text('Adresse', 50),
    text('N° RC', 22),
    { header: 'Date facture', width: 13, type: 'date' },
    text('N° facture', 22),
    amount('Montant HT'),
    amount('TVA déduite'),
  ],
  cells: (r) => [r.nif, r.name, r.address, r.rc, r.documentDate, r.documentNumber, r.ht, r.tva],
  before: 5,
};
const LAYOUTS = {
  CLIENT_ANNUAL_ETAT_104: {
    layout: ANNUAL,
    title: 'État 104, état détaillé des clients',
    file: 'Etat-104',
  },
  CLIENT_MONTHLY: { layout: CLIENTS, title: 'État mensuel des clients', file: 'Etat-clients' },
  SUPPLIER_MONTHLY: {
    layout: SUPPLIERS,
    title: 'État des fournisseurs',
    file: 'Etat-fournisseurs',
  },
} as const;

/** A period that is not over may be exported to look at it. Wrong identities may not. */
const NOT_OVER = new Set(['YEAR_NOT_OVER', 'MONTH_NOT_OVER']);

export function statementSheet(s: Statement, letterheadLines: readonly string[]): Sheet {
  const { layout, title } = LAYOUTS[s.target.kind];
  const isFiled = s.row?.status === 'FILED';
  const period = s.target.month === 0 ? String(s.target.year) : s.from.slice(0, 7);
  return {
    name: period,
    title: [...letterheadLines, `${title}, ${period}${isFiled ? '' : '   PROVISOIRE, non déposé'}`],
    columns: layout.columns,
    rows: s.rows.map(layout.cells),
    totals: ['Total', ...Array.from({ length: layout.before }, () => null), s.totalHt, s.totalTva],
  };
}

export const statementFileName = (target: Target, from: string) =>
  `${LAYOUTS[target.kind].file}-${target.month === 0 ? target.year : from.slice(0, 7)}`;

export function exportStatement(
  deps: Deps,
  ctx: TenantContext,
  target: Target,
): Promise<z.input<typeof api.etat104.export.response>> {
  return deps.db.withTenant(ctx, async (tx) => {
    const s = await statementOf(deps, tx, ctx, target);
    const blocking = s.checks.filter((c) => c.severity === 'BLOCKER' && !NOT_OVER.has(c.code));
    if (blocking.length > 0) {
      throw new AppError('fiscal.checks_blocking', {
        params: { checks: blocking.map((c) => c.code).join(',') },
      });
    }
    const sheet = statementSheet(s, await letterhead(tx, inDossier(ctx).dossierId));
    return {
      name: `${statementFileName(target, s.from)}.xlsx`,
      mimeType: XLSX_TYPE,
      // The date inside the file decides whether two exports are the same file.
      bytes: buildXlsx([sheet], s.row?.status === 'FILED' ? s.row.updatedAt : ctx.now),
    };
  });
}

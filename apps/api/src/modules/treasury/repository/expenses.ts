import type { api } from '@zaki/contracts';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import { userNames } from '../../auth-rbac/index.js';
import type { Partners } from '../../partners/index.js';
import { notFound } from '../failures.js';
import { byDate, isoDate, money, moneyMode, page, toDbDate } from './convert.js';

type CategoryRow = Prisma.ExpenseCategoryGetPayload<object>;
export const presentCategory = (row: CategoryRow): z.input<typeof api.expenseCategory> => ({
  id: row.id,
  code: row.code,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  parentId: row.parentId,
  glAccountCode: row.glAccountCode,
  archived: row.archivedAt !== null,
});

export async function listCategories(tx: TenantTx, archived: boolean | undefined) {
  const rows = await tx.expenseCategory.findMany({
    where: archived === undefined ? {} : { archivedAt: archived ? { not: null } : null },
    orderBy: { code: 'asc' },
  });
  return { items: rows.map(presentCategory) };
}

const shown = {
  category: true,
  payments: {
    include: {
      account: { select: { name: true } },
      treasuryTransactions: { where: { kind: 'REVERSAL' }, select: { id: true } },
    },
  },
} satisfies Prisma.ExpenseInclude;
type Shown = Prisma.ExpenseGetPayload<{ include: typeof shown }>;

async function present(
  tx: TenantTx,
  partners: Partners,
  rows: readonly Shown[],
): Promise<z.input<typeof api.expense>[]> {
  const ids = [...new Set(rows.flatMap((r) => r.partnerId ?? []))];
  const people = new Map((await partners.summaries(tx, ids)).map((p) => [p.id, p]));
  const users = await userNames(
    tx,
    rows.map((r) => r.createdById),
  );
  return rows.map((row) => {
    const [payment] = row.payments;
    if (!payment) throw new Error(`Expense ${row.id} has no payment`);
    const { id, code, nameFr, nameAr } = row.category;
    return {
      id: row.id,
      date: isoDate(row.expenseDate),
      category: { id, code, nameFr, nameAr },
      partner: people.get(row.partnerId ?? '') ?? null,
      label: row.label,
      amountHt: money(row.amountHt),
      tvaCode: row.tvaCode,
      tvaAmount: money(row.tvaAmount),
      tvaDeductible: row.isTvaDeductible,
      amountTtc: money(row.amountTtc),
      receiptFileId: row.receiptFileId,
      payment: {
        id: payment.id,
        number: payment.number ?? '',
        accountId: payment.accountId,
        accountName: payment.account.name,
        mode: moneyMode(payment.mode),
        reference: payment.reference,
        reversed: payment.treasuryTransactions.length > 0,
      },
      createdBy: users.get(row.createdById ?? '') ?? null,
    };
  });
}

export async function readExpense(
  tx: TenantTx,
  ctx: DossierContext,
  partners: Partners,
  id: string,
) {
  const row = await tx.expense.findFirst({
    where: { id, dossierId: ctx.dossierId, status: 'VALIDATED' },
    include: shown,
  });
  const [view] = row ? await present(tx, partners, [row]) : [];
  if (!view) throw notFound();
  return view;
}

const cursorKey = z.object({ d: z.iso.date(), id: z.uuid() });

export async function listExpenses(
  tx: TenantTx,
  ctx: DossierContext,
  partners: Partners,
  f: z.output<typeof api.expenses.list.query>,
) {
  const after = f.cursor && decodeCursor(cursorKey, f.cursor);
  const rows = await tx.expense.findMany({
    where: {
      dossierId: ctx.dossierId,
      status: 'VALIDATED',
      ...(f.categoryId ? { categoryId: f.categoryId } : {}),
      ...(f.accountId ? { payments: { some: { accountId: f.accountId } } } : {}),
      ...(f.q ? { label: { contains: f.q, mode: 'insensitive' } } : {}),
      expenseDate: byDate(f.from, f.to) ?? {},
      ...(after
        ? {
            OR: [
              { expenseDate: { lt: toDbDate(after.d) } },
              { expenseDate: toDbDate(after.d), id: { lt: after.id } },
            ],
          }
        : {}),
    },
    include: shown,
    orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
    take: f.limit + 1,
  });
  const { items, nextCursor } = page(rows, f.limit, (r) =>
    encodeCursor({ d: isoDate(r.expenseDate), id: r.id }),
  );
  return { items: await present(tx, partners, items), nextCursor };
}

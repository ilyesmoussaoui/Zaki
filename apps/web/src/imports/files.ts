import type { Tone } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { add, multiply, quotient, round, sum } from '../decimal.js';

export type ImportFile = api.ImportFile;
export type ImportStatus = api.ImportStatus;
export type ImportInvoice = api.ImportInvoice;
export type ChargePaper = api.ImportChargeDocument;
export type ChargeKind = api.ImportChargeKind;
export type AllocationKey = api.AllocationKey;

export const FILES = '/import/files';
export const fileHref = (id: string): string => `${FILES}/${id}`;

/** Back to the file a paper belongs to. */
export function useBackTo(file: Pick<ImportFile, 'id'>): () => void {
  const [, navigate] = useLocation();
  return () => {
    navigate(fileHref(file.id));
  };
}

export const STATUS_TONE: Record<ImportStatus, Tone> = {
  OPEN: 'mute',
  IN_TRANSIT: 'sel',
  CUSTOMS: 'warn',
  RECEIVED: 'sel',
  COSTED: 'sel',
  CLOSED: 'ok',
  CANCELLED: 'bad',
};
/** Goods and prices may still change. */
export const isBefore = ({ status }: Pick<ImportFile, 'status'>): boolean =>
  status === 'OPEN' || status === 'IN_TRANSIT' || status === 'CUSTOMS';
export const inWork = ({ status }: Pick<ImportFile, 'status'>): boolean =>
  status !== 'CLOSED' && status !== 'CANCELLED';

export const INCOTERMS = [
  ...(['EXW', 'FCA', 'FAS', 'FOB'] as const),
  ...(['CFR', 'CIF', 'CPT', 'CIP'] as const),
  ...(['DAP', 'DPU', 'DDP'] as const),
] satisfies api.ImportFile['incoterm'][];

/** What the buyer pays beside the price, by the terms of the sale. */
const PAID_APART: Partial<Record<ImportFile['incoterm'], readonly string[]>> = {
  EXW: ['FREIGHT', 'INSURANCE'],
  FCA: ['FREIGHT', 'INSURANCE'],
  FAS: ['FREIGHT', 'INSURANCE'],
  FOB: ['FREIGHT', 'INSURANCE'],
  CFR: ['INSURANCE'],
  CPT: ['INSURANCE'],
};
/**
 * What customs should take as the value of the goods: the price, freight and insurance up to the
 * border, at its own rate. A proposal: the declaration decides. Null until that rate is known.
 */
export function customsValue(file: ImportFile): string | null {
  const { customsRate } = file;
  if (customsRate === null || file.invoices.length === 0) return null;
  const apart = PAID_APART[file.incoterm] ?? [];
  const carriage = file.chargeDocuments
    .filter((paper) => paper.kind === 'SUPPLIER' && paper.status !== 'CANCELLED')
    .flatMap((paper) =>
      paper.charges
        .filter((charge) => apart.includes(charge.kind))
        .map((charge) =>
          paper.currencyCode === file.currencyCode
            ? inDinars(charge.amountForeign, customsRate)
            : charge.amountDzd,
        ),
    );
  return add(inDinars(file.goodsForeign, customsRate), sum(carriage));
}

/** After any change to a file: its own page has the answer, the lists ask again. */
export function useKeepFile(): (file: ImportFile, touched?: 'stock' | 'debts') => void {
  const cache = useQueryClient();
  return (file, touched) => {
    cache.setQueryData(keyOf(api.importFiles.get, { params: { id: file.id } }), file);
    const others = [
      api.importFiles.list,
      api.landedCosts.list,
      api.exchangeRates.list,
      ...(touched === undefined
        ? []
        : [
            ...[api.purchaseDocuments.list, api.purchaseDocuments.get, api.suppliers.list],
            ...[api.suppliers.get, api.suppliers.statement],
          ]),
      ...(touched === 'stock' ? [api.products.search, api.stock.levels, api.stock.movements] : []),
    ];
    for (const endpoint of others) {
      void cache.invalidateQueries({ queryKey: keyOf(endpoint) });
    }
  };
}

const SCALE = 10n ** 8n;
/** Dinars for an amount in another currency. Rates keep eight decimals, amounts four. */
export function inDinars(amount: string, rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.');
  const factor = BigInt(whole) * SCALE + BigInt(fraction.slice(0, 8).padEnd(8, '0'));
  // The amount times each half of the rate, so that the shared four-decimal product is enough.
  const units = (factor / SCALE).toString();
  const rest = multiply(amount, (factor % SCALE).toString());
  return round(add(multiply(amount, units), quotient(rest, SCALE.toString())), 2);
}
/** A rate as typed: a comma, up to eight decimals. Null while it is not one. */
export function rateOf(typed: string): string | null {
  const text = typed.replace(/\s/g, '').replace(',', '.');
  return /^(?=.*[1-9])\d{1,10}(\.\d{1,8})?$/.test(text) ? text : null;
}

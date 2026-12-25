import { allows, DateText, Figure, type EntryColumn } from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatDate, parseDateInput } from '@zaki/i18n';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { call } from '../api.js';
import { useSession } from '../session.js';
import { useT } from './messages.js';

/** What the lines of a purchase and of a stock correction say about the lot of their goods. */
export interface LotFields {
  /** Absent when the company does not follow lots; null until someone types them. */
  readonly lotNumber?: string | null | undefined;
  readonly productionDate?: string | null | undefined;
  readonly expiryDate?: string | null | undefined;
}
/** Ready to be typed. */
export const NO_LOT = { lotNumber: null, productionDate: null, expiryDate: null };
const LONGEST = 80;

export const useFollowsLots = (): boolean => allows({ module: 'batch_fefo' }, useSession().access);

/** The lot with exactly this number, so its dates need not be typed twice. */
export function useKnownLot() {
  const cache = useQueryClient();
  const { can } = useSession();
  return async (productId: string, lotNumber: string): Promise<Api.Lot | undefined> => {
    if (!can(api.lots.list)) return undefined;
    const input = { query: { productId, q: lotNumber, show: 'all' as const } };
    const { items } = await cache.fetchQuery({
      queryKey: keyOf(api.lots.list, input),
      queryFn: () => call(api.lots.list, input),
    });
    return items.find((item) => item.lotNumber === lotNumber);
  };
}

/** Number and expiry date, typed in the line. Without `edit` they are only read. */
export function useLotColumns<Row extends LotFields>(edit?: {
  nameOf: (row: Row) => string;
  /** Whether goods of this line follow lots. */
  enabled: (row: Row) => boolean;
  /** Goods going out: their lot has its date already. */
  dated?: (row: Row) => boolean;
  onLot: (row: Row, lotNumber: string | null) => void;
  onExpiry: (row: Row, expiryDate: string | null) => void;
}): EntryColumn<Row>[] {
  const t = useT();
  if (!useFollowsLots()) return [];
  return [
    {
      key: 'lot',
      header: t('line.lot'),
      share: 1.2,
      cell: (row) => row.lotNumber && <Figure>{row.lotNumber}</Figure>,
      ...(edit
        ? {
            edit: {
              label: (row: Row) => t('line.lotOf', { product: edit.nameOf(row) }),
              value: (row: Row) => row.lotNumber ?? '',
              commit: (row: Row, typed: string) => {
                const lotNumber = typed.trim().toUpperCase() || null;
                if (lotNumber !== null && lotNumber.length > LONGEST) return false;
                if (lotNumber !== (row.lotNumber ?? null)) edit.onLot(row, lotNumber);
                return true;
              },
              enabled: edit.enabled,
            },
          }
        : {}),
    },
    {
      key: 'expiry',
      header: t('line.expiry'),
      share: 1.55,
      cell: (row) => row.expiryDate && <DateText value={row.expiryDate} />,
      ...(edit
        ? {
            edit: {
              label: (row: Row) => t('line.expiryOf', { product: edit.nameOf(row) }),
              value: (row: Row) => (row.expiryDate ? formatDate(row.expiryDate) : ''),
              commit: (row: Row, typed: string) => {
                const text = typed.trim();
                const expiryDate = parseDateInput(text, algiersDate(new Date()));
                if (text !== '' && expiryDate === null) return false;
                // Goods cannot expire before they were made.
                if (expiryDate && row.productionDate && expiryDate < row.productionDate) {
                  return false;
                }
                if (expiryDate !== (row.expiryDate ?? null)) edit.onExpiry(row, expiryDate);
                return true;
              },
              numeric: true,
              enabled: (row: Row) => edit.enabled(row) && (edit.dated?.(row) ?? true),
            },
          }
        : {}),
    },
  ];
}

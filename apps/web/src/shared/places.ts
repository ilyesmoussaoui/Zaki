import type { api as Api } from '@zaki/contracts';
import { api } from '@zaki/contracts';
import { allows } from '@zaki/ui';
import { useApi } from '../api.js';
import { useSession } from '../session.js';

/** Where money of each kind is kept. */

export type Method = Api.PaymentMethod;

/** One cashbox, one bank account, or the drawer of cheques. */
export interface Place {
  readonly id: string;
  readonly kind: Api.TreasuryAccount['kind'];
  /** The drawer itself has no id to send: the server opens it with the first cheque. */
  readonly drawer: boolean;
  readonly name: string;
  readonly nameAr: string | null;
  readonly balance: string;
}
const DRAWER: Place = {
  id: 'drawer',
  kind: 'CHECK_PORTFOLIO',
  drawer: true,
  name: 'Portefeuille',
  nameAr: 'الحافظة',
  balance: '0',
};

const isPaper = (method: Method) => method === 'CHECK' || method === 'DRAFT';

export function usePlaces({ enabled = true }: { enabled?: boolean } = {}) {
  const { access, can } = useSession();
  const accounts = useApi(
    api.treasuryAccounts.list,
    { query: {} },
    { enabled: enabled && can(api.treasuryAccounts.list) },
  );
  const open = accounts.data?.items.filter(({ archived }) => !archived) ?? [];
  const followsCheques = allows({ flag: 'enable_check_portfolio' }, access);
  const places = (kinds: readonly Place['kind'][]): Place[] =>
    kinds.flatMap((kind) =>
      open.filter((item) => item.kind === kind).map((item) => ({ ...item, drawer: false })),
    );
  return {
    ready: accounts.data !== undefined,
    accounts: open,
    followsCheques,
    /** The usual one first. `incoming` money on paper goes to the drawer until it is banked. */
    placesFor: (method: Method, { incoming = true }: { incoming?: boolean } = {}): Place[] =>
      method === 'CASH'
        ? places(['CASHBOX'])
        : [
            ...(incoming && followsCheques && isPaper(method) ? [DRAWER] : []),
            ...places(['BANK', 'CCP']),
          ],
  };
}
export type Places = ReturnType<typeof usePlaces>;

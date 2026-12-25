import type { api } from '@zaki/contracts';
import {
  add,
  isNegative,
  isPositive,
  isZero,
  multiply,
  negate,
  quotient,
  round,
  sum,
} from '../src/decimal.js';
import { found, uuid } from './kit.js';
import { day, PRODUCTS, TODAY } from './world.js';

/** Crates of the sample company: their kinds, which carton uses which, and every movement. */

const kind = (
  code: string,
  nameFr: string,
  nameAr: string,
  depositAmount: string,
): api.Returnable => ({
  id: uuid(),
  code,
  nameFr,
  nameAr,
  depositAmount,
  isArchived: false,
  version: 1,
});
const CRATE = kind('CASIER', 'Casier plastique', 'صندوق بلاستيكي', '150');
const PALLET = kind('PALETTE', 'Palette bois', 'منصة خشبية', '1200');
const COOLER = kind('BAC', 'Bac isotherme', 'حاوية عازلة', '2500');
export const RETURNABLES: api.Returnable[] = [CRATE, PALLET, COOLER];
export const kindOf = (id: string) => found(RETURNABLES.find((item) => item.id === id));

export interface CrateLink {
  packagingId: string;
  returnableId: string;
  quantity: string;
}
export const LINKS = new Map<string, CrateLink[]>();
const link = (sku: string, level: api.PackagingLevel, { id }: api.Returnable) => {
  const product = found(PRODUCTS.find((item) => item.sku === sku));
  const pack = found(product.packagings.find((item) => item.level === level));
  LINKS.set(product.id, [{ packagingId: pack.id, returnableId: id, quantity: '1' }]);
};
link('JUS-1000', 'INNER', CRATE);
link('EAU-1500', 'PALLET', PALLET);

const ceil = (figure: string) => {
  const [whole = '0', part = ''] = figure.split('.');
  return /[1-9]/.test(part) ? add(whole, '1') : whole;
};
type Chosen = { returnableId: string; quantity: string; unitDeposit?: string | undefined };
/** What was typed, or else what the cartons call for. */
export function depositsFor(
  lines: readonly { packagingId?: string | null | undefined; quantity: string }[],
  chosen?: readonly Chosen[],
): api.DocumentDeposit[] {
  const wanted = new Map<string, Chosen>();
  for (const item of chosen ?? []) wanted.set(item.returnableId, item);
  if (!chosen) {
    for (const line of lines) {
      for (const rule of [...LINKS.values()].flat()) {
        if (rule.packagingId !== line.packagingId) continue;
        const before = wanted.get(rule.returnableId)?.quantity ?? '0';
        const quantity = add(before, ceil(multiply(line.quantity, rule.quantity)));
        wanted.set(rule.returnableId, { returnableId: rule.returnableId, quantity });
      }
    }
  }
  return [...wanted.values()]
    .filter(({ quantity }) => isPositive(quantity))
    .map(({ returnableId, quantity, unitDeposit }) => {
      const { code, nameFr, nameAr, depositAmount } = kindOf(returnableId);
      const unit = unitDeposit ?? depositAmount;
      const amount = round(multiply(quantity, unit), 2);
      return { returnableId, code, nameFr, nameAr, quantity, unitDeposit: unit, amount };
    });
}

interface Partner {
  id: string;
  legalName: string;
}
export const MOVES: api.DepositMovement[] = [];
export function moveCrates(
  partner: Partner,
  { id, code, nameFr, nameAr, depositAmount }: api.Returnable,
  flow: api.DepositMovement['flow'],
  quantity: string,
  extra: Partial<api.DepositMovement> = {},
): api.DepositMovement {
  const unitDeposit = extra.unitDeposit ?? depositAmount;
  const movement: api.DepositMovement = {
    id: uuid(),
    partnerId: partner.id,
    partnerName: partner.legalName,
    returnableId: id,
    code,
    nameFr,
    nameAr,
    flow,
    quantity,
    unitDeposit,
    amount: round(multiply(quantity, unitDeposit), 2),
    date: TODAY,
    reference: null,
    salesDocumentId: null,
    purchaseDocumentId: null,
    note: null,
    reversesId: null,
    reversedById: null,
    createdBy: 'Karim Benali',
    createdAt: new Date().toISOString(),
    ...extra,
  };
  MOVES.unshift(movement);
  return movement;
}

export const heldBy = (partnerId: string): api.PartnerDeposits['items'] =>
  RETURNABLES.map(({ id, code, nameFr, nameAr }) => {
    const mine = MOVES.filter((item) => item.partnerId === partnerId && item.returnableId === id);
    return {
      returnableId: id,
      code,
      nameFr,
      nameAr,
      quantity: sum(mine.map(({ quantity }) => quantity)),
      amount: sum(mine.map(({ amount }) => amount)),
    };
  }).filter(({ quantity }) => !isZero(quantity));
/** The average deposit of what is held: what a return gives back. */
export const averageOf = (partnerId: string, returnableId: string): string => {
  const held = heldBy(partnerId).find((item) => item.returnableId === returnableId);
  return held ? quotient(held.amount, held.quantity) : '0';
};

const YEAR = TODAY.slice(0, 4);
export function seedCrates(clients: readonly Partner[], suppliers: readonly Partner[]) {
  if (MOVES.length > 0) return;
  const past: [
    Partner | undefined,
    api.Returnable,
    api.DepositMovement['flow'],
    string,
    number,
    string | null,
  ][] = [
    [clients[1], CRATE, 'ADJUSTMENT', '60', -92, null],
    [suppliers[1], PALLET, 'IN_FROM_PARTNER', '-24', -30, `BR-${YEAR}-000188`],
    [suppliers[1], CRATE, 'IN_FROM_PARTNER', '-300', -30, `BR-${YEAR}-000188`],
    [clients[0], CRATE, 'OUT_TO_PARTNER', '48', -21, `BL-${YEAR}-003201`],
    [clients[3], PALLET, 'OUT_TO_PARTNER', '6', -19, `BL-${YEAR}-003219`],
    [clients[1], CRATE, 'OUT_TO_PARTNER', '120', -14, `BL-${YEAR}-003264`],
    [clients[5], CRATE, 'OUT_TO_PARTNER', '18', -12, `BL-${YEAR}-003277`],
    [suppliers[1], CRATE, 'RETURNED_TO_PARTNER', '140', -9, null],
    [clients[1], CRATE, 'RETURNED_BY_PARTNER', '-72', -7, null],
    [clients[3], CRATE, 'OUT_TO_PARTNER', '96', -5, `FA-${YEAR}-000398`],
    [clients[0], CRATE, 'LOSS_CHARGED', '-3', -4, null],
    [clients[2], COOLER, 'OUT_TO_PARTNER', '2', -3, `BL-${YEAR}-003342`],
    [clients[0], CRATE, 'RETURNED_BY_PARTNER', '-20', -1, null],
  ];
  const notes: Partial<Record<api.DepositMovement['flow'], string>> = {
    ADJUSTMENT: 'Solde au démarrage',
    LOSS_CHARGED: 'Trois casiers cassés',
  };
  for (const [partner, crate, flow, quantity, days, reference] of past) {
    if (!partner) continue;
    const document = reference === null ? null : uuid();
    const isPurchase = reference?.startsWith('BR') ?? false;
    moveCrates(partner, crate, flow, quantity, {
      date: day(days),
      reference,
      salesDocumentId: isPurchase ? null : document,
      purchaseDocumentId: isPurchase ? document : null,
      note: notes[flow] ?? null,
    });
  }
}
export const opposite = (quantity: string) =>
  isNegative(quantity) ? quantity.slice(1) : negate(quantity);

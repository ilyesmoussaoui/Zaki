import type { Money } from './domain/money.js';

/** `CUSTOMER`: what they owe us. `SUPPLIER`: what we owe them. One partner can have both. */
export type LedgerSide = 'CUSTOMER' | 'SUPPLIER';

export interface PartnerRef {
  readonly partnerId: string;
  readonly side: LedgerSide;
}
export interface LedgerScope {
  readonly tenantId: string;
  readonly dossierId: string;
}
/** Who writes, and when. An event handler has no user. */
export interface LedgerActor extends LedgerScope {
  readonly userId: string | null;
  readonly now: Date;
}

/** The figures kept in `partner_balances`, under one row lock. */
export interface Balance {
  /** Sum of the ledger. Negative when the debt is the other way round. */
  readonly balance: Money;
  /** Delivered, not invoiced yet. */
  readonly uninvoiced: Money;
  /** Checks and drafts received but not cashed, or given but not presented. */
  readonly checks: Money;
}

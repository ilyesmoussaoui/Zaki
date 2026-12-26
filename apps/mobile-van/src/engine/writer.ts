import type {
  ChainLink,
  EntitlementSnapshot,
  TourCompany,
  TourDevice,
  TourPlan,
  VanDocumentType,
  VanRecordType,
} from '@zaki/contracts';
import {
  D,
  formatNumber,
  nextEntry,
  toAmount,
  treasuryTransactionPayload,
  type Amount,
  type CanonicalValue,
  type LegalRuleset,
  type RulesetStamp,
  type TreasuryTransactionRecord,
} from '@zaki/fiscal-engine';
import { algiersDate, formatInstant } from '@zaki/i18n';
import { outboxKey, stockKey, type VanDatabase } from './database.js';
import { uuidv7 } from './id.js';
import type { DeviceState, JournalRow, StockRow } from './records.js';
import { Refusal } from './refusal.js';
import { toWire } from './wire.js';

export interface Engine {
  readonly db: VanDatabase;
  /** Milliseconds, already corrected with the server's clock. */
  readonly now: () => number;
  readonly random: (bytes: Uint8Array<ArrayBuffer>) => void;
  /** Told after each action, so that it can be signed and sent. */
  readonly written?: (nodeSeq: string) => void;
}

/** A cash day left open is refused after noon the next day: fiscal-dz.md, section 8. */
const GRACE_ENDS = '12:00';

export const dayAfter = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export function rulesetOn(rulesets: readonly LegalRuleset[], date: string): LegalRuleset {
  const found = rulesets.find(
    (r) => r.effectiveFrom <= date && (r.effectiveTo === null || date <= r.effectiveTo),
  );
  if (!found) throw new Refusal('RULESET_MISSING', { date });
  return found;
}

export const stampOf = (r: LegalRuleset): RulesetStamp => ({
  code: r.code,
  version: r.version,
  contentSha256: r.contentSha256,
});

type CashInput = Omit<
  TreasuryTransactionRecord,
  | 'id'
  | 'tenantId'
  | 'dossierId'
  | 'account'
  | 'balanceAfter'
  | 'transactionDate'
  | 'occurredAt'
  | 'userId'
  | 'transferGroupId'
  | 'reversesId'
>;

/** One action being written. Everything it touches is saved together, or nothing is. */
export class Writer {
  readonly records: Omit<ChainLink, 'signature'>[] = [];
  readonly #journal: JournalRow[] = [];

  constructor(
    readonly engine: Engine,
    public state: DeviceState,
    readonly tour: TourPlan,
    readonly company: TourCompany,
    readonly device: TourDevice,
    readonly features: EntitlementSnapshot,
    readonly ruleset: LegalRuleset,
    /** UTC with milliseconds. */
    readonly at: string,
    /** Calendar day in Algiers. It dates the documents. */
    readonly date: string,
    /** Cash day with movements and no closing yet. */
    readonly openDay: string | null,
  ) {}

  get db(): VanDatabase {
    return this.engine.db;
  }
  get nodeSeq(): string {
    return (BigInt(this.state.nodeSeq) + 1n).toString();
  }
  /**
   * Cash belongs to the day that is still open, also past midnight: the drawer is counted once,
   * for one day. A van closes after each tour, so a new tour keeps the real day, even when that
   * day already has a closing. The date never goes back before the last one.
   */
  get cashDate(): string {
    if (this.openDay !== null) return this.openDay;
    const closed = this.state.cash.lastClosedOn;
    return closed !== null && closed > this.date ? closed : this.date;
  }
  id(): string {
    return uuidv7(Date.parse(this.at), this.engine.random);
  }
  /** Fields every record starts with. */
  get scope() {
    return {
      tenantId: this.features.tenantId,
      dossierId: this.company.id,
      userId: this.tour.driver.userId,
    };
  }

  number(type: VanDocumentType) {
    const year = Number(this.date.slice(0, 4));
    const series = this.device.series.find((s) => s.documentType === type && s.fiscalYear === year);
    if (!series) throw new Refusal('SERIES_MISSING', { type, year: `${year}` });
    const own = this.state.series[series.id];
    const last = own && BigInt(own.lastValue) > BigInt(series.lastValue) ? own : series;
    const value = BigInt(last.lastValue) + 1n;
    this.state = {
      ...this.state,
      series: {
        ...this.state.series,
        [series.id]: { lastValue: value.toString(), lastIssueDate: this.date },
      },
    };
    return {
      number: formatNumber(series, value),
      seriesId: series.id,
      fiscalYear: series.fiscalYear,
      numberValue: value.toString(),
    };
  }

  /** Adds a record to the device's hash chain. */
  record(
    recordType: VanRecordType,
    recordId: string,
    documentNumber: string | null,
    payload: CanonicalValue,
  ): Omit<ChainLink, 'signature'> {
    const entry = nextEntry(this.state.head, {
      recordType,
      recordId,
      occurredAt: this.at,
      payload,
    });
    const link = { ...entry, recordType, documentNumber };
    this.records.push(link);
    this.state = {
      ...this.state,
      head: {
        chainId: this.state.head.chainId,
        sequenceNo: entry.sequenceNo,
        recordHash: entry.recordHash,
      },
    };
    return link;
  }

  /** Moves money in the van's cashbox, or puts a check in the portfolio, which has no balance here. */
  async money(input: CashInput): Promise<{
    readonly record: TreasuryTransactionRecord;
    readonly proof: Omit<ChainLink, 'signature'>;
  }> {
    const inCashbox = input.method === 'CASH';
    const account = inCashbox ? this.tour.cashbox : this.tour.checkPortfolio;
    if (!account) throw new Refusal('CHECKS_OFF');
    const balance = inCashbox
      ? toAmount(
          input.direction === 'IN'
            ? D(this.state.cash.balance).plus(input.amount)
            : D(this.state.cash.balance).minus(input.amount),
        )
      : null;
    if (balance !== null && D(balance).isNeg()) {
      throw new Refusal('CASH_SHORT', { amount: this.state.cash.balance });
    }
    const record: TreasuryTransactionRecord = {
      ...input,
      ...this.scope,
      id: this.id(),
      account: { id: account.id, code: account.code },
      balanceAfter: balance,
      transactionDate: this.cashDate,
      occurredAt: this.at,
      transferGroupId: null,
      reversesId: null,
    };
    const proof = this.record(
      'treasury_transaction',
      record.id,
      input.payment?.number ?? null,
      treasuryTransactionPayload(record),
    );
    if (balance !== null) {
      this.state = { ...this.state, cash: { ...this.state.cash, balance } };
    }
    await this.db.cash.add({
      id: record.id,
      sequenceNo: proof.sequenceNo,
      businessDate: record.transactionDate,
      kind: record.kind,
      direction: record.direction,
      method: record.method,
      amount: toAmount(record.amount),
      stampDuty: toAmount(record.stampDuty),
      balanceAfter: balance,
      closingId: null,
    });
    return { record, proof };
  }

  async stock(
    product: Pick<StockRow, 'productId' | 'lotId' | 'lotNumber' | 'expiryDate'>,
    change: Partial<Record<'loaded' | 'sold' | 'free' | 'returned' | 'damaged', Amount>>,
  ): Promise<StockRow> {
    const key = stockKey(product.productId, product.lotId);
    const before: StockRow = (await this.db.stock.get(key)) ?? {
      productId: product.productId,
      lotId: product.lotId,
      lotNumber: product.lotNumber,
      expiryDate: product.expiryDate,
      key,
      tourId: this.tour.id,
      loaded: '0.0000',
      sold: '0.0000',
      free: '0.0000',
      returned: '0.0000',
      damaged: '0.0000',
      onHand: '0.0000',
    };
    const add = (name: keyof typeof change) => toAmount(D(before[name]).plus(change[name] ?? '0'));
    const [loaded, sold, free, returned, damaged] = [
      add('loaded'),
      add('sold'),
      add('free'),
      add('returned'),
      add('damaged'),
    ];
    const onHand = D(loaded).minus(sold).minus(free).plus(returned);
    if (onHand.isNeg()) throw new Refusal('STOCK_SHORT', { productId: product.productId });
    const after = {
      ...before,
      loaded,
      sold,
      free,
      returned,
      damaged,
      onHand: toAmount(onHand),
    };
    await this.db.stock.put(after);
    return after;
  }

  journal(row: Omit<JournalRow, 'tourId' | 'nodeSeq' | 'at' | 'printed'>): void {
    this.#journal.push({
      ...row,
      tourId: this.tour.id,
      nodeSeq: this.nodeSeq,
      at: this.at,
      printed: 0,
    });
  }

  async save(type: string, payload: Record<string, unknown>): Promise<string> {
    const { nodeSeq } = this;
    await this.db.outbox.add({
      key: outboxKey(nodeSeq),
      nodeSeq,
      tourId: this.tour.id,
      envelope: {
        protocol: '1',
        nodeSeq,
        type,
        createdAt: this.at,
        payload: toWire({ tourId: this.tour.id, ...payload }) as Record<string, unknown>,
        records: this.records,
      },
      signatures: null,
    });
    await this.db.journal.bulkAdd(this.#journal);
    await this.db.state.put({ ...this.state, nodeSeq, lastInstant: this.at });
    return nodeSeq;
  }
}

export interface ActionRules {
  /** What the tour must be at. `NEW` starts it. */
  readonly tour?: 'NEW' | 'OPEN';
  /** Closings and visits stay possible when the account is read-only or the day is late. */
  readonly always?: boolean;
}

/**
 * Runs one action of the driver in one database transaction. Hashing is synchronous, so nothing
 * here waits on anything but the database. Signing comes after: the content can no longer change.
 */
export async function act<Result>(
  engine: Engine,
  type: string,
  rules: ActionRules,
  action: (w: Writer) => Promise<{
    readonly payload: Record<string, unknown>;
    readonly result: Result;
  }>,
): Promise<Result> {
  const { db } = engine;
  let written = '';
  const result = await db.transaction('rw', db.tables, async () => {
    const [state, tour, company, device, features, rulesets] = await Promise.all([
      db.state.get('device'),
      db.section('tour'),
      db.need('company'),
      db.need('device'),
      db.need('features'),
      db.need('rulesets'),
    ]);
    if (!state || !tour) throw new Refusal('NO_TOUR');
    if (rules.tour === 'NEW') {
      if (state.phase === 'OPEN') throw new Refusal('TOUR_CLOSED');
    } else {
      if (state.tourId !== tour.id || state.phase === null) throw new Refusal('NO_TOUR');
      if (state.phase !== 'OPEN') throw new Refusal('TOUR_CLOSED');
    }
    const time = Math.max(engine.now(), Date.parse(state.lastInstant) + 1);
    const at = new Date(time).toISOString();
    const date = algiersDate(at);
    if (date < tour.tourDate) throw new Refusal('CLOCK_BEHIND', { date: tour.tourDate });
    const unclosed = await db.cash.filter((c) => c.closingId === null).first();
    const openDay = unclosed?.businessDate ?? null;
    if (!rules.always) {
      if (at > tour.mustSyncBy) throw new Refusal('SYNC_REQUIRED');
      if (features.lifecycle !== 'ACTIVE' || !features.modules.cash_van_dsd) {
        throw new Refusal('READ_ONLY');
      }
      if (
        openDay !== null &&
        (dayAfter(openDay) < date || (openDay < date && formatInstant(at).slice(11) >= GRACE_ENDS))
      ) {
        throw new Refusal('DAY_NOT_CLOSED', { date: openDay });
      }
    }
    const w = new Writer(
      engine,
      state,
      tour,
      company,
      device,
      features,
      rulesetOn(rulesets, date),
      at,
      date,
      openDay,
    );
    const outcome = await action(w);
    written = await w.save(type, outcome.payload);
    return outcome.result;
  });
  engine.written?.(written);
  return result;
}

import type { TourSections } from '@zaki/contracts';
import { Dexie, type Table } from 'dexie';
import type {
  CashRow,
  ClientStateRow,
  DeviceState,
  DraftRow,
  IdentityRow,
  JournalRow,
  OutboxRow,
  SectionRow,
  StockRow,
  VisitRow,
} from './records.js';

/** One database per device. Every action opens one transaction over all of it. */
export class VanDatabase extends Dexie {
  declare readonly identity: Table<IdentityRow, string>;
  declare readonly sections: Table<SectionRow, string>;
  declare readonly state: Table<DeviceState, string>;
  declare readonly stock: Table<StockRow, string>;
  declare readonly visits: Table<VisitRow, string>;
  declare readonly clientStates: Table<ClientStateRow, string>;
  declare readonly cash: Table<CashRow, string>;
  declare readonly journal: Table<JournalRow, string>;
  declare readonly outbox: Table<OutboxRow, string>;
  declare readonly drafts: Table<DraftRow, string>;

  constructor(name = 'zaki-van') {
    super(name);
    this.version(1).stores({
      identity: 'key',
      sections: 'name',
      state: 'key',
      stock: 'key, tourId, productId',
      visits: 'id, tourId, clientId',
      clientStates: 'clientId',
      cash: 'id, closingId, businessDate',
      journal: 'id, tourId, nodeSeq',
      outbox: 'key, tourId',
      drafts: 'id, visitId',
    });
  }

  async section<K extends keyof TourSections>(name: K): Promise<TourSections[K] | undefined> {
    return (await this.sections.get(name))?.data as TourSections[K] | undefined;
  }

  /** Throws when the office has not sent it yet. */
  async need<K extends keyof TourSections>(name: K): Promise<NonNullable<TourSections[K]>> {
    const data = await this.section(name);
    if (data === undefined || data === null) throw new Error(`Section ${name} is missing`);
    return data as NonNullable<TourSections[K]>;
  }
}

export const outboxKey = (nodeSeq: string | bigint): string => String(nodeSeq).padStart(18, '0');
export const stockKey = (productId: string, lotId: string | null): string =>
  `${productId}|${lotId ?? ''}`;

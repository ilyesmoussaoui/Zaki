import type { CanonicalValue } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

export interface AuditIsca {
  /**
   * First step of every validation, straight after the quota. Locks the chain of the company's
   * home node, and creates it on first use. Calling it again in the same transaction is free.
   */
  begin(tx: TenantTx, ctx: DossierContext): Promise<ValidationScope>;

  /**
   * Hashes the payload and adds one entry. Write the returned stamp on the business row in the
   * same transaction: the database compares both at commit. Append-only rows, such as a
   * treasury transaction, choose their id first, append, then insert the row with its stamp.
   */
  append(tx: TenantTx, v: ValidationScope, record: ChainRecord): Promise<ChainStamp>;

  /**
   * Stores an entry that a device made in its own chain, unchanged. `device` comes from
   * `deviceScope`. Refuses with `audit.link_broken` anything that does not extend the chain.
   */
  importEntry(tx: TenantTx, device: ValidationScope, link: DeviceChainLink): Promise<ChainStamp>;
  /** Creates the chain of an enrolled device. The device starts from `genesisHash`. */
  openDeviceChain(
    tx: TenantTx,
    ctx: DossierContext,
    nodeId: string,
  ): Promise<{ readonly chainId: string; readonly genesisHash: string }>;
  /** Locks the chain of a device, for records it validated at `occurredAt`. */
  deviceScope(
    tx: TenantTx,
    ctx: DossierContext,
    nodeId: string,
    occurredAt: Date,
  ): Promise<ValidationScope>;

  /** Last sequence number, or the last one before `before`. 0 for an empty chain. */
  position(tx: TenantTx, v: ValidationScope, before?: Date): Promise<bigint>;
}

/** An entry as a device hashed and signed it. The same shape as in packages/contracts. */
export interface DeviceChainLink {
  /** Lower case, for example `sales_document`. */
  readonly recordType: string;
  readonly recordId: string;
  readonly documentNumber: string | null;
  readonly sequenceNo: string;
  /** UTC with milliseconds. */
  readonly occurredAt: string;
  readonly canonicalText: string;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly recordHash: string;
  readonly signature: string;
}

export interface ChainRecord {
  readonly type: $Enums.ChainRecordType;
  readonly id: string;
  readonly documentNumber: string | null;
  /** Contents by record type: fiscal-dz.md, section 3. `schema` names the layout. */
  readonly payload: { readonly schema: string; readonly [key: string]: CanonicalValue };
}
export interface ChainStamp {
  readonly chainId: string;
  readonly sequenceNo: bigint;
  readonly prevHash: string;
  readonly recordHash: string;
  /** `v.now` in whole milliseconds. Store this value as `validated_at` or `occurred_at`. */
  readonly occurredAt: Date;
}

/**
 * Rebuilds the payload of stored rows, so the verifier can find a row that was changed
 * (`ROW_MISMATCH`). The module that owns the table implements it and app.ts registers it.
 * Use the same function when validating, so both sides cannot drift apart.
 */
export interface ChainSerializer {
  readonly type: $Enums.ChainRecordType;
  /** Missing rows are absent from the map. */
  payloads(tx: TenantTx, ids: readonly string[]): Promise<Map<string, ChainRecord['payload']>>;
}

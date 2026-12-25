import type { api } from '@zaki/contracts';
import type { CanonicalValue, ChainEntry } from '@zaki/fiscal-engine';
import type { z } from 'zod';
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

  /** Adds a chain event: a restore, a retired device, or documents recovered from paper. */
  recordEvent(tx: TenantTx, v: ValidationScope, event: NewChainEvent): Promise<ChainStamp>;

  /**
   * Run once by the new home node of a company, in the transaction that names it. Closes the
   * chain of the old node and opens the new one with an event that states where the old one
   * ended, so the two are tied together. Close the old series with `fiscalDz.closeSeries`.
   */
  takeOver(
    tx: TenantTx,
    ctx: DossierContext,
    from: { readonly nodeId: string; readonly reason: 'RESTORED' | 'MOVED' },
  ): Promise<ChainStamp>;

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

export interface NewChainEvent {
  /** Chosen by the caller, a UUIDv7. */
  readonly id: string;
  readonly kind: $Enums.ChainEventKind;
  /** Plain JSON without numbers: write them as text. */
  readonly details: { readonly [key: string]: CanonicalValue };
  readonly reason: string;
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

export interface ChainFacts {
  readonly id: string;
  readonly nodeId: string;
  readonly nodeCode: string;
  readonly nodeName: string;
  /** PEM, or the raw 32 bytes in base64url. */
  readonly publicKey: string;
  readonly genesis: string;
  readonly head: bigint;
}
export interface Stretch {
  readonly first: bigint;
  readonly last: bigint;
}
export interface SealFacts {
  readonly sealNo: string;
  readonly sealedAt: string;
  readonly headsText: string;
  readonly prevHash: string;
  readonly sealHash: string;
  readonly signature: string;
  readonly publicKey: string | null;
  readonly countersignature: {
    readonly keyId: string;
    readonly signature: string;
    readonly signedAt: string;
  } | null;
}
interface Company {
  readonly tenantId: string;
  readonly dossierId: string;
}
/** The proof as it leaves the product: chain text, seals and signatures. For the DGI pack. */
export interface Evidence {
  chains(tx: TenantTx, dossierId: string): Promise<readonly ChainFacts[]>;
  /** The first and last record of a chain made in a stretch of time. */
  recordedBetween(tx: TenantTx, chainId: string, from: Date, before: Date): Promise<Stretch | null>;
  /** Page by page, each in its own transaction. */
  entries(
    company: Company,
    chainId: string,
    stretch: Stretch,
  ): AsyncIterable<readonly (ChainEntry & { readonly documentNumber: string | null })[]>;
  /** From the last seal before `from` to the latest one. */
  seals(tx: TenantTx, from: Date): Promise<readonly SealFacts[]>;
  /** A full check, stored like any other. */
  verify(
    company: Company,
    run: { readonly now: Date; readonly userId: string | null },
  ): Promise<readonly VerificationReport[]>;
  /** With the key that signs the seals. */
  sign(bytes: Uint8Array): { readonly publicKey: string; readonly signature: string };
}
type VerificationReport = z.input<typeof api.verificationReport>;

import type {
  DeviceKind,
  EntitlementSnapshot,
  Locale,
  PermissionKey,
  PlatformRole,
} from '@zaki/contracts';

/** Facts about the request, fixed when it arrives. Domain code never reads the clock. */
export interface RequestMeta {
  readonly requestId: string;
  readonly ip: string;
  readonly userAgent: string | null;
  readonly now: Date;
  /** Today in Africa/Algiers, `YYYY-MM-DD`. */
  readonly fiscalDate: string;
}

export interface TenantIdentity {
  readonly tenantId: string;
  readonly userId: string;
  readonly username: string;
  readonly sessionId: string;
  readonly locale: Locale;
  readonly isTenantOwner: boolean;
  readonly mustChangePassword: boolean;
  /** Companies the user may open, with the permissions held in each. */
  readonly dossiers: ReadonlyMap<string, ReadonlySet<PermissionKey>>;
  readonly defaultDossierId: string | null;
  /** Set for a support session. Its transactions use the read-only database role. */
  readonly impersonation: {
    readonly sessionId: string;
    readonly platformUserId: string;
    readonly agent: string;
    readonly reason: string;
    readonly expiresAt: Date;
  } | null;
}

export interface PlatformIdentity {
  readonly platformUserId: string;
  readonly sessionId: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: PlatformRole;
}

export interface ResponseControls {
  /** `value: null` clears it. Every cookie is Secure, HttpOnly, SameSite=Strict, Path=/. */
  cookie(name: `__Host-${string}`, value: string | null, maxAgeSeconds?: number): void;
  header(name: string, value: string): void;
}

export interface PublicContext extends RequestMeta {
  readonly reply: ResponseControls;
}

export interface TenantContext extends RequestMeta {
  readonly tenantId: string;
  readonly identity: TenantIdentity;
  /** The company in `x-dossier-id`, or the user's default one. Already checked. */
  readonly dossierId: string | null;
  readonly entitlements: EntitlementSnapshot;
  /** Permission in the current company, or in any company when none is selected. */
  can(permission: PermissionKey): boolean;
  /** Content of `x-approval`, to pass to the auth module. Not verified yet. */
  readonly approvalToken: string | null;
  readonly reply: ResponseControls;
}

export interface DeviceIdentity {
  readonly tenantId: string;
  readonly nodeId: string;
  readonly kind: DeviceKind;
  /** Printed in the numbers of its documents, for example `V03`. */
  readonly code: string;
  readonly isQuarantined: boolean;
}

/** A request signed by a machine. There is no user, so there are no permissions either. */
export interface DeviceContext extends RequestMeta {
  readonly tenantId: string;
  readonly device: DeviceIdentity;
  readonly entitlements: EntitlementSnapshot;
  readonly reply: ResponseControls;
}

/** A person of a customer's client, signed in to the order portal. */
export interface PortalIdentity {
  readonly tenantId: string;
  readonly dossierId: string;
  /** The client this person orders for. Every query of a portal route is bound to it. */
  readonly clientId: string;
  readonly portalUserId: string;
  readonly sessionId: string;
  readonly fullName: string;
  readonly seesAccount: boolean;
  /** Support staff read what the wholesaler reads. They never act as one of its clients. */
  readonly impersonation?: never;
}
export interface PortalContext extends RequestMeta {
  readonly tenantId: string;
  readonly identity: PortalIdentity;
  readonly entitlements: EntitlementSnapshot;
  readonly reply: ResponseControls;
}

export interface PlatformContext extends RequestMeta {
  readonly identity: PlatformIdentity;
  readonly reply: ResponseControls;
}

/**
 * A user or a device working in one company. Modules pass this to each other rather than the
 * request, so a synchronised van sale follows the same path as an office one.
 */
export interface DossierContext {
  readonly tenantId: string;
  readonly dossierId: string;
  /** Null when no person acts, for example a nightly job. */
  readonly userId: string | null;
  readonly requestId: string;
  readonly now: Date;
  /** Today in Africa/Algiers, `YYYY-MM-DD`. */
  readonly fiscalDate: string;
  readonly entitlements: EntitlementSnapshot;
}

/**
 * Held while a legal record is being validated. Only `auditIsca.begin()` makes one: it has
 * locked the company's chain, so validations in one company run one after the other. Every
 * call that takes a number, moves stock or money, or appends to the chain asks for it, which
 * is what makes a deadlock between two modules impossible.
 */
export interface ValidationScope extends DossierContext {
  readonly nodeId: string;
  readonly chainId: string;
}

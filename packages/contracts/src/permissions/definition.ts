import type { Gate } from '../entitlements.js';
import type { ModuleKey } from '../registry.js';

export interface PermissionDefinition {
  readonly module: ModuleKey;
  readonly fr: string;
  readonly ar: string;
  /** Shown with a warning in the role editor, and always logged. */
  readonly sensitive?: true;
  /** A supervisor who holds it may lend it for one action, with a PIN. */
  readonly approvable?: true;
  /** Hidden from the role editor while closed. The module is always checked too. */
  readonly gate?: Gate;
}

export const SYSTEM_ROLE_CODES = [
  'OWNER',
  'MANAGER',
  'SALES',
  'CASHIER',
  'STOREKEEPER',
  'DRIVER',
  'ACCOUNTANT',
] as const;
export type SystemRoleCode = (typeof SYSTEM_ROLE_CODES)[number];
/** What each system role gets from one area. The owner always has everything. */
export type RoleGrants<Permissions> = Partial<
  Record<Exclude<SystemRoleCode, 'OWNER'>, readonly (keyof Permissions)[]>
>;

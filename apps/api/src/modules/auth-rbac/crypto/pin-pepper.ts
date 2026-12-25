import { createHmac } from 'node:crypto';

/**
 * A PIN has so few values that a leaked hash could be searched in hours. Mixing in a key that
 * is not in the database makes a stolen database useless for that. The ids prevent moving a
 * hash from one user to another.
 */
export function pepperPin(key: Buffer, tenantId: string, userId: string, pin: string): string {
  return createHmac('sha256', key).update(`${tenantId}\n${userId}\n${pin}`).digest('base64url');
}

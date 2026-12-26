import { portal } from '@zaki/contracts';

/**
 * What a person typed to sign in, as it is stored. An address is recognised by its `@`; anything
 * else is a phone. Null: neither, so nobody signs in with it.
 */
export function readLogin(
  typed: string,
): { readonly email: string } | { readonly phone: string } | null {
  if (typed.includes('@')) return { email: typed.trim().toLowerCase() };
  const phone = portal.normalPhone(typed);
  return phone === null ? null : { phone };
}

import { describe, expect, it } from 'vitest';
import {
  firstExpiry,
  hashToken,
  issuePlatformToken,
  issueTenantToken,
  parsePlatformToken,
  parseTenantToken,
  PLATFORM_SESSION,
  renewedExpiry,
  TENANT_SESSION,
} from './session.js';

const TENANT = '0197c2f0-1a2b-7c3d-8e4f-5a6b7c8d9e0f';
const at = (minutes: number): Date => new Date(Date.UTC(2027, 0, 4) + minutes * 60_000);

describe('session tokens', () => {
  it('carry the tenant and are found by their hash', () => {
    const issued = issueTenantToken(TENANT);
    expect(parseTenantToken(issued.token)).toEqual({
      kind: 'tenant',
      tenantId: TENANT,
      hash: issued.hash,
    });
  });

  it('get another hash when the tenant id is changed', () => {
    const issued = issueTenantToken(TENANT);
    const secret = issued.token.split('.')[1] ?? '';
    const forged = `${issueTenantToken('0197c2f0-1a2b-7c3d-8e4f-000000000000').token.split('.')[0] ?? ''}.${secret}`;
    expect(parseTenantToken(forged)?.hash).not.toBe(issued.hash);
  });

  it('never cross from one audience to the other', () => {
    expect(parsePlatformToken(issueTenantToken(TENANT).token)).toBeNull();
    expect(parseTenantToken(issuePlatformToken().token)).toBeNull();
  });

  it('recognise a support token', () => {
    const token = `zi1_${'a'.repeat(43)}`;
    expect(parseTenantToken(token)).toEqual({ kind: 'impersonation', hash: hashToken(token) });
  });

  it.each(['', 'zs1_', 'zs1_short.abc', 'zi1_short', `${issueTenantToken(TENANT).token}x`])(
    'refuse %j',
    (token) => {
      expect(parseTenantToken(token)).toBeNull();
    },
  );
});

describe('session lifetime', () => {
  it('slides with use and is not rewritten at every request', () => {
    const session = { createdAt: at(0), expiresAt: firstExpiry(at(0), TENANT_SESSION) };
    expect(renewedExpiry(session, at(5), TENANT_SESSION)).toBeNull();
    expect(renewedExpiry(session, at(60), TENANT_SESSION)).toEqual(at(60 + 12 * 60));
  });

  it('never passes the absolute limit', () => {
    const session = { createdAt: at(0), expiresAt: at(590) };
    expect(renewedExpiry(session, at(585), PLATFORM_SESSION)).toEqual(at(600));
    expect(renewedExpiry({ ...session, expiresAt: at(600) }, at(599), PLATFORM_SESSION)).toBeNull();
  });
});

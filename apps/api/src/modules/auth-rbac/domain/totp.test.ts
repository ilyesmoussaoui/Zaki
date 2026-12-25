import { describe, expect, it } from 'vitest';
import { base32, hotp, matchTotp, otpauthUri, totpStep } from './totp.js';

const RFC_SECRET = Buffer.from('12345678901234567890');

describe('TOTP', () => {
  it('matches the RFC 4226 appendix D codes', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    expect(expected.map((_, i) => hotp(RFC_SECRET, BigInt(i)))).toEqual(expected);
  });

  // RFC 6238 appendix B lists 8 digits. An application showing 6 displays the last 6.
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches RFC 6238 at %i s', (seconds, code) => {
    const now = new Date(seconds * 1000);
    expect(matchTotp(RFC_SECRET, code.slice(2), now, null)).toBe(totpStep(now));
  });

  it('accepts one step of clock drift each way, not two', () => {
    const now = new Date(3_000_000_000);
    const step = totpStep(now);
    for (const [drift, ok] of [
      [-2n, false],
      [-1n, true],
      [0n, true],
      [1n, true],
      [2n, false],
    ] as const) {
      expect(matchTotp(RFC_SECRET, hotp(RFC_SECRET, step + drift), now, null) !== null).toBe(ok);
    }
  });

  it('refuses a code whose step was already used, and any older one', () => {
    const now = new Date(3_000_000_000);
    const step = totpStep(now);
    expect(matchTotp(RFC_SECRET, hotp(RFC_SECRET, step), now, step)).toBeNull();
    expect(matchTotp(RFC_SECRET, hotp(RFC_SECRET, step - 1n), now, step)).toBeNull();
    expect(matchTotp(RFC_SECRET, hotp(RFC_SECRET, step + 1n), now, step)).toBe(step + 1n);
  });

  it.each(['', '12345', '1234567', '12345a', '١٢٣٤٥٦'])('refuses the malformed code %j', (code) => {
    expect(matchTotp(RFC_SECRET, code, new Date(59_000), null)).toBeNull();
  });

  it('encodes secrets as RFC 4648 base32 and builds a URI authenticators read', () => {
    expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(otpauthUri(RFC_SECRET, 'a@b.dz', 'Zaki Admin')).toBe(
      'otpauth://totp/Zaki%20Admin:a%40b.dz?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Zaki%20Admin&algorithm=SHA1&digits=6&period=30',
    );
  });
});

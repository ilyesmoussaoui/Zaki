import { describe, expect, it } from 'vitest';
import { isAddressAllowed, isCidr } from './ip-allowlist.js';
import { addressBucket } from './throttle.js';

describe('addressBucket', () => {
  it.each([
    ['41.96.10.20', '41.96.10.20'],
    ['::ffff:41.96.10.20', '41.96.10.20'],
    ['2001:db8:1:2:aaaa::1', '2001:db8:1:2'],
    ['2001:0db8:0001:0002:bbbb:0:0:9', '2001:db8:1:2'],
    ['2001:db8::1', '2001:db8:0:0'],
    ['::1', '0:0:0:0'],
  ])('%s becomes %s', (ip, bucket) => {
    expect(addressBucket(ip)).toBe(bucket);
  });
});

describe('address allowlist', () => {
  it('allows everything when empty', () => {
    expect(isAddressAllowed('41.96.10.20', [])).toBe(true);
  });

  it('matches single addresses and blocks, in both families', () => {
    const list = ['41.96.10.0/24', '105.1.1.1', '2001:db8::/32'];
    expect(isAddressAllowed('41.96.10.200', list)).toBe(true);
    expect(isAddressAllowed('::ffff:41.96.10.200', list)).toBe(true);
    expect(isAddressAllowed('105.1.1.1', list)).toBe(true);
    expect(isAddressAllowed('2001:db8:5::1', list)).toBe(true);
    expect(isAddressAllowed('41.96.11.1', list)).toBe(false);
    expect(isAddressAllowed('2001:db9::1', list)).toBe(false);
    expect(isAddressAllowed('not an address', list)).toBe(false);
  });

  it('does not open to everyone because of a malformed entry', () => {
    expect(isAddressAllowed('41.96.10.20', ['oops'])).toBe(false);
  });

  it.each([
    ['10.0.0.0/8', true],
    ['10.0.0.1', true],
    ['2001:db8::/129', false],
    ['10.0.0.0/33', false],
    ['10.0.0.0/8/8', false],
    ['10.0.0.0/', false],
    ['hello', false],
  ])('isCidr(%j) is %s', (value, expected) => {
    expect(isCidr(value)).toBe(expected);
  });
});

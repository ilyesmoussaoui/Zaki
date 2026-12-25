import { describe, expect, it } from 'vitest';
import { passwordWeakness, pinWeakness, temporaryPassword } from './secrets-policy.js';

describe('password policy', () => {
  it.each([
    ['court', 'too_short'],
    ['x'.repeat(129), 'too_long'],
    ['karim.b-2027!', 'contains_identity'],
    ['aaaaaaaaaaaa', 'too_common'],
    ['MotDePasse2027!', 'too_common'],
    ['1234567890', 'too_common'],
    ['azertyuiop', 'too_common'],
    ['quatre camions blancs', null],
    ['شاحنة بيضاء كبيرة', null],
  ])('%j gives %s', (password, expected) => {
    expect(passwordWeakness(password, ['karim.b'])).toBe(expected);
  });

  it('ignores identities too short to mean anything', () => {
    expect(passwordWeakness('palette-de-lait', ['al'])).toBeNull();
  });
});

describe('PIN policy', () => {
  it.each([
    ['12345', 'format'],
    ['1234567', 'format'],
    ['12a456', 'format'],
    ['000000', 'too_simple'],
    ['123456', 'too_simple'],
    ['987654', 'too_simple'],
    ['121212', 'too_simple'],
    ['482482', 'too_simple'],
    ['482915', null],
    ['135792', null],
  ])('%s gives %s', (pin, expected) => {
    expect(pinWeakness(pin)).toBe(expected);
  });
});

describe('temporary password', () => {
  it('is readable aloud and passes the policy', () => {
    for (let i = 0; i < 200; i += 1) {
      const secret = temporaryPassword();
      expect(secret).toMatch(/^([A-HJKMNP-Z2-9]{4}-){3}[A-HJKMNP-Z2-9]{4}$/);
      expect(passwordWeakness(secret, [])).toBeNull();
    }
  });
});

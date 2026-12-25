import { describe, expect, it } from 'vitest';
import { Access, rightsBeyond, type RoleGrant } from './access.js';

const A = 'dossier-a';
const B = 'dossier-b';
const grant = (dossierId: string | null, allow: string[], deny: string[] = []): RoleGrant => ({
  dossierId,
  allow: new Set(allow),
  deny: new Set(deny),
});
const access = (...grants: RoleGrant[]): Access => new Access(false, grants);
const owner = new Access(true, []);

describe('Access', () => {
  it('gives nothing to someone with no role', () => {
    const nobody = access();
    expect(nobody.can('x', null)).toBe(false);
    expect(nobody.canSomewhere('x')).toBe(false);
    expect(nobody.dossiers()).toEqual([]);
  });

  it('gives the owner everything, everywhere', () => {
    expect(owner.can('anything', A)).toBe(true);
    expect(owner.dossiers()).toBe('ALL');
  });

  it('keeps a dossier role inside its dossier', () => {
    const user = access(grant(A, ['x']));
    expect([user.can('x', A), user.can('x', B), user.can('x', null)]).toEqual([true, false, false]);
    expect(user.canSomewhere('x')).toBe(true);
    expect([user.seesDossier(A), user.seesDossier(B)]).toEqual([true, false]);
  });

  it('lets a refusal win, but only where it applies', () => {
    const user = access(grant(null, ['x']), grant(A, [], ['x']));
    expect([user.can('x', A), user.can('x', B), user.can('x', null)]).toEqual([false, true, true]);
  });
});

describe('rightsBeyond', () => {
  it.each([
    ['equal rights', access(grant(null, ['x'])), access(grant(null, ['x'])), []],
    ['a right the actor lacks', access(grant(null, ['x'])), access(grant(null, ['x', 'y'])), ['y']],
    ['a narrower scope', access(grant(null, ['x'])), access(grant(A, ['x'])), []],
    ['a wider scope', access(grant(A, ['x'])), access(grant(null, ['x'])), ['x']],
    ['another dossier', access(grant(A, ['x'])), access(grant(B, ['x'])), ['x']],
    [
      'a right refused to the actor in one dossier',
      access(grant(null, ['x']), grant(A, [], ['x'])),
      access(grant(A, ['x'])),
      ['x'],
    ],
    [
      'a target whose extra right is refused',
      access(grant(null, ['x'])),
      access(grant(null, ['x', 'y'], ['y'])),
      [],
    ],
    ['an owner target', access(grant(null, ['x'])), owner, ['*']],
    ['an owner actor', owner, owner, []],
  ])('%s', (_name, actor, target, expected) => {
    expect(rightsBeyond(actor, target)).toEqual(expected);
  });
});

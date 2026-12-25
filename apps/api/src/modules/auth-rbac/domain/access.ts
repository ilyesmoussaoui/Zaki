/** One role held by a user, everywhere (`dossierId` null) or in a single dossier. */
export interface RoleGrant {
  readonly dossierId: string | null;
  readonly allow: ReadonlySet<string>;
  readonly deny: ReadonlySet<string>;
}

/**
 * What a person may do. A scope is a dossier id, or null for things that belong to the whole
 * tenant, such as the user list: only roles held everywhere count there.
 *
 * A refusal always wins over a permission, whichever roles they come from.
 */
export class Access {
  constructor(
    readonly isOwner: boolean,
    readonly grants: readonly RoleGrant[],
  ) {}

  can(key: string, scope: string | null): boolean {
    if (this.isOwner) return true;
    const applicable = this.grants.filter((g) => g.dossierId === null || g.dossierId === scope);
    return applicable.some((g) => g.allow.has(key)) && !applicable.some((g) => g.deny.has(key));
  }

  /** For menus: is there at least one place where this person can do it? */
  canSomewhere(key: string): boolean {
    return [null, ...this.namedDossiers()].some((scope) => this.can(key, scope));
  }

  /** `ALL` when a role is held everywhere. Someone with no role sees no dossier. */
  dossiers(): 'ALL' | readonly string[] {
    if (this.isOwner || this.grants.some((g) => g.dossierId === null)) return 'ALL';
    return this.namedDossiers();
  }

  seesDossier(dossierId: string): boolean {
    const visible = this.dossiers();
    return visible === 'ALL' || visible.includes(dossierId);
  }

  namedDossiers(): string[] {
    return [...new Set(this.grants.flatMap((g) => (g.dossierId === null ? [] : [g.dossierId])))];
  }

  keys(): Set<string> {
    return new Set(this.grants.flatMap((g) => [...g.allow]));
  }
}

/**
 * The rights `target` has and `actor` does not, scope by scope. Empty means the actor may manage
 * that person or hand out those rights. This one rule stops every form of self-promotion: a
 * manager can neither give a right they lack nor reset the password of someone who has it.
 */
export function rightsBeyond(actor: Access, target: Access): string[] {
  if (actor.isOwner) return [];
  if (target.isOwner) return ['*'];
  const scopes = [null, ...new Set([...actor.namedDossiers(), ...target.namedDossiers()])];
  return [...target.keys()].filter((key) =>
    scopes.some((scope) => target.can(key, scope) && !actor.can(key, scope)),
  );
}

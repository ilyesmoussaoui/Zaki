import argon2 from 'argon2';

interface Cost {
  readonly memoryCost: number;
  readonly timeCost: number;
  readonly parallelism: number;
}

/** RFC 9106, second recommended option: 64 MiB, 3 passes, 4 lanes. */
const STANDARD: Cost = {
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 4,
};

/** Each hash holds 64 MiB. Without a limit, a burst of logins could exhaust an 8 GB office server. */
const MAX_CONCURRENT = 4;

export interface Hasher {
  hash(secret: string): Promise<string>;
  /** A null hash (unknown account) costs the same time as a wrong secret and answers false. */
  verify(hash: string | null, secret: string): Promise<boolean>;
  isOutdated(hash: string): boolean;
}

export class Argon2Hasher implements Hasher {
  readonly #parameters: Cost & { readonly type: typeof argon2.argon2id };
  #running = 0;
  readonly #waiting: (() => void)[] = [];
  #decoy: Promise<string> | undefined;

  constructor(cost: Cost = STANDARD) {
    this.#parameters = { ...cost, type: argon2.argon2id };
  }

  hash(secret: string): Promise<string> {
    return this.#limited(() => argon2.hash(secret, this.#parameters));
  }

  async verify(hash: string | null, secret: string): Promise<boolean> {
    if (hash === null) {
      this.#decoy ??= this.hash('no account has this secret');
      const decoy = await this.#decoy;
      await this.#limited(() => argon2.verify(decoy, secret));
      return false;
    }
    return this.#limited(() => argon2.verify(hash, secret));
  }

  isOutdated(hash: string): boolean {
    return argon2.needsRehash(hash, this.#parameters);
  }

  async #limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.#running >= MAX_CONCURRENT) {
      // The finishing call hands its place over, so the count never exceeds the limit.
      await new Promise<void>((resume) => this.#waiting.push(resume));
    } else {
      this.#running += 1;
    }
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running -= 1;
    }
  }
}

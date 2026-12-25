import { createHash } from 'node:crypto';
import type { Cache } from '../../platform/cache/index.js';
import { AppError } from '../../platform/kernel/index.js';
import { throttleWindow, type ThrottlePolicy } from './domain/throttle.js';

export class AttemptLimiter {
  constructor(private readonly cache: Cache) {}

  /**
   * Counts the attempt before the secret is checked. Counting afterwards would let a burst of
   * parallel guesses all pass before the first one is recorded.
   */
  async take(policy: ThrottlePolicy, subject: string, now: Date): Promise<void> {
    const { key, retryAfterSeconds } = this.#place(policy, subject, now);
    if ((await this.cache.increment(key, policy.windowSeconds)) > policy.limit) {
      throw new AppError('request.rate_limited', { params: { retryAfterSeconds } });
    }
  }

  /** For limits on failures only: refuses when the limit is reached, without counting. */
  async check(policy: ThrottlePolicy, subject: string, now: Date): Promise<void> {
    const { key, retryAfterSeconds } = this.#place(policy, subject, now);
    if (parseInt((await this.cache.get(key)) ?? '0', 10) >= policy.limit) {
      throw new AppError('request.rate_limited', { params: { retryAfterSeconds } });
    }
  }

  async countFailure(policy: ThrottlePolicy, subject: string, now: Date): Promise<void> {
    await this.cache.increment(this.#place(policy, subject, now).key, policy.windowSeconds);
  }

  async clear(policy: ThrottlePolicy, subject: string, now: Date): Promise<void> {
    await this.cache.delete(this.#place(policy, subject, now).key);
  }

  /** Subjects are hashed: usernames and addresses do not appear in Redis. */
  #place(policy: ThrottlePolicy, subject: string, now: Date) {
    const { index, retryAfterSeconds } = throttleWindow(policy, now);
    const id = createHash('sha256').update(subject).digest('hex').slice(0, 40);
    return { key: `auth:attempts:${policy.scope}:${id}:${index}`, retryAfterSeconds };
  }
}

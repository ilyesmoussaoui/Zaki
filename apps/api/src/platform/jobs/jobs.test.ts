import { describe, expect, it } from 'vitest';
import { JobRunner } from './index.js';

const log = { info: () => undefined, error: () => undefined };
const job = (name: string, run: () => Promise<void>) => ({ name, everySeconds: 0.005, run });

describe('scheduled jobs', () => {
  it('repeat, survive a failure and never overlap', async () => {
    let active = 0;
    let most = 0;
    let runs = 0;
    const runner = new JobRunner(
      [
        {
          name: 'test',
          jobs: [
            job('test.slow', async () => {
              active += 1;
              most = Math.max(most, active);
              await new Promise((r) => setTimeout(r, 10));
              active -= 1;
              runs += 1;
              if (runs === 1) throw new Error('no');
            }),
          ],
        },
      ],
      log,
    );
    runner.start();
    await expect.poll(() => runs).toBeGreaterThan(2);
    await runner.stop();
    const after = runs;
    expect([active, most]).toEqual([0, 1]);
    await new Promise((r) => setTimeout(r, 30));
    expect(runs).toBe(after);
  });
  it('need different names', () => {
    const jobs = [job('a', async () => undefined), job('a', async () => undefined)];
    expect(() => new JobRunner([{ name: 'test', jobs }], log)).toThrow('named a');
  });
});

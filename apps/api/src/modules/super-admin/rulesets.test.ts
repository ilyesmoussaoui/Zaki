import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GOOD_CODE,
  startSuperAdmin,
  type Caller,
  type Harness,
  type Json,
} from './testing/harness.js';

/** The figures are those of the seed, published here in a throwaway database only. */
let h: Harness;
let amina: Caller;
let farid: Caller;
let seeds: Json[];
beforeAll(async () => {
  h = await startSuperAdmin();
  amina = await h.signIn('OWNER', 'Amina');
  farid = await h.signIn('OWNER', 'Farid');
  seeds = (await amina('GET', '/legal-rulesets')).body.items;
});
afterAll(() => h.close());

const seed = (code: string) => seeds.find((r) => r.code === code).id;
const read = async (id: string) => (await amina('GET', `/legal-rulesets/${id}`)).body;
const approve = async (who: Caller, id: string, over: object = {}) =>
  who('POST', `/legal-rulesets/${id}/approve`, {
    sha256: (await read(id)).currentSha256,
    totp: GOOD_CODE,
    sourceChecked: 'Journal officiel, vérifié ligne par ligne',
    ...over,
  });
const publish = async (who: Caller, id: string, over: object = {}) =>
  who('POST', `/legal-rulesets/${id}/publish`, {
    sha256: (await read(id)).currentSha256,
    totp: GOOD_CODE,
    ...over,
  });
const header = {
  titleFr: 'Barème corrigé',
  titleAr: 'سلم مصحح',
  legalReference: 'LF test',
};
async function draft(who: Caller, from: string, over: object): Promise<Json> {
  const answer = await who('POST', '/legal-rulesets', { cloneFromId: from, ...header, ...over });
  expect(answer.status).toBe(201);
  return answer.body;
}

it('ships every ruleset as a draft', () => {
  expect(seeds.length).toBeGreaterThanOrEqual(3);
  expect(new Set(seeds.map((r) => r.status))).toEqual(new Set(['DRAFT']));
});

describe('publishing', () => {
  it('needs an approval, a code, and two people', async () => {
    const id = seed('DZ-2026');
    expect((await publish(amina, id)).body.code).toBe('fiscal.ruleset_not_approved');
    expect((await approve(amina, id, { totp: '000000' })).status).toBe(401);
    expect((await approve(amina, id)).body.approval).toMatchObject({ by: 'Amina' });
    // The seed has no author, so the approver alone would be the only person who looked at it.
    expect((await publish(amina, id)).body.code).toBe('fiscal.ruleset_self_approval');
    expect((await publish(farid, id, { totp: '000000' })).status).toBe(401);

    const done = await publish(farid, id);
    expect(done.body).toMatchObject({ status: 'PUBLISHED' });
    expect(done.body.contentSha256).toBe(done.body.currentSha256);
    expect(h.published).toContainEqual(['legal-rulesets', id]);
    expect((await publish(farid, id)).body.code).toBe('resource.invalid_state');
  });

  it('is closed to everyone below the roles in the contract', async () => {
    const support = await h.signIn('SUPPORT');
    expect((await support('GET', '/legal-rulesets')).status).toBe(200);
    expect((await approve(support, seed('DZ-2027'))).status).toBe(403);
    expect((await publish(support, seed('DZ-2027'))).status).toBe(403);
  });

  it('cannot be edited or discarded afterwards', async () => {
    const id = seed('DZ-2026');
    expect((await amina('DELETE', `/legal-rulesets/${id}`)).body.code).toBe(
      'resource.invalid_state',
    );
    await expect(
      h.t.db.withPlatform((tx) =>
        tx.legalTvaRate.updateMany({ where: { rulesetId: id }, data: { rate: '1' } }),
      ),
    ).rejects.toThrow();
  });
});

describe('a correction', () => {
  it('drops the approval when the content changes, then replaces the first version', async () => {
    const old = await read(seed('DZ-2026'));
    const period = { effectiveFrom: old.effectiveFrom, effectiveTo: old.effectiveTo };
    const copy = await draft(amina, old.id, { code: 'DZ-2026', ...period });
    expect(copy).toMatchObject({ version: 2, status: 'DRAFT', approval: null });
    expect(copy.content).toEqual(old.content);

    expect((await approve(amina, copy.id)).body.code).toBe('fiscal.ruleset_self_approval');
    expect((await approve(farid, copy.id)).body.approval.by).toBe('Farid');

    const parameters = copy.content.parameters.map((p: Json) =>
      p.key === 'stamp_minimum' ? { ...p, valueNumeric: '10.0000' } : p,
    );
    const edit = (expectedSha256: string) =>
      amina('PUT', `/legal-rulesets/${copy.id}`, {
        ...header,
        ...period,
        content: { ...copy.content, parameters },
        expectedSha256,
      });
    const edited = await edit(copy.currentSha256);
    expect(edited.body.approval).toBeNull();
    expect((await edit(copy.currentSha256)).body.code).toBe('resource.version_conflict');
    expect((await publish(amina, copy.id)).body.code).toBe('fiscal.ruleset_not_approved');

    const impact = (await amina('GET', `/legal-rulesets/${copy.id}/impact`)).body;
    expect(impact.comparedWith.id).toBe(old.id);
    expect(impact.changes).toHaveLength(1);
    expect(impact.replaces).toEqual([
      { id: old.id, code: 'DZ-2026', version: 1, effect: 'SUPERSEDE', newEffectiveTo: null },
    ]);
    expect(impact.stampSamples.some((s: Json) => s.before !== s.after)).toBe(true);

    // Nobody can approve a text other than the one on their screen.
    const stale = await approve(farid, copy.id, { sha256: copy.currentSha256 });
    expect(stale.body.code).toBe('resource.version_conflict');
    await approve(farid, copy.id);
    expect((await publish(amina, copy.id)).body.status).toBe('PUBLISHED');
    expect((await read(old.id)).status).toBe('SUPERSEDED');
    // What was published stays readable, unchanged, under its own hash.
    expect((await read(old.id)).currentSha256).toBe(old.contentSha256);
  });

  it('refuses rows that contradict each other', async () => {
    const copy = await draft(amina, seed('DZ-2026'), {
      code: 'DZ-BROKEN',
      effectiveFrom: '2030-01-01',
      effectiveTo: null,
    });
    const save = (content: object) =>
      amina('PUT', `/legal-rulesets/${copy.id}`, {
        ...header,
        effectiveFrom: '2030-01-01',
        effectiveTo: null,
        content: { ...copy.content, ...content },
        expectedSha256: copy.currentSha256,
      });
    const twice = [...copy.content.tvaRates, copy.content.tvaRates[0]];
    expect((await save({ tvaRates: twice })).body.fields[0].code).toBe('duplicate');
    // Unfinished work can be saved, but not approved.
    const gap = await save({ stampBrackets: copy.content.stampBrackets.slice(1) });
    expect(gap.body.issues.some((i: Json) => i.severity === 'ERROR')).toBe(true);
    expect((await approve(farid, copy.id)).body.code).toBe('fiscal.ruleset_invalid');
    expect((await amina('DELETE', `/legal-rulesets/${copy.id}`)).status).toBeLessThan(300);
    expect((await amina('GET', `/legal-rulesets/${copy.id}`)).status).toBe(404);
  });
});

describe('a law that changes during the year', () => {
  it('shortens the ruleset in force, and every day keeps exactly one', async () => {
    const [{ id: current } = { id: '' }] = await h.t.sql<{ id: string }>(
      "SELECT id FROM legal_rulesets WHERE code = 'DZ-2026' AND status = 'PUBLISHED'",
    );
    const lfc = await draft(amina, current, {
      code: 'DZ-2026-LFC',
      effectiveFrom: '2026-08-01',
      effectiveTo: '2026-12-31',
    });
    await approve(farid, lfc.id);
    expect((await publish(amina, lfc.id)).status).toBe(200);
    const rows = await h.t.sql<Json>(
      `SELECT code, version, effective_from::text AS a, effective_to::text AS b
         FROM legal_rulesets WHERE status = 'PUBLISHED' ORDER BY effective_from`,
    );
    expect(rows).toEqual([
      { code: 'DZ-2026', version: 3, a: '2026-01-01', b: '2026-07-31' },
      { code: 'DZ-2026-LFC', version: 1, a: '2026-08-01', b: '2026-12-31' },
    ]);
  });

  it('refuses a ruleset that would leave days without law', async () => {
    const hole = await draft(amina, seed('DZ-2026'), {
      code: 'DZ-HOLE',
      effectiveFrom: '2026-02-01',
      effectiveTo: '2026-03-31',
    });
    await approve(farid, hole.id);
    expect((await publish(amina, hole.id)).body.code).toBe('fiscal.ruleset_overlap');
  });
});

it('lets a team of one approve and publish', async () => {
  const alone = await startSuperAdmin();
  try {
    const only = await alone.signIn('OWNER');
    const { items } = (await only('GET', '/legal-rulesets')).body;
    const { id } = items.find((r: Json) => r.code === 'DZ-2026');
    const { currentSha256: sha256, approvalNeededFrom } = (
      await only('GET', `/legal-rulesets/${id}`)
    ).body;
    expect(approvalNeededFrom).toBe('SELF');
    const body = { sha256, totp: GOOD_CODE };
    await only('POST', `/legal-rulesets/${id}/approve`, {
      ...body,
      sourceChecked: 'Journal officiel',
    });
    expect((await only('POST', `/legal-rulesets/${id}/publish`, body)).status).toBe(200);
  } finally {
    await alone.close();
  }
});

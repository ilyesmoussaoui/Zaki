import { z } from 'zod';
import { slug } from './auth.js';
import { endpoint } from './endpoint.js';
import { instant, uuid } from './primitives.js';
import { ed25519PublicKey, envelope, receipt, sha256 } from './sync.js';
import { TOUR_SECTIONS, tourSections, type TourSection, type TourSections } from './tour.js';

const van = { audience: 'device', kinds: ['VAN_DEVICE'] } as const;

/** Typed by hand on a phone: no letter that looks like a digit. */
export const enrolmentCode = z
  .string()
  .transform((typed) => typed.toUpperCase().replace(/[^0-9A-Z]/g, ''))
  .pipe(z.string().regex(/^[2-9A-HJ-NP-Z]{10}$/));

const name = z.enum(TOUR_SECTIONS as [TourSection, ...TourSection[]]);

/** One part of the preparation, with the hash the device sends back next time. */
export type SectionUpdate = {
  readonly [K in TourSection]: {
    readonly name: K;
    readonly hash: string;
    readonly data: TourSections[K];
  };
}[TourSection];
const sectionUpdate = z.discriminatedUnion(
  'name',
  TOUR_SECTIONS.map((key) =>
    z.object({ name: z.literal(key), hash: sha256, data: tourSections.shape[key] }),
  ) as never,
) as unknown as z.ZodType<SectionUpdate>;

/** What a van's phone calls. */
export const vanSync = {
  /**
   * The phone makes its own key and sends the public half with the code the office gave the
   * driver. The code works once.
   */
  enrol: endpoint({
    id: 'vanSync.enrol',
    method: 'POST',
    path: '/sync/v1/enrol',
    access: { audience: 'public' },
    body: z.strictObject({
      tenant: slug,
      code: enrolmentCode,
      publicKey: ed25519PublicKey,
      appVersion: z.string().max(40),
    }),
    response: z.object({
      tenantId: uuid,
      nodeId: uuid,
      code: z.string(),
      companyName: z.string(),
      serverTime: instant,
    }),
  }),
  /** Only the parts whose hash differs from the one the phone names. */
  tour: endpoint({
    id: 'vanSync.tour',
    method: 'POST',
    path: '/sync/v1/tour',
    access: { ...van, gate: { module: 'cash_van_dsd' }, allowedUntil: 'READ_ONLY' },
    body: z.strictObject({ known: z.partialRecord(name, sha256) }),
    response: z.object({ sections: z.array(sectionUpdate), serverTime: instant }),
  }),
  /** Accepted whatever the account's state: the goods have left the truck. */
  envelopes: endpoint({
    id: 'vanSync.envelopes',
    method: 'POST',
    path: '/sync/v1/envelopes',
    access: { ...van, allowedUntil: 'ARCHIVED', allowQuarantined: true },
    body: z.strictObject({ envelopes: z.array(envelope).min(1).max(50) }),
    response: receipt,
  }),
};

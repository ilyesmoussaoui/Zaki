import { platform, type ResponseOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import { day, log, uuid, type Record_ } from './data.js';
import { sha } from './rulesets.js';

type Commitment = ResponseOf<typeof platform.publisherCommitments.list>['items'][number];

/**
 * An empty page with a warning, on purpose: a sample text could be taken for the real commitment.
 */
const BLANK = Uint8Array.from(
  `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>endobj
4 0 obj<</Length 64>>stream
BT /F 18 Tf 60 760 Td (EXEMPLE SANS VALEUR, aucun texte ici) Tj ET
endstream endobj
trailer<</Root 1 0 R>>
%%EOF`,
  (letter) => letter.charCodeAt(0),
);

export function commitmentRoutes(recordOf: (id: string) => Pick<Record_, 'tenant'>) {
  const known = new Map<string, (Commitment & { bytes: Uint8Array })[]>();
  const of = (id: string) => {
    const { tenant } = recordOf(id);
    const list = known.get(id) ?? [];
    if (!known.has(id)) {
      if (tenant.deploymentMode === 'HYBRID_LOCAL') {
        list.push({
          id: uuid(),
          appVersion: '0.9.4',
          issuedOn: day(-120),
          issuedBy: 'Lina Aït Saïd',
          sha256: sha(),
          bytes: BLANK,
        });
      }
      known.set(id, list);
    }
    return { tenant, list };
  };
  return [
    route(platform.publisherCommitments.list, ({ params }) => ({
      currentVersion: '1.0.0',
      items: of(params.id).list.map(({ bytes: _, ...item }) => item),
    })),
    route(platform.publisherCommitments.issue, ({ params, query, body }) => {
      const { tenant, list } = of(params.id);
      if (list.some((item) => item.appVersion === query.appVersion))
        throw new MockProblem('resource.already_exists');
      const issued = { id: uuid(), ...query };
      list.unshift({ ...issued, issuedBy: 'Lina Aït Saïd', sha256: sha(), bytes: body });
      log('super-admin.commitment.issued', tenant, { after: { ...query } });
      return issued;
    }),
    route(platform.publisherCommitments.document, ({ params }) => {
      const found = of(params.id).list.find((item) => item.id === params.commitmentId);
      if (!found) throw new MockProblem('resource.not_found');
      return {
        name: `engagement-zaki-${found.appVersion}.pdf`,
        mimeType: 'application/pdf',
        bytes: found.bytes,
      };
    }),
  ];
}

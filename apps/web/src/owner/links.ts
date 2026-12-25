import { api, parseAlert, type Endpoint } from '@zaki/contracts';
import { hrefOf } from '../sales/documents.js';

/** Where the document or the check behind an alert is, for a person who may open it. */
export function alertHref(
  alert: api.OwnerAlert,
  can: (endpoint: Endpoint) => boolean,
): string | undefined {
  const facts = parseAlert(alert);
  if (!facts) return undefined;
  if (facts.code === 'BOUNCED_CHECK') {
    return can(api.checks.list) ? `/treasury/checks/${facts.data.instrumentId}` : undefined;
  }
  if (!('documentId' in facts.data) || !can(api.salesDocuments.get)) return undefined;
  return hrefOf({ type: facts.data.documentType, id: facts.data.documentId });
}

import { api, parseAlert, type Endpoint } from '@zaki/contracts';
import { hrefOf } from '../sales/documents.js';

/** Where the paper behind an alert is, for a person who may open it. */
export function alertHref(
  alert: api.OwnerAlert,
  can: (endpoint: Endpoint) => boolean,
): string | undefined {
  const facts = parseAlert(alert);
  if (!facts || !('documentId' in facts.data) || !can(api.salesDocuments.get)) return undefined;
  return hrefOf({ type: facts.data.documentType, id: facts.data.documentId });
}

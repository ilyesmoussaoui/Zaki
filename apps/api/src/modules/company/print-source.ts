import type { PrintPartyInput } from '@zaki/print';
import type { TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';
import type { Files } from '../../platform/storage/index.js';
import { readCompany } from './repository.js';

/** The company as it stands today, for documents that did not freeze their own parties. */
export const companyPrintSource =
  (files: Files) =>
  async (
    tx: TenantTx,
    ctx: DossierContext,
  ): Promise<{ party: PrintPartyInput; logo: string | null }> => {
    const profile = await readCompany(tx, ctx);
    const logo = profile.logoFileId ? await files.read(tx, ctx.tenantId, profile.logoFileId) : null;
    return {
      party: {
        legalName: profile.legalName,
        legalNameAr: profile.legalNameAr,
        legalForm: profile.legalForm,
        activity: profile.activityLabel,
        address: profile.address,
        addressAr: profile.addressAr,
        rc: profile.rc,
        nif: profile.nif,
        nis: profile.nis,
        ai: profile.ai,
        shareCapital: profile.shareCapital,
        phone: profile.phone,
        email: profile.email,
      },
      logo: logo && `data:${logo.mimeType};base64,${Buffer.from(logo.bytes).toString('base64')}`,
    };
  };

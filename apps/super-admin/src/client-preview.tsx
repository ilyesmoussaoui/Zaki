import type { EntitlementSnapshot } from '@zaki/contracts';
import {
  ENTRY_KEYS,
  INVOICE_COLUMNS,
  INVOICE_EXTRAS,
  Kbd,
  visibleParts,
  visibleSections,
} from '@zaki/ui';
import { useT } from './messages.js';

/**
 * The client's invoice screen in miniature. It is drawn from the list the ERP itself uses to
 * build its menus, columns and keys, so it shows what the client will really get.
 */
export function ClientPreview({ snapshot }: { snapshot: EntitlementSnapshot }) {
  const t = useT();
  const access = { snapshot, permissions: null };
  const extras = visibleParts(INVOICE_EXTRAS, access);
  return (
    <div className="bg-sheet" data-testid="client-preview">
      <div className="flex flex-wrap gap-x-3.5 gap-y-1 bg-carbon-deep px-3 py-2.5 text-[13.5px] text-carbon-wash">
        <b className="font-semibold text-sheet">Zaki</b>
        {visibleSections(access).map((section) => (
          <span key={section.key}>{t(section.label)}</span>
        ))}
      </div>
      <p className="px-3 pt-3.5 pb-3 text-[20px] font-semibold">{t('preview.invoice')}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 border-y border-ink px-3 py-2.5 text-[13px] text-ink2">
        {visibleParts(INVOICE_COLUMNS, access).map((column) => (
          <span key={column.key}>{t(column.label)}</span>
        ))}
      </div>
      {extras.length > 0 && (
        <div className="grid gap-1 p-3 text-[13.5px]">
          {extras.map((extra) => (
            <span key={extra.key}>{t(extra.label)}</span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-2 bg-well p-3 text-[13px]">
        {visibleParts(ENTRY_KEYS, access).map((key) => (
          <span key={key.combo} className="flex items-center gap-1.5">
            <Kbd combo={key.combo} />
            {t(key.label)}
          </span>
        ))}
      </div>
    </div>
  );
}

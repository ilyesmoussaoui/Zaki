import { Figure } from '@zaki/ui';
import type { ResponseOf, api } from '@zaki/contracts';
import { algiersDate, formatDate } from '@zaki/i18n';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

export type Company = ResponseOf<typeof api.financialStatements.get>['company'];

/**
 * What the printer gets instead of the screen. Decree 09-110, article 16: each page names the
 * company, the statement and its date, and says whether it is provisional. The numbers of the
 * pages come from the stylesheet.
 */
export function Paper({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
  return createPortal(
    <div data-print={wide ? 'wide' : ''} className="hidden print:block">
      {children}
    </div>,
    document.body,
  );
}

export function PaperPage({
  title,
  dates,
  company,
  provisional,
  children,
}: {
  title: string;
  dates: string;
  company: Company | undefined;
  provisional: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const name = useNames();
  return (
    <section className="break-after-page text-[11px] last:break-after-auto">
      <header className="mb-3 flex items-start justify-between gap-6">
        <div>
          {company && (
            <>
              <p className="text-[15px] font-semibold">
                <bdi>{name(company.legalName, company.legalNameAr)}</bdi>
              </p>
              <p>
                <bdi>{company.address}</bdi>
              </p>
              <p>
                {t('legal.nif')} <Figure>{company.nif}</Figure>
                <span className="ms-4">
                  {t('legal.rc')} <Figure>{company.rc}</Figure>
                </span>
              </p>
            </>
          )}
        </div>
        <div className="text-end">
          <h1 className="text-[19px]">{title}</h1>
          <p>{dates}</p>
          <p>
            <b className="font-semibold">{t(provisional ? 'state.provisional' : 'state.final')}</b>
            <span className="ms-3">
              {t('statements.printed', { date: formatDate(algiersDate(new Date())) })}
            </span>
          </p>
        </div>
      </header>
      {children}
    </section>
  );
}

import {
  Amount,
  Box,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  LoadingLine,
  NetPanel,
  Quantity,
  useShortcuts,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useApi } from '../api.js';
import { DIRECTORY } from '../clients/draft.js';
import { isNegative, isPositive } from '../decimal.js';
import { SUPPLIERS } from '../purchases/documents.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { Movements } from './movements.js';
import { DEPOSITS, sizeOf } from './parts.js';
import { RecordDialog } from './record-dialog.js';

/** One client or supplier: what stands between us in crates, and how it came to that. */
export function PartnerFile({ id }: { id: string }) {
  const query = useApi(api.packagingDeposits.ofPartner, { params: { id } });
  if (query.data) return <PartnerSheet partner={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && (
        <ErrorNotice
          className="m-5"
          error={query.error}
          onRetry={() => {
            void query.refetch();
          }}
        />
      )}
    </div>
  );
}

function PartnerSheet({ partner }: { partner: Api.PartnerDeposits }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  // Whoever was just chosen from the list of names came to record something.
  const [recording, setRecording] = useState(() =>
    new URLSearchParams(window.location.search).has('record'),
  );
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(DEPOSITS);
      },
    },
  ]);
  const theirs = partner.items.filter((item) => isPositive(item.quantity));
  const ours = partner.items.filter((item) => isNegative(item.quantity));
  return (
    <>
      <Workspace
        aside={
          <>
            {partner.items.length === 0 && (
              <Box title={t('partner.balance')}>
                <p className="text-ink2">{t('partner.even')}</p>
              </Box>
            )}
            {(
              [
                ['partner.theyHold', theirs],
                ['partner.weHold', ours],
              ] as const
            ).map(
              ([title, items]) =>
                items.length > 0 && (
                  <Box key={title} title={t(title)}>
                    {items.map((item) => (
                      <Line
                        key={item.returnableId}
                        label={name(item.nameFr, item.nameAr)}
                        note={<Amount value={sizeOf(item.amount)} unit />}
                      >
                        <Quantity value={sizeOf(item.quantity)} className="font-semibold" />
                      </Line>
                    ))}
                  </Box>
                ),
            )}
            {partner.items.length > 0 && (
              <NetPanel
                label={t(isNegative(partner.amount) ? 'partner.netOwed' : 'partner.net')}
                below={t('dza')}
              >
                {formatAmount(sizeOf(partner.amount))}
              </NetPanel>
            )}
          </>
        }
      >
        <div className="px-6 pt-5 pb-4">
          <p className="text-ink2">{t('partner.title')}</p>
          <h1 className="text-title">
            <bdi>{partner.partnerName}</bdi>
          </h1>
          <p className="mt-1 flex flex-wrap gap-3">
            <Figure className="text-ink2">{partner.partnerCode}</Figure>
            {partner.isClient && can(api.clients.get) && (
              <GoLink href={`${DIRECTORY}/${partner.partnerId}`}>{t('partner.openClient')}</GoLink>
            )}
            {partner.isSupplier && can(api.suppliers.get) && (
              <GoLink href={`${SUPPLIERS}/${partner.partnerId}`}>
                {t('partner.openSupplier')}
              </GoLink>
            )}
          </p>
        </div>
        <div className="px-6 pb-8">
          <Movements partnerId={partner.partnerId} />
        </div>
      </Workspace>
      {can(api.packagingDeposits.record) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setRecording(true);
          }}
        >
          {t('record.title')}
        </PrimaryAction>
      )}
      {recording && can(api.packagingDeposits.record) && (
        <RecordDialog
          partner={partner}
          onClose={() => {
            setRecording(false);
          }}
        />
      )}
    </>
  );
}

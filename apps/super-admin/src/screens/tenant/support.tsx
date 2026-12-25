import { platform } from '@zaki/contracts';
import {
  Button,
  Chip,
  DataTable,
  EmptyState,
  ErrorNotice,
  InstantText,
  Section,
  TextAreaField,
  type Column,
} from '@zaki/ui';
import { useState } from 'react';
import type { z } from 'zod';
import { useAction, useApi } from '../../api.js';
import { useT } from '../../messages.js';

type Session = z.output<typeof platform.impersonation>;
const MINIMUM = 10;

export function SupportTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const params = { id: tenant.id };
  const history = useApi(platform.impersonations.list, { params });
  const start = useAction(platform.impersonations.start, {
    refresh: [platform.impersonations.list],
  });
  const end = useAction(platform.impersonations.end, { refresh: [platform.impersonations.list] });
  const now = new Date().toISOString();
  const active = (row: Session) => row.endedAt === null && row.expiresAt > now;
  const short = reason.trim().length < MINIMUM;

  const columns: Column<Session>[] = [
    {
      key: 'at',
      header: t('support.startedAt'),
      share: 1.2,
      cell: (row) => <InstantText value={row.startedAt} />,
    },
    { key: 'agent', header: t('support.agent'), share: 1.2, cell: (row) => row.agent },
    {
      key: 'reason',
      header: t('field.reason'),
      share: 3,
      cell: (row) => <span title={row.reason}>{row.reason}</span>,
    },
    {
      key: 'state',
      header: t('tenants.status'),
      share: 1.6,
      cell: (row) =>
        active(row) ? (
          <span className="flex items-center gap-3">
            <Chip tone="sel">{t('support.active')}</Chip>
            <Button
              variant="quiet"
              onClick={() => {
                end.mutate({ params: { id: row.id } });
              }}
            >
              {t('support.end')}
            </Button>
          </span>
        ) : (
          <Chip>{t('support.ended')}</Chip>
        ),
    },
  ];

  return (
    <div className="flex flex-1 flex-wrap">
      <div className="min-w-0 flex-[999_1_600px] px-7 pt-6 pb-10">
        <Section title={t('support.history')} hint={t('support.historyHint')} ruled={false}>
          <DataTable
            label={t('support.history')}
            columns={columns}
            rows={history.data?.items}
            rowKey={(row) => row.id}
            loading={history.isFetching}
            empty={<EmptyState title={t('support.empty')}>{t('support.emptyHint')}</EmptyState>}
          />
        </Section>
      </div>
      <aside className="min-w-0 flex-[1_1_390px] bg-desk px-7 pt-6 pb-10">
        <h2 className="text-name">{t('tab.support')}</h2>
        <p className="mt-1 mb-4 text-ink2">{t('support.hint')}</p>
        <form
          noValidate
          className="grid gap-4 bg-sheet p-4"
          onSubmit={(event) => {
            event.preventDefault();
            setAttempted(true);
            if (short) return;
            // Opened by the click itself, or the browser would block it as a pop-up.
            const view = window.open('about:blank', '_blank');
            start.mutate(
              { params, body: { reason: reason.trim() } },
              {
                onSuccess: (answer) => {
                  setReason('');
                  setAttempted(false);
                  if (view) view.location.href = answer.redirectTo;
                },
                onError: () => view?.close(),
              },
            );
          }}
        >
          {start.error && <ErrorNotice error={start.error} />}
          <TextAreaField
            label={t('field.reason')}
            hint={t('support.reasonHint')}
            value={reason}
            error={attempted && short ? t('field.tooShort', { min: MINIMUM }) : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <Button type="submit" variant="primary" busy={start.isPending}>
            {t('support.open')}
          </Button>
        </form>
      </aside>
    </div>
  );
}

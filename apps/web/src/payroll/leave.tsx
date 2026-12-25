import { api, type api as Api } from '@zaki/contracts';
import {
  Button,
  Chip,
  DataTable,
  DateText,
  EmptyState,
  ErrorNotice,
  PageHead,
  Quantity,
  Segmented,
  type Column,
  type Tone,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { PayrollDesk } from './frame.js';
import { RequestLeave } from './leave-dialog.js';
import { useT } from './messages.js';

type Status = Api.LeaveRequest['status'];
const TONES: Record<Status, Tone> = {
  REQUESTED: 'warn',
  APPROVED: 'ok',
  REFUSED: 'bad',
  CANCELLED: 'mute',
};

export function Leave() {
  const t = useT();
  const { can } = useSession();
  const [status, setStatus] = useState<Status | 'ALL'>('ALL');
  const [asking, setAsking] = useState(false);
  const list = useApiPages(api.leaves.list, { query: status === 'ALL' ? {} : { status } });
  const decide = useAction(api.leaves.decide, {
    refresh: [api.leaves.list, api.attendance.month, api.employees.get],
  });
  const mayDecide = can(api.leaves.decide);
  const answer = (item: Api.LeaveRequest, verdict: 'APPROVED' | 'REFUSED' | 'CANCELLED') => (
    <button
      type="button"
      disabled={decide.isPending}
      className="font-medium text-carbon underline underline-offset-3"
      onClick={() => {
        decide.mutate({
          params: { id: item.id },
          body: { status: verdict, version: item.version },
        });
      }}
    >
      {t(`leaveAction.${verdict}`)}
    </button>
  );
  const columns: Column<Api.LeaveRequest>[] = [
    {
      key: 'name',
      header: t('column.employee'),
      share: 2.4,
      cell: (item) => (
        <span className="font-semibold">
          <bdi>{item.employeeName}</bdi>
        </span>
      ),
    },
    {
      key: 'kind',
      header: t('leave.kind'),
      share: 1.8,
      cell: (item) => t(`leaveKind.${item.kind}`),
    },
    {
      key: 'dates',
      header: t('leave.dates'),
      share: 2,
      cell: (item) => (
        <>
          <DateText value={item.startsOn} /> – <DateText value={item.endsOn} />
        </>
      ),
    },
    {
      key: 'days',
      header: t('column.days'),
      share: 0.7,
      figure: true,
      cell: (item) => <Quantity value={item.days} />,
    },
    {
      key: 'note',
      header: t('field.note'),
      share: 1.7,
      cell: (item) => item.note && <bdi className="text-ink2">{item.note}</bdi>,
    },
    {
      key: 'status',
      header: t('leave.status'),
      share: 1.1,
      cell: (item) => <Chip tone={TONES[item.status]}>{t(`leaveStatus.${item.status}`)}</Chip>,
    },
    ...(mayDecide
      ? [
          {
            key: 'action',
            header: '',
            share: 1.6,
            pinned: true,
            cell: (item: Api.LeaveRequest) => (
              <span className="flex justify-end gap-4">
                {item.status === 'REQUESTED' && (
                  <>
                    {answer(item, 'REFUSED')}
                    {answer(item, 'APPROVED')}
                  </>
                )}
                {item.status === 'APPROVED' && answer(item, 'CANCELLED')}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <PayrollDesk>
      <div className="flex-1 bg-sheet px-6 pt-5 pb-8">
        <PageHead title={t('page.payroll.leave')} />
        <div className="my-4">
          <Segmented
            label={t('leave.status')}
            value={status}
            options={(['ALL', 'REQUESTED', 'APPROVED', 'REFUSED'] as const).map((value) => ({
              value,
              label: t(`leaveFilter.${value}`),
            }))}
            onChange={setStatus}
          />
        </div>
        {decide.error && <ErrorNotice className="mb-4" error={decide.error} />}
        {list.error ? (
          <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <DataTable
            minWidth={920}
            label={t('page.payroll.leave')}
            columns={columns}
            rows={list.items}
            rowKey={(item) => item.id}
            loading={list.isFetching}
            empty={<EmptyState title={t('leave.none')}>{t('leave.noneHint')}</EmptyState>}
          />
        )}
        {list.hasNextPage && (
          <Button
            className="mt-4"
            busy={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {t('action.loadMore')}
          </Button>
        )}
      </div>
      {can(api.leaves.request) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setAsking(true);
          }}
        >
          {t('leave.request')}
        </PrimaryAction>
      )}
      {asking && (
        <RequestLeave
          onClose={() => {
            setAsking(false);
          }}
        />
      )}
    </PayrollDesk>
  );
}

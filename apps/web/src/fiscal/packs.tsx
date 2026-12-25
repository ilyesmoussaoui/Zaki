import {
  Button,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  InstantText,
  Segmented,
  type Column,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { algiersDate, formatQuantity } from '@zaki/i18n';
import { useEffect, useState } from 'react';
import { useAction, useApiPages } from '../api.js';
import { problemOf } from '@zaki/ui';
import { useSession } from '../session.js';
import { useDownload } from '../shared/download.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import type { Pack } from './types.js';

const inProgress = (pack: Pack) => pack.status === 'QUEUED' || pack.status === 'RUNNING';

/** Bytes as people say them, with one decimal, without a float. */
function sizeOf(bytes: number): string {
  const [unit, label] = bytes >= 1_000_000 ? [1_000_000, 'Mo'] : [1000, 'Ko'];
  const tenths = Math.max(1, Math.round((bytes * 10) / unit));
  return `${formatQuantity(`${Math.floor(tenths / 10)}.${tenths % 10}`)} ${label}`;
}

/** What an inspector is handed: every record of a period, and the proof that nothing moved. */
export function AuditPacks() {
  const t = useT();
  const { can } = useSession();
  const { busy, download } = useDownload();
  const [asking, setAsking] = useState(false);
  const list = useApiPages(api.auditPacks.list, { query: {} });
  const waiting = list.items?.some(inProgress) ?? false;
  const { refetch } = list;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void refetch(), 2500);
    return () => {
      clearInterval(timer);
    };
  }, [waiting, refetch]);
  const columns: Column<Pack>[] = [
    {
      key: 'period',
      header: t('pack.period'),
      share: 1.9,
      cell: (row) => (
        <span className="font-semibold">
          <DateText value={row.periodStart} /> – <DateText value={row.periodEnd} />
        </span>
      ),
    },
    {
      key: 'asked',
      header: t('pack.asked'),
      share: 1.9,
      cell: (row) => (
        <span className="block leading-snug">
          <InstantText value={row.requestedAt} />
          {row.requestedBy && (
            <span className="block truncate text-label text-ink2">
              <bdi>{row.requestedBy}</bdi>
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'manifest',
      header: t('pack.manifest'),
      share: 4,
      cell: (row) =>
        row.manifestSha256 ? (
          <Figure className="block! py-1.5 text-label leading-snug break-all whitespace-normal! rtl:text-right">
            {row.manifestSha256}
          </Figure>
        ) : (
          <span className={row.status === 'FAILED' ? 'text-stamp' : 'text-ink2'}>
            {t(`pack.${row.status}`)}
          </span>
        ),
    },
    {
      key: 'keep',
      header: t('pack.keepUntil'),
      share: 1.2,
      cell: (row) => row.status === 'READY' && <DateText value={row.retainUntil} />,
    },
    {
      key: 'file',
      header: <span className="sr-only">{t('pack.download')}</span>,
      share: 1.6,
      pinned: true,
      cell: (row) =>
        row.file && (
          <button
            type="button"
            disabled={busy}
            className="font-medium text-carbon underline underline-offset-3"
            onClick={() => {
              void download(api.auditPacks.file, { params: { id: row.id } });
            }}
          >
            {t('pack.download')}{' '}
            <span className="figure text-label text-ink2">{sizeOf(row.file.sizeBytes)}</span>
          </button>
        ),
    },
  ];
  return (
    <LedgerPage title={t('page.fiscal.dgi-export')} hint={t('pack.hint')}>
      <PagedTable
        // Asking again every few seconds is not worth a moving bar.
        pages={waiting ? { ...list, isFetching: false } : list}
        minWidth={1000}
        label={t('page.fiscal.dgi-export')}
        columns={columns}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('pack.none')}>{t('pack.noneHint')}</EmptyState>}
      />
      {(list.items?.length ?? 0) > 0 && (
        <p className="mt-4 max-w-[80ch] text-ink2">{t('pack.compare')}</p>
      )}
      {can(api.auditPacks.request) && (
        <PrimaryAction
          onRun={() => {
            setAsking(true);
          }}
        >
          {t('pack.new')}
        </PrimaryAction>
      )}
      {asking && (
        <RequestDialog
          onClose={() => {
            setAsking(false);
          }}
        />
      )}
    </LedgerPage>
  );
}

type Preset = 'year' | 'last' | 'other';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function RequestDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const today = algiersDate(new Date());
  const thisYear = Number(today.slice(0, 4));
  const [preset, setPreset] = useState<Preset>('last');
  const [from, setFrom] = useState(`${thisYear}-01-01`);
  const [to, setTo] = useState(today);
  const [tried, setTried] = useState(false);
  const period =
    preset === 'last'
      ? { periodStart: `${thisYear - 1}-01-01`, periodEnd: `${thisYear - 1}-12-31` }
      : preset === 'year'
        ? { periodStart: `${thisYear}-01-01`, periodEnd: today }
        : { periodStart: from, periodEnd: to };
  const request = useAction(api.auditPacks.request, {
    refresh: [api.auditPacks.list],
    onDone: onClose,
  });
  const refused = request.error ? problemOf(request.error).fields?.[0]?.code : undefined;
  const wrong = !DAY.test(from)
    ? 'badStart'
    : !DAY.test(to) || to < from
      ? 'badEnd'
      : to > today
        ? 'future'
        : null;
  const endError =
    tried && preset === 'other' && wrong && wrong !== 'badStart'
      ? t(`pack.${wrong}`)
      : refused === 'period_too_long'
        ? t('pack.tooLong')
        : refused === 'in_future'
          ? t('pack.future')
          : undefined;
  return (
    <Dialog
      title={t('pack.new')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (preset === 'other' && wrong) return;
        request.mutate({ body: period });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={request.isPending}>
            {t('pack.build')}
          </Button>
        </>
      }
    >
      {request.error && !endError && <ErrorNotice error={request.error} />}
      <Segmented<Preset>
        label={t('pack.period')}
        value={preset}
        options={[
          { value: 'last', label: String(thisYear - 1) },
          { value: 'year', label: String(thisYear) },
          { value: 'other', label: t('pack.other') },
        ]}
        onChange={setPreset}
      />
      {preset === 'other' ? (
        <div className="grid grid-cols-2 gap-4">
          <DateField
            label={t('pack.from')}
            value={from}
            error={tried && wrong === 'badStart' ? t('field.invalid') : undefined}
            onChange={setFrom}
          />
          <DateField label={t('pack.to')} value={to} error={endError} onChange={setTo} />
        </div>
      ) : (
        <p>
          <DateText value={period.periodStart} /> – <DateText value={period.periodEnd} />
        </p>
      )}
      <p className="text-ink2">{t('pack.contents')}</p>
    </Dialog>
  );
}

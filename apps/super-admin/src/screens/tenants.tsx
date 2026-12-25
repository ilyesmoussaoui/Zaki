import { platform, PRESET_CODES } from '@zaki/contracts';
import { WILAYAS } from '@zaki/i18n';
import {
  Button,
  Chip,
  Count,
  DataTable,
  DateText,
  EmptyState,
  ErrorNotice,
  Kbd,
  Link,
  PageHead,
  buttonClass,
  textLink,
  useLocale,
  useShortcuts,
  type Column,
  SearchField,
} from '@zaki/ui';
import { useDeferredValue, useState } from 'react';
import { useLocation } from 'wouter';
import type { z } from 'zod';
import { can, useApi, useApiPages } from '../api.js';
import { useT } from '../messages.js';
import { useMe } from '../session.js';
import { RenewalChip, STATUS_TONE } from '../status.js';

type Summary = z.output<typeof platform.tenantSummary>;
type Status = Summary['status'];

const FILTERS = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'PROSPECT', 'ARCHIVED'] as const;

export function TenantsScreen() {
  const t = useT();
  const me = useMe();
  const { locale } = useLocale();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const [preset, setPreset] = useState('');
  const q = useDeferredValue(typed.trim());
  const mayCreate = can(me, platform.tenants.create);

  const list = useApiPages(platform.tenants.list, {
    query: {
      ...(q ? { q } : {}),
      ...(status ? { status } : {}),
      ...(preset ? { preset: preset as (typeof PRESET_CODES)[number] } : {}),
    },
  });

  useShortcuts([
    ...(mayCreate
      ? [
          {
            combo: 'F3',
            label: t('tenants.new'),
            run: () => {
              navigate('/tenants/new');
            },
          },
        ]
      : []),
  ]);

  const columns: Column<Summary>[] = [
    { key: 'name', header: t('tenants.client'), share: 3.2, cell: (row) => row.displayName },
    {
      key: 'preset',
      header: t('tenants.preset'),
      share: 1.5,
      cell: (row) => (row.preset ? t(`preset.${row.preset as (typeof PRESET_CODES)[number]}`) : ''),
    },
    {
      key: 'status',
      header: t('tenants.status'),
      share: 1.6,
      cell: (row) => <Chip tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Chip>,
    },
    {
      key: 'wilaya',
      header: t('legal.wilaya'),
      share: 1.6,
      cell: (row) => row.wilayaCode && WILAYAS[row.wilayaCode]?.[locale === 'ar' ? 'ar' : 'fr'],
    },
    {
      key: 'mode',
      header: t('tenants.mode'),
      share: 1.3,
      cell: (row) => t(`mode.${row.deploymentMode}`),
    },
    {
      key: 'users',
      header: t('tenants.users'),
      figure: true,
      share: 1.1,
      cell: (row) =>
        row.users && (
          <span className="figure">
            <Count value={row.users.used} />
            <span className="text-ink3">
              {' / '}
              {row.users.limit ?? '∞'}
            </span>
          </span>
        ),
    },
    {
      key: 'renews',
      header: t('tenants.renews'),
      figure: true,
      share: 1.4,
      cell: (row) => row.renewsOn && <DateText value={row.renewsOn} />,
    },
  ];

  const filtered = Boolean(q || status || preset);
  return (
    <div className="flex flex-1 flex-wrap">
      <section className="min-w-0 flex-[999_1_640px] px-7 pt-6 pb-10">
        <PageHead
          title={t('nav.tenants')}
          action={
            mayCreate && (
              <Link href="/tenants/new" className={buttonClass('primary')}>
                <Kbd combo="F3" />
                {t('tenants.new')}
              </Link>
            )
          }
        />
        <div className="mt-5 mb-4 flex flex-wrap items-center gap-3">
          <SearchField label={t('tenants.search')} value={typed} onChange={setTyped} />
          <select
            aria-label={t('tenants.preset')}
            value={preset}
            className="h-(--control) rounded-paper border border-ink3 bg-sheet px-2.5"
            onChange={(event) => {
              setPreset(event.target.value);
            }}
          >
            <option value="">{t('tenants.allPresets')}</option>
            {PRESET_CODES.map((code) => (
              <option key={code} value={code}>
                {t(`preset.${code}`)}
              </option>
            ))}
          </select>
          <select
            aria-label={t('tenants.status')}
            value={status}
            className="h-(--control) rounded-paper border border-ink3 bg-sheet px-2.5"
            onChange={(event) => {
              setStatus(FILTERS.find((item) => item === event.target.value) ?? '');
            }}
          >
            <option value="">{t('tenants.allStatuses')}</option>
            {FILTERS.map((item) => (
              <option key={item} value={item}>
                {t(`status.${item}`)}
              </option>
            ))}
          </select>
        </div>
        {list.error ? (
          <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <DataTable
            label={t('nav.tenants')}
            columns={columns}
            rows={list.items}
            rowKey={(row) => row.id}
            rowHref={(row) => `/tenants/${row.id}`}
            loading={list.isFetching}
            minWidth={820}
            empty={
              filtered ? (
                <EmptyState title={t('tenants.noMatch')}>{t('tenants.noMatchHint')}</EmptyState>
              ) : (
                <EmptyState title={t('tenants.empty')}>{t('tenants.emptyHint')}</EmptyState>
              )
            }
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
      </section>
      <Renewals />
    </div>
  );
}

/** What needs a phone call this month, the most urgent first. */
function Renewals() {
  const t = useT();
  const renewals = useApi(platform.subscriptions.renewals, { query: { withinDays: 30 } });
  return (
    <aside className="min-w-0 flex-[1_1_330px] bg-desk px-6 pt-6 pb-10">
      <h2 className="text-name">{t('renewals.title')}</h2>
      <p className="mt-1 mb-4 text-ink2">{t('renewals.hint')}</p>
      {renewals.error && <ErrorNotice error={renewals.error} />}
      {renewals.data?.items.length === 0 && <p className="bg-sheet p-4">{t('renewals.empty')}</p>}
      <ul className="grid gap-2">
        {renewals.data?.items.map((item) => (
          <li key={item.id} className="bg-sheet p-4">
            <div className="flex items-start justify-between gap-3">
              <Link
                href={`/tenants/${item.tenantId}/subscription`}
                className={`${textLink} font-semibold`}
              >
                {item.displayName}
              </Link>
              <RenewalChip renewal={item.renewal} />
            </div>
            <p className="mt-1.5 flex justify-between gap-3 text-ink2">
              <span>{t(`cycle.${item.billingCycle}`)}</span>
              <DateText value={item.renewsOn ?? item.currentPeriodEnd} />
            </p>
          </li>
        ))}
      </ul>
    </aside>
  );
}

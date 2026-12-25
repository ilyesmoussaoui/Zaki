import {
  Button,
  cx,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  Link,
  LoadingLine,
} from '@zaki/ui';
import { api, type PermissionKey, type ResponseOf } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { roles, useAction, useApi } from '../api.js';
import { isNegative } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { LedgerPage } from '../shared/ledger.js';
import { useT } from './messages.js';
import { JOURNALS, LEDGER, PERIODS, STATEMENTS, TRIAL_BALANCE } from './paths.js';
import { useMonthNames } from './range.js';

type Company = ResponseOf<typeof api.accountantPortal.get>['companies'][number];

/** Every company this accountant follows, and what waits in each. Nothing here can change. */
export function Portal() {
  const t = useT();
  const { can } = useSession();
  const [inviting, setInviting] = useState(false);
  const portal = useApi(api.accountantPortal.get, {});
  return (
    <LedgerPage
      title={t('portal.title')}
      hint={t('portal.hint')}
      action={
        can(roles.create) && (
          <Button
            onClick={() => {
              setInviting(true);
            }}
          >
            {t('portal.invite')}
          </Button>
        )
      }
    >
      <LoadingLine active={portal.isFetching} />
      {portal.error ? (
        <ErrorNotice error={portal.error} onRetry={() => void portal.refetch()} />
      ) : portal.data?.companies.length === 0 ? (
        <EmptyState title={t('portal.none')}>{t('portal.noneHint')}</EmptyState>
      ) : (
        <ul className="border-t border-ink">
          {portal.data?.companies.map((company) => (
            <CompanyRow key={company.dossierId} company={company} />
          ))}
        </ul>
      )}
      {inviting && (
        <InviteDialog
          onClose={() => {
            setInviting(false);
          }}
        />
      )}
    </LedgerPage>
  );
}

const PAGES = [
  ['portal.openBalance', TRIAL_BALANCE],
  ['portal.openLedger', LEDGER],
  ['portal.openStatements', STATEMENTS],
  ['portal.openPeriods', PERIODS],
] as const;

function CompanyRow({ company }: { company: Company }) {
  const t = useT();
  const name = useNames();
  const { me, dossier, openDossier } = useSession();
  const [, navigate] = useLocation();
  const own = me.dossiers.find(({ id }) => id === company.dossierId);
  const go = (path: string) => {
    if (dossier?.id !== company.dossierId) openDossier(company.dossierId);
    navigate(path);
  };
  const todo = [
    company.failed > 0 && {
      text: t('portal.failed', { count: company.failed }),
      bad: true,
      path: `${JOURNALS}?view=waiting`,
    },
    company.waiting > 0 && {
      text: t('portal.waiting', { count: company.waiting }),
      bad: false,
      path: `${JOURNALS}?view=waiting`,
    },
    company.drafts > 0 && {
      text: t('portal.drafts', { count: company.drafts }),
      bad: false,
      path: JOURNALS,
    },
  ].filter((item) => item !== false);
  return (
    <li className="border-b border-rule py-5">
      <div className="grid gap-x-10 gap-y-4 min-[1000px]:grid-cols-[1fr_440px]">
        <div className="min-w-0">
          <h2 className="text-[23px]">
            <bdi>{own ? name(own.legalName, own.legalNameAr) : company.dossierId}</bdi>
          </h2>
          {company.ready ? (
            <ul className="mt-2 grid gap-0.5">
              {todo.map((item) => (
                <li key={item.text}>
                  <button
                    type="button"
                    className={cx(
                      'text-start font-medium underline underline-offset-3',
                      item.bad ? 'text-stamp' : 'text-warn',
                    )}
                    onClick={() => {
                      go(item.path);
                    }}
                  >
                    {item.text}
                  </button>
                </li>
              ))}
              {todo.length === 0 && <li className="font-medium text-ok">{t('portal.upToDate')}</li>}
              {company.lastEntryDate && (
                <li className="text-ink2">
                  {t('portal.last')} <DateText value={company.lastEntryDate} />
                </li>
              )}
            </ul>
          ) : (
            <p className="mt-2 text-ink2">{t('portal.notReady')}</p>
          )}
        </div>
        {company.ready && (
          <div>
            <dl className="flex gap-8">
              <div>
                <dt className="text-label text-ink2">{t('portal.sales')}</dt>
                <dd className="figure text-[23px] leading-tight font-semibold rtl:text-right">
                  {formatAmount(company.sales)}
                </dd>
              </div>
              <div>
                <dt className="text-label text-ink2">
                  {t(isNegative(company.result) ? 'portal.loss' : 'portal.profit')}
                </dt>
                <dd
                  className={cx(
                    'figure text-[23px] leading-tight font-semibold rtl:text-right',
                    isNegative(company.result) && 'text-stamp',
                  )}
                >
                  {formatAmount(company.result.replace(/^-/, ''))}
                </dd>
              </div>
            </dl>
            <MonthStrip label={company.yearLabel} periods={company.periods} />
          </div>
        )}
      </div>
      {company.ready && (
        <div className="mt-4 flex flex-wrap gap-2">
          {PAGES.map(([label, path]) => (
            <Button
              key={path}
              className="h-9!"
              onClick={() => {
                go(path);
              }}
            >
              {t(label)}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

const CELL = {
  OPEN: 'bg-sheet text-ink2',
  CLOSED: 'bg-carbon-wash text-carbon-deep',
  LOCKED: 'bg-ink text-sheet',
} as const;

/** The year as twelve boxes, filled as its months are closed and locked. */
function MonthStrip({ label, periods }: { label: string | null; periods: Company['periods'] }) {
  const t = useT();
  const short = useMonthNames('short');
  const long = useMonthNames();
  const states = (['OPEN', 'CLOSED', 'LOCKED'] as const).filter((state) =>
    periods.some(({ status }) => status === state),
  );
  return (
    <div className="mt-3">
      <ol
        aria-label={t('portal.year', { year: label ?? '' })}
        className="flex border border-ink3 text-center text-[11px]"
      >
        {periods.map(({ startsOn, status }) => (
          <li
            key={startsOn}
            title={`${long(startsOn)} : ${t(`periods.${status}`)}`}
            className={cx(
              'min-w-0 flex-1 truncate border-s border-ink3 py-1 first:border-s-0',
              CELL[status],
            )}
          >
            {short(startsOn).replace('.', '').slice(0, 4)}
            <span className="sr-only"> {t(`periods.${status}`)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-1.5 flex flex-wrap gap-x-4 text-label text-ink2">
        <Figure>{label}</Figure>
        {states.map((state) => (
          <span key={state} className="flex items-center gap-1.5">
            <span aria-hidden className={cx('size-2.5 border border-ink3', CELL[state])} />
            {t(`periods.${state}`)}
          </span>
        ))}
      </p>
    </div>
  );
}

/** What an outside accountant may do: read everything, change nothing. */
const READER: readonly PermissionKey[] = ['accounting.entry.read', 'accounting.portal.read'];
const isReader = ({ permissions }: { permissions: readonly PermissionKey[] }) =>
  permissions.length === READER.length && READER.every((key) => permissions.includes(key));

function InviteDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const list = useApi(roles.list, {});
  const create = useAction(roles.create, { refresh: [roles.list] });
  const existing = list.data?.items.find(isReader);
  const ready = existing !== undefined;
  return (
    <Dialog
      title={t('portal.inviteTitle')}
      onClose={onClose}
      onSubmit={() => {
        if (list.data && !ready) {
          create.mutate({
            body: {
              code: 'COMPTABLE_EXTERNE',
              nameFr: 'Comptable externe',
              nameAr: 'محاسب خارجي',
              permissions: [...READER],
            },
          });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.close')}</Button>
          {!ready && (
            <Button type="submit" variant="primary" busy={create.isPending || !list.data}>
              {t('portal.inviteCreate')}
            </Button>
          )}
        </>
      }
    >
      {(create.error ?? list.error) && <ErrorNotice error={create.error ?? list.error} />}
      <p>{t('portal.inviteText')}</p>
      {ready ? (
        <>
          <p className="font-semibold text-ok">
            {t(create.isSuccess ? 'portal.inviteDone' : 'portal.inviteExists')}
          </p>
          <p>
            <Link
              href="/settings/users"
              className="font-medium text-carbon underline underline-offset-3"
            >
              {t('portal.inviteUsers')}
            </Link>
          </p>
        </>
      ) : (
        <p className="text-ink2">{t('portal.inviteNext')}</p>
      )}
    </Dialog>
  );
}

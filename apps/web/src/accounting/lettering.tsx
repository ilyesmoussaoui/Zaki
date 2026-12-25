import {
  Box,
  Button,
  Chip,
  cx,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  LoadingLine,
  NetPanel,
  Segmented,
  useShortcuts,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount, formatDate } from '@zaki/i18n';
import { useState } from 'react';
import { useAction, useApi, useApiPages } from '../api.js';
import { isNegative, isZero, subtract, sum } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { FilterSelect } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { Balance, Clip, Money } from './parts.js';
import { WithBooks } from './range.js';

export function Lettering() {
  return <WithBooks>{() => <LetteringPage />}</WithBooks>;
}

const AFTER_MATCH = [
  api.lettering.lines,
  api.lettering.partners,
  api.accountLedger.get,
  api.journalEntries.get,
];
const NOBODY = 'none';
type View = 'open' | 'matched';

function LetteringPage() {
  const t = useT();
  const name = useNames();
  const chart = useApi(api.glAccounts.list, {});
  const accounts = chart.data?.items.filter(
    (account) => account.isReconcilable && account.isPostable && account.used,
  );
  const [chosen, setChosen] = useState(() =>
    new URLSearchParams(window.location.search).get('account'),
  );
  const account =
    accounts?.find(({ id }) => id === chosen) ??
    accounts?.find(({ code }) => code.startsWith('411')) ??
    accounts?.[0];
  if (chart.error) {
    return (
      <div className="flex-1 bg-sheet p-6">
        <ErrorNotice error={chart.error} onRetry={() => void chart.refetch()} />
      </div>
    );
  }
  if (!accounts) return <LoadingLine active />;
  if (!account) {
    return (
      <div className="flex-1 bg-sheet px-6 pt-5">
        <h1 className="mb-4 text-title">{t('lettering.title')}</h1>
        <EmptyState title={t('lettering.none')}>{t('lettering.noAccount')}</EmptyState>
      </div>
    );
  }
  return (
    <AccountLettering
      key={account.id}
      account={account}
      select={
        <FilterSelect
          label={t('lettering.account')}
          value={account.id}
          options={accounts.map((item) => ({
            value: item.id,
            label: `${item.code} ${name(item.nameFr, item.nameAr)}`,
          }))}
          onChange={setChosen}
        />
      }
    />
  );
}

function AccountLettering({
  account,
  select,
}: {
  account: Api.GlAccount;
  select: React.ReactNode;
}) {
  const t = useT();
  const [view, setView] = useState<View>('open');
  const [picked, setPicked] = useState<string | null>(null);
  const partners = useApi(
    api.lettering.partners,
    { query: { accountId: account.id } },
    { keepPrevious: true },
  );
  const items = partners.data?.items ?? [];
  const keyOfPartner = (item: (typeof items)[number]) => item.partner?.id ?? NOBODY;
  const current = picked ?? (items[0] ? keyOfPartner(items[0]) : NOBODY);
  const partner = items.find((item) => keyOfPartner(item) === current)?.partner;
  const named = items.some((item) => item.partner !== null);
  return (
    <PartnerLines
      key={`${current} ${view}`}
      account={account}
      partnerId={current === NOBODY ? undefined : current}
      view={view}
      head={
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pt-5 pb-4">
          <div className="min-w-0">
            <h1 className="text-title">{t('lettering.title')}</h1>
            {partner && (
              <p className="mt-1 text-name font-semibold">
                <bdi>{partner.name}</bdi>
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {select}
            <Segmented<View>
              label={t('lettering.view')}
              value={view}
              options={(['open', 'matched'] as const).map((value) => ({
                value,
                label: t(`lettering.${value}`),
              }))}
              onChange={setView}
            />
          </div>
        </div>
      }
      aside={
        named && (
          <Box title={t('lettering.partners')}>
            {partners.error && <ErrorNotice error={partners.error} />}
            <ul className="-mx-2 max-h-[calc(100dvh-420px)] min-h-[160px] overflow-y-auto border-t border-rule2">
              {items.map((item) => {
                const key = keyOfPartner(item);
                return (
                  <li key={key} className="border-b border-rule2">
                    <button
                      type="button"
                      aria-pressed={key === current}
                      className={cx(
                        'block w-full px-2 py-2 text-start -outline-offset-2!',
                        key === current ? 'bg-carbon-wash' : 'hover:bg-well',
                      )}
                      onClick={() => {
                        setPicked(key);
                      }}
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <Clip className="font-medium">
                          {item.partner?.name ?? t('ledger.noPartner')}
                        </Clip>
                        <Balance value={item.balance} />
                      </span>
                      <span className="block text-label text-ink2">
                        {t('lettering.openLines', { count: item.openLines })},{' '}
                        {t('lettering.since', { date: formatDate(item.oldest) })}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Box>
        )
      }
    />
  );
}

function PartnerLines({
  account,
  partnerId,
  view,
  head,
  aside,
}: {
  account: Api.GlAccount;
  partnerId: string | undefined;
  view: View;
  head: React.ReactNode;
  aside: React.ReactNode;
}) {
  const t = useT();
  const toast = useToast();
  const { can } = useSession();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [partial, setPartial] = useState(false);
  const pages = useApiPages(api.lettering.lines, {
    query: { accountId: account.id, view, limit: 200, ...(partnerId ? { partnerId } : {}) },
  });
  const lines = pages.items ?? [];
  const mayWrite = can(api.lettering.create);
  const picked = lines.filter(({ id }) => chosen.has(id));
  const gap = subtract(
    sum(picked.map(({ debit }) => debit)),
    sum(picked.map(({ credit }) => credit)),
  );

  const match = useAction(api.lettering.create, {
    refresh: AFTER_MATCH,
    onDone: ({ code }) => {
      setPartial(false);
      setChosen(new Set());
      toast(t('lettering.done', { code }));
    },
  });
  const auto = useAction(api.lettering.auto, {
    refresh: AFTER_MATCH,
    onDone: ({ groups }) => {
      setChosen(new Set());
      toast(groups === 0 ? t('lettering.autoNone') : t('lettering.autoDone', { count: groups }));
    },
  });
  const undo = useAction(api.lettering.remove, { refresh: AFTER_MATCH });
  const run = () => {
    if (picked.length < 2) return;
    if (isZero(gap)) match.mutate({ body: { lineIds: picked.map(({ id }) => id) } });
    else setPartial(true);
  };
  const runAuto = () => {
    auto.mutate({ body: { accountId: account.id, ...(partnerId ? { partnerId } : {}) } });
  };
  const active = view === 'open' && mayWrite;
  useShortcuts(
    active && lines.length > 1 ? [{ combo: 'F8', label: t('lettering.auto'), run: runAuto }] : [],
  );
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };
  const error = pages.error ?? auto.error ?? undo.error ?? (partial ? null : match.error);

  return (
    <Workspace
      wide
      aside={
        <>
          {aside}
          {active && (
            <NetPanel
              tone={picked.length < 2 ? 'net' : isZero(gap) ? 'even' : 'gap'}
              label={
                picked.length === 0
                  ? t('lettering.pick')
                  : t('lettering.chosen', { count: picked.length })
              }
              below={
                picked.length < 2 ? t('dza') : t(isZero(gap) ? 'lettering.even' : 'lettering.gap')
              }
            >
              {formatAmount(isNegative(gap) ? gap.slice(1) : gap)}
            </NetPanel>
          )}
        </>
      }
    >
      {head}
      <div className="px-6 pb-8">
        {error && <ErrorNotice className="mb-4" error={error} />}
        {pages.items?.length === 0 ? (
          <EmptyState title={t(view === 'open' ? 'lettering.none' : 'lettering.noneMatched')}>
            {view === 'open' && t('lettering.noneHint')}
          </EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <LoadingLine active={pages.isFetching} />
            <table
              aria-label={t('lettering.title')}
              className="w-full min-w-[640px] table-fixed border-separate border-spacing-0"
            >
              <colgroup>
                <col className="w-[52px]" />
                <col className="w-[104px]" />
                <col className="w-[22%]" />
                <col />
                <col className="w-[15%]" />
                <col className="w-[15%]" />
                {view === 'matched' && mayWrite && <col className="w-[104px]" />}
              </colgroup>
              <thead>
                <tr className="text-label font-medium text-ink2 *:h-[30px] *:border-y *:border-ink *:px-2 *:font-medium">
                  <th scope="col" className="text-start">
                    {t('col.letter')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('col.date')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('col.reference')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('col.label')}
                  </th>
                  <th scope="col" className="figure-cell">
                    {t('side.debit')}
                  </th>
                  <th scope="col" className="figure-cell">
                    {t('side.credit')}
                  </th>
                  {view === 'matched' && mayWrite && (
                    <th scope="col">
                      <span className="sr-only">{t('lettering.undo')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody
                onKeyDown={(event) => {
                  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
                  if (step === 0) return;
                  const boxes = [...event.currentTarget.querySelectorAll('input')];
                  const next =
                    boxes[boxes.findIndex((box) => box === document.activeElement) + step];
                  if (!next) return;
                  event.preventDefault();
                  next.focus();
                }}
              >
                {lines.map((line, index) => {
                  const last = lines[index + 1]?.groupId !== line.groupId;
                  const opens = lines[index - 1]?.groupId !== line.groupId;
                  return (
                    <tr
                      key={line.id}
                      className={cx(
                        '*:h-9 *:truncate *:border-b *:px-2',
                        view === 'matched' && !last ? '*:border-transparent' : '*:border-rule2',
                        chosen.has(line.id) ? 'bg-carbon-wash' : 'hover:bg-well',
                        active && 'cursor-pointer',
                      )}
                      onClick={() => {
                        if (active) toggle(line.id);
                      }}
                    >
                      <td>
                        {active ? (
                          <input
                            type="checkbox"
                            className="block size-[18px] accent-carbon"
                            aria-label={t('lettering.select', {
                              reference: line.reference ?? line.number,
                            })}
                            checked={chosen.has(line.id)}
                            onClick={(event) => {
                              event.stopPropagation();
                            }}
                            onChange={() => {
                              toggle(line.id);
                            }}
                          />
                        ) : (
                          line.letter && <Figure className="font-semibold">{line.letter}</Figure>
                        )}
                      </td>
                      <td>
                        <DateText value={line.date} />
                      </td>
                      <td>
                        <Figure>{line.reference ?? line.number}</Figure>
                      </td>
                      <td>
                        <span className="flex items-center gap-2">
                          <Clip>{line.label}</Clip>
                          {line.partial && opens && (
                            <Chip tone="warn">{t('lettering.isPartial')}</Chip>
                          )}
                        </span>
                      </td>
                      <td className="figure-cell text-figure">
                        <Money value={line.debit} />
                      </td>
                      <td className="figure-cell text-figure">
                        <Money value={line.credit} />
                      </td>
                      {view === 'matched' && mayWrite && (
                        <td>
                          {opens && line.groupId !== null && (
                            <Button
                              variant="quiet"
                              className="h-8! text-body"
                              onClick={() => {
                                const { groupId, letter } = line;
                                if (groupId === null) return;
                                undo.mutate(
                                  { params: { id: groupId } },
                                  {
                                    onSuccess: () => {
                                      toast(t('lettering.undone', { code: letter ?? '' }));
                                    },
                                  },
                                );
                              }}
                            >
                              {t('lettering.undo')}
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pages.hasNextPage && (
          <Button
            className="mt-4"
            busy={pages.isFetchingNextPage}
            onClick={() => void pages.fetchNextPage()}
          >
            {t('action.loadMore')}
          </Button>
        )}
      </div>
      {active && lines.length > 1 && (
        <PrimaryAction busy={match.isPending || auto.isPending} onRun={run}>
          {t('lettering.match')}
        </PrimaryAction>
      )}
      {partial && (
        <ConfirmDialog
          title={t('lettering.partial')}
          confirm={t('lettering.match')}
          busy={match.isPending}
          error={match.error}
          onConfirm={() => {
            match.mutate({ body: { lineIds: picked.map(({ id }) => id), partial: true } });
          }}
          onClose={() => {
            match.reset();
            setPartial(false);
          }}
        >
          <p>{t('lettering.partialText')}</p>
        </ConfirmDialog>
      )}
    </Workspace>
  );
}

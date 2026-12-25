import {
  Box,
  Button,
  EmptyState,
  ErrorNotice,
  LoadingLine,
  NetPanel,
  useShortcuts,
  Workspace,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { algiersDate, formatAmount, formatDate } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';
import { Redirect, useLocation, useRoute } from 'wouter';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { useDownload } from '../shared/download.js';
import { monthBefore } from '../shared/period.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { DeclarationChecks, isBlocking } from './checks.js';
import { Entries } from './entries.js';
import { FiledFacts, FilingDialog } from './filing.js';
import { G50Sheet } from './g50-sheet.js';
import { TypedAmountDialog, type TypedLine } from './typed-amount.js';
import type { G50Month, G50Return } from './types.js';
import { MonthStrip, monthName, YearStep, type MonthState } from './months.js';
import { useT } from './messages.js';

export const G50_PATH = '/fiscal/g50';

/** `/fiscal/g50`, `/2026`, `/2026-12` or `/2026-12/SALES_TVA19`. */
export function G50() {
  const [, entries] = useRoute(`${G50_PATH}/:month/:line`);
  const [, one] = useRoute(`${G50_PATH}/:period`);
  if (entries) return <Entries key={entries.line} month={entries.month} line={entries.line} />;
  return <Declarations period={one?.period ?? null} />;
}

/** The first month still to be sent. When all are, the last one. */
const toDo = (months: readonly G50Month[], today: string): string | undefined =>
  months.find((item) => item.status !== 'FILED' && item.month < today.slice(0, 7))?.month ??
  months.at(-1)?.month;

function Declarations({ period }: { period: string | null }) {
  const t = useT();
  const today = algiersDate(new Date());
  // In January the return to prepare is the one of December.
  const year = Number((period ?? monthBefore(today, 1)).slice(0, 4));
  const list = useApi(api.g50.year, { query: { year } }, { keepPrevious: true });
  const months = list.data?.year === year ? list.data.months : undefined;
  const asked = period !== null && period.length === 7 ? period : undefined;
  const month =
    months && asked && months.some((item) => item.month === asked)
      ? asked
      : months && toDo(months, today);
  const stateOf = (name: string): MonthState | null => {
    const item = months?.find((other) => other.month === name);
    if (!item) return null;
    if (item.status !== 'OPEN') {
      return { text: t(`status.${item.status}`), tone: item.status === 'FILED' ? 'ok' : undefined };
    }
    if (item.month === today.slice(0, 7)) return { text: t('status.running') };
    if (item.dueDate && item.dueDate < today) return { text: t('status.late'), tone: 'bad' };
    return { text: t('status.OPEN') };
  };
  const head = (
    <>
      <div className="flex items-end justify-between gap-6 px-6 pt-5 pb-3">
        <h1 className="text-title">G50</h1>
        <YearStep
          year={year}
          latest={Number(today.slice(0, 4))}
          hrefOf={(other) => `${G50_PATH}/${other}`}
        />
      </div>
      <MonthStrip
        year={year}
        current={month ?? ''}
        hrefOf={(name) => `${G50_PATH}/${name}`}
        stateOf={stateOf}
      />
    </>
  );
  // A company that started this month has nothing for the year before.
  if (!period && months?.length === 0 && year < Number(today.slice(0, 4))) {
    return <Redirect to={`${G50_PATH}/${today.slice(0, 4)}`} replace />;
  }
  if (!month) {
    return (
      <Workspace>
        {head}
        <LoadingLine active={list.isFetching} />
        <div className="p-6">
          {list.error ? (
            <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            months && <EmptyState title={t('g50.none')}>{t('g50.noneHint')}</EmptyState>
          )}
        </div>
      </Workspace>
    );
  }
  return <MonthReturn key={month} month={month} head={head} months={months ?? []} />;
}

type Open = 'file' | 'rectify' | 'reopen' | TypedLine | null;

function MonthReturn({
  month,
  months,
  head,
}: {
  month: string;
  months: readonly G50Month[];
  head: ReactNode;
}) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<Open>(null);
  const { busy, download } = useDownload();
  const detail = useApi(api.g50.get, { params: { month } });
  const done = {
    refresh: [api.g50.year, api.g50.get, api.integrity.state],
    onDone: () => {
      setOpen(null);
    },
  };
  const ready = useAction(api.g50.markReady, done);
  const reopen = useAction(api.g50.reopen, done);
  const file = useAction(api.g50.file, done);
  const rectify = useAction(api.g50.rectify, done);
  const { data } = detail;
  const params = { month };
  const at = months.findIndex((item) => item.month === month);
  const go = (step: -1 | 1) => {
    const other = months[at + step];
    navigate(`${G50_PATH}/${other ? other.month : monthBefore(month, -step)}`);
  };
  const close = () => {
    setOpen(null);
  };
  // The months run from the reading edge, so the arrows follow them in Arabic too.
  const [earlier, later] =
    t.locale === 'ar' ? ['Alt+ArrowRight', 'Alt+ArrowLeft'] : ['Alt+ArrowLeft', 'Alt+ArrowRight'];
  useShortcuts([
    {
      combo: earlier,
      label: t('months.previous'),
      run: () => {
        go(-1);
      },
    },
    ...(at < months.length - 1
      ? [
          {
            combo: later,
            label: t('months.next'),
            run: () => {
              go(1);
            },
          },
        ]
      : []),
    ...(data && can(api.g50.export)
      ? [
          {
            combo: 'F8',
            label: t('action.excel'),
            run: () => {
              if (!busy) void download(api.g50.export, { params });
            },
          },
        ]
      : []),
  ]);
  const blocked = data ? isBlocking(data.checks) : true;
  const name = monthName(month, t.locale);
  return (
    <Workspace
      wide
      aside={
        data && (
          <>
            {data.checks.length > 0 && (
              <Box title={t(data.status === 'FILED' ? 'g50.since' : 'g50.before')}>
                <DeclarationChecks checks={data.checks} period={month} />
              </Box>
            )}
            <Box title={t('filing.title')}>
              {data.status === 'FILED' ? (
                <>
                  <FiledFacts {...data} />
                  {can(api.g50.rectify) && (
                    <Button
                      className="mt-3"
                      onClick={() => {
                        setOpen('rectify');
                      }}
                    >
                      {t('filing.rectify')}
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <p className="text-ink2">
                    {t(data.status === 'READY' ? 'g50.readyHint' : 'g50.openHint')}
                  </p>
                  {data.revision > 0 && (
                    <p className="mt-2 font-medium">
                      {t('filing.corrective', { number: data.revision })}
                    </p>
                  )}
                  {data.status === 'READY' && can(api.g50.reopen) && (
                    <Button
                      className="mt-3"
                      onClick={() => {
                        setOpen('reopen');
                      }}
                    >
                      {t('g50.reopen')}
                    </Button>
                  )}
                </>
              )}
            </Box>
            <NetPanel
              label={
                data.status === 'FILED'
                  ? t('g50.declared')
                  : t('g50.payBefore', { date: formatDate(data.dueDate) })
              }
              below={t('g50.dinars')}
            >
              {formatAmount(data.totals.toPay)}
            </NetPanel>
          </>
        )
      }
    >
      {head}
      <LoadingLine active={detail.isFetching} />
      {detail.error && (
        <ErrorNotice className="m-6" error={detail.error} onRetry={() => void detail.refetch()} />
      )}
      {ready.error && <ErrorNotice className="mx-6 mt-4" error={ready.error} />}
      {data && (
        <G50Sheet
          detail={data}
          name={name}
          onType={
            data.status === 'OPEN' && can(api.g50.adjust)
              ? (line) => {
                  setOpen(line);
                }
              : undefined
          }
        />
      )}
      {data && (
        <Actions
          detail={data}
          blocked={blocked}
          busy={ready.isPending}
          run={setOpen}
          ready={() => {
            ready.mutate({ params, body: { version: data.version } });
          }}
        />
      )}
      {data && open === 'file' && (
        <FilingDialog
          title={t('g50.fileTitle', { month: name })}
          busy={file.isPending}
          error={file.error}
          onClose={close}
          onFile={(deposit) => {
            file.mutate({ params, body: { version: data.version, ...deposit } });
          }}
        />
      )}
      {data && open === 'reopen' && (
        <ConfirmDialog
          title={t('g50.reopen')}
          confirm={t('g50.reopen')}
          busy={reopen.isPending}
          error={reopen.error}
          onClose={close}
          onConfirm={() => {
            reopen.mutate({ params, body: { version: data.version } });
          }}
        >
          <p>{t('g50.reopenHint')}</p>
        </ConfirmDialog>
      )}
      {open === 'rectify' && (
        <ReasonDialog
          title={t('filing.rectify')}
          confirm={t('filing.rectifyDo')}
          busy={rectify.isPending}
          error={rectify.error}
          onClose={close}
          onConfirm={(reason) => {
            rectify.mutate({ params, body: { reason } });
          }}
        >
          <p>{t('g50.rectifyHint')}</p>
        </ReasonDialog>
      )}
      {data && (open === 'OTHER_MANUAL' || open === 'CREDIT_BROUGHT_FORWARD') && (
        <TypedAmountDialog detail={data} line={open} onClose={close} />
      )}
    </Workspace>
  );
}

/** One step at a time: prepare the return, then record its receipt. */
function Actions({
  detail,
  blocked,
  busy,
  ready,
  run,
}: {
  detail: G50Return;
  blocked: boolean;
  busy: boolean;
  ready: () => void;
  run: (open: Open) => void;
}) {
  const t = useT();
  const { can } = useSession();
  if (detail.status === 'OPEN' && !blocked && can(api.g50.markReady)) {
    return (
      <PrimaryAction busy={busy} onRun={ready}>
        {t('g50.markReady')}
      </PrimaryAction>
    );
  }
  if (detail.status === 'READY' && can(api.g50.file)) {
    return (
      <PrimaryAction
        onRun={() => {
          run('file');
        }}
      >
        {t('filing.record')}
      </PrimaryAction>
    );
  }
  return null;
}

import { api, type api as Api } from '@zaki/contracts';
import { formatAmount, parseDecimalInput } from '@zaki/i18n';
import {
  Amount,
  AmountField,
  Box,
  Button,
  CheckField,
  Chip,
  cx,
  EmptyState,
  ErrorNotice,
  Figure,
  Link,
  LoadingLine,
  NetPanel,
  PageHead,
  Quantity,
  Rate,
  Segmented,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
} from '@zaki/ui';
import { useDeferredValue, useRef, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { call, useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useQuery } from '@tanstack/react-query';
import { PayrollDesk } from './frame.js';
import { useT } from './messages.js';

const HOME = '/payroll/rubriques';
const KINDS = ['EARNING', 'DEDUCTION', 'EMPLOYER_CHARGE', 'INFORMATION'] as const;
const METHODS = ['FIXED', 'RATE_OF_BASE', 'UNITS_TIMES_RATE', 'FORMULA'] as const;
const IRG = ['MONTHLY', 'OCCASIONAL', 'BACK_PAY', 'NONE'] as const;

export function Rubriques() {
  const t = useT();
  const [, params] = useRoute(`${HOME}/:id`);
  const query = useApi(api.rubriques.list, {});
  const data = query.data;
  const item = data?.items.find(({ id }) => id === params?.id);
  return (
    <PayrollDesk>
      {!data ? (
        <div className="flex-1 bg-sheet p-5">
          {query.error ? (
            <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <LoadingLine active />
          )}
        </div>
      ) : params && (item ?? params.id === 'new') ? (
        <Editor key={params.id} item={item} all={data.items} variables={data.variables} />
      ) : params ? (
        <div className="flex-1 bg-sheet p-5">
          <EmptyState title={t('rubrique.none')} />
        </div>
      ) : (
        <Catalogue items={data.items} loading={query.isFetching} />
      )}
    </PayrollDesk>
  );
}

function Catalogue({ items, loading }: { items: readonly Api.Rubrique[]; loading: boolean }) {
  const t = useT();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [archived, setArchived] = useState(false);
  const install = useAction(api.rubriques.installDefaults, {
    refresh: [api.rubriques.list],
    onDone: ({ created }) => {
      toast(
        created === 0 ? t('rubrique.nothingMissing') : t('rubrique.installed', { count: created }),
      );
    },
  });
  const shown = items.filter((item) => archived || item.archivedAt === null);
  const mayManage = can(api.rubriques.create);
  return (
    <div className="flex-1 bg-sheet px-6 pt-5 pb-8">
      <PageHead
        title={t('page.payroll.rubriques')}
        below={<p className="max-w-[72ch] text-ink2">{t('rubrique.hint')}</p>}
        action={
          mayManage &&
          items.length > 0 && (
            <Button
              variant="quiet"
              busy={install.isPending}
              onClick={() => {
                install.mutate({});
              }}
            >
              {t('rubrique.installMissing')}
            </Button>
          )
        }
      />
      {install.error && <ErrorNotice className="mt-4" error={install.error} />}
      <div className="mt-3">
        <LoadingLine active={loading} />
      </div>
      {items.length === 0 ? (
        <EmptyState
          title={t('rubrique.empty')}
          action={
            mayManage && (
              <Button
                busy={install.isPending}
                onClick={() => {
                  install.mutate({});
                }}
              >
                {t('rubrique.install')}
              </Button>
            )
          }
        >
          {t('rubrique.emptyHint')}
        </EmptyState>
      ) : (
        <div className="relative overflow-x-auto" tabIndex={-1}>
          <table
            aria-label={t('page.payroll.rubriques')}
            className="w-full table-fixed border-separate border-spacing-0"
            style={{ minInlineSize: 960 }}
          >
            <colgroup>
              {[7, 29, 28, 11, 14, 11].map((width, index) => (
                <col key={index} style={{ width: `${width}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {(
                  [
                    'rubrique.code',
                    'column.rubrique',
                    'rubrique.calculation',
                    'rubrique.contributory',
                    'rubrique.irg',
                    'rubrique.for',
                  ] as const
                ).map((key) => (
                  <th
                    key={key}
                    scope="col"
                    className="h-[30px] truncate border-y border-ink px-2 text-start text-label font-medium text-ink2 first:ps-0"
                  >
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            {KINDS.map((kind) => {
              const group = shown.filter((item) => item.kind === kind);
              if (group.length === 0) return null;
              return (
                <tbody key={kind}>
                  <tr>
                    <th
                      colSpan={6}
                      scope="colgroup"
                      className="border-b border-ink pt-4 pb-1.5 text-start text-[15px] font-semibold"
                    >
                      {t(`kindPlural.${kind}`)}
                    </th>
                  </tr>
                  {group.map((item) => (
                    <RubriqueRow key={item.id} item={item} />
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      {items.some((item) => item.archivedAt) && (
        <div className="mt-4">
          <CheckField
            label={t('rubrique.showArchived')}
            checked={archived}
            onChange={setArchived}
          />
        </div>
      )}
      {mayManage && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${HOME}/new`);
          }}
        >
          {t('rubrique.new')}
        </PrimaryAction>
      )}
    </div>
  );
}

const CELL = 'h-11 truncate border-b border-rule2 px-2 first:ps-0';

function RubriqueRow({ item }: { item: Api.Rubrique }) {
  const t = useT();
  const name = useNames();
  return (
    <tr
      className={cx(
        'relative hover:bg-well has-focus-visible:bg-carbon-wash',
        item.archivedAt && 'text-ink3',
      )}
    >
      <td className={CELL}>
        <Link
          href={`${HOME}/${item.id}`}
          aria-label={`${item.code} ${name(item.labelFr, item.labelAr)}`}
          className="font-semibold after:absolute after:inset-0 focus-visible:outline-none"
        >
          <Figure>{item.code}</Figure>
        </Link>
      </td>
      <td className={cx(CELL, 'font-semibold')}>
        <bdi>{name(item.labelFr, item.labelAr)}</bdi>
      </td>
      <td className={CELL}>
        <Calculation item={item} />
      </td>
      <td className={CELL}>{item.isContributory && <Chip tone="sel">CNAS</Chip>}</td>
      <td className={CELL}>
        {item.irgRule !== 'NONE' && (
          <Chip tone={item.irgRule === 'MONTHLY' ? 'sel' : 'warn'}>{t(`irg.${item.irgRule}`)}</Chip>
        )}
      </td>
      <td className={cx(CELL, 'text-ink2')}>
        {item.appliesToAll
          ? t('rubrique.everyone')
          : t('rubrique.people', { count: item.assigned })}
      </td>
    </tr>
  );
}

/** How the amount is found, the way an accountant would write it in the margin. */
function Calculation({ item }: { item: Api.Rubrique }) {
  const t = useT();
  const formula = item.formula && (
    <Figure className="text-[13.5px] text-ink2">{item.formula}</Figure>
  );
  if (item.method === 'FIXED')
    return item.value ? (
      <Amount value={item.value} />
    ) : (
      <span className="text-ink2">{t('rubrique.byPerson')}</span>
    );
  if (item.method === 'RATE_OF_BASE')
    return (
      <>
        {item.rate && <Rate value={item.rate} />} <span className="text-ink3">×</span> {formula}
      </>
    );
  if (item.method === 'UNITS_TIMES_RATE')
    return (
      <>
        {item.value ? (
          <Quantity value={item.value} />
        ) : (
          <span className="text-ink2">{t('rubrique.hourly')}</span>
        )}
        {item.rate && (
          <>
            {' '}
            <span className="text-ink3">×</span> <Rate value={item.rate} />
          </>
        )}{' '}
        <span className="text-ink3">×</span> {formula}
      </>
    );
  return formula || null;
}

function Editor({
  item,
  all,
  variables,
}: {
  item: Api.Rubrique | undefined;
  all: readonly Api.Rubrique[];
  variables: readonly { name: string; fr: string; ar: string; example: string }[];
}) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const formulaField = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(() => ({
    code: item?.code ?? '',
    labelFr: item?.labelFr ?? '',
    labelAr: item?.labelAr ?? '',
    kind: item?.kind ?? ('EARNING' as Api.Rubrique['kind']),
    method: item?.method ?? ('FIXED' as Api.Rubrique['method']),
    value: item?.value ? formatAmount(item.value) : '',
    rate: item?.rate ? item.rate.replace(/\.?0+$/, '').replace('.', ',') : '',
    formula: item?.formula ?? '',
    isContributory: item?.isContributory ?? true,
    irgRule: item?.irgRule ?? ('MONTHLY' as Api.Rubrique['irgRule']),
    appliesToAll: item?.appliesToAll ?? false,
    glAccountCode: item?.glAccountCode ?? '',
  }));
  const set = (change: Partial<typeof draft>) => {
    setDraft({ ...draft, ...change });
  };
  const decimal = (typed: string) => (typed.trim() ? (parseDecimalInput(typed) ?? typed) : null);
  const earns = draft.kind === 'EARNING';
  const wantsFormula = draft.method !== 'FIXED';
  const body = {
    code: draft.code.trim().toUpperCase(),
    labelFr: draft.labelFr.trim(),
    labelAr: draft.labelAr.trim() || null,
    kind: draft.kind,
    method: draft.method,
    value: draft.method === 'RATE_OF_BASE' ? null : decimal(draft.value),
    rate: draft.method === 'FIXED' ? null : decimal(draft.rate),
    formula: wantsFormula ? draft.formula.trim() || null : null,
    isContributory: earns && draft.isContributory,
    irgRule: earns ? draft.irgRule : ('NONE' as const),
    appliesToAll: draft.appliesToAll,
    glAccountCode: draft.glAccountCode.trim() || null,
    // After the others of its kind, so that it may read their total.
    position:
      item?.position ??
      Math.min(
        9999,
        Math.max(
          0,
          ...all.filter((other) => other.kind === draft.kind).map((other) => other.position),
        ) + 10,
      ),
  };
  const form = useFormCheck(api.rubriques.create.body, body);
  const leave = () => {
    navigate(HOME);
  };
  const refresh = [api.rubriques.list, api.payrollRuns.get, api.employees.get];
  const create = useAction(api.rubriques.create, { refresh, onDone: leave });
  const update = useAction(api.rubriques.update, { refresh, onDone: leave });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const editable = can(item ? api.rubriques.update : api.rubriques.create);

  const formula = useDeferredValue(draft.formula.trim());
  const attempt = useQuery({
    queryKey: ['rubriques.try', formula],
    queryFn: () => call(api.rubriques.tryFormula, { body: { formula } }),
    enabled: wantsFormula && formula !== '' && can(api.rubriques.tryFormula),
    placeholderData: (before) => before,
  });
  const tried = wantsFormula && formula !== '' ? attempt.data : undefined;
  const reason = tried?.error ? `formula.${tried.error.code}` : '';
  const problem = tried?.error
    ? `${t.has(reason) ? t(reason) : tried.error.code}${tried.error.word ? ` « ${tried.error.word} »` : ''}`
    : undefined;

  const save = () => {
    const checked = form.check();
    if (!checked || tried?.error) return;
    if (item)
      update.mutate({ params: { id: item.id }, body: { ...checked, version: item.version } });
    else create.mutate({ body: checked });
  };
  const insert = (word: string) => {
    const field = formulaField.current;
    const at = field?.selectionStart ?? draft.formula.length;
    const end = field?.selectionEnd ?? at;
    const before = draft.formula.slice(0, at);
    const gap = before && !/[\s(]$/.test(before) ? ' ' : '';
    set({ formula: `${before}${gap}${word}${draft.formula.slice(end)}` });
    const cursor = at + gap.length + word.length;
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(cursor, cursor);
    });
  };
  useShortcuts([{ combo: 'Escape', label: t('rubrique.back'), run: leave }]);

  return (
    <Workspace
      wide
      aside={
        <>
          <Box title={t('formula.words')}>
            <p className="mb-2 text-ink2">
              {t(wantsFormula ? 'formula.wordsHint' : 'formula.wordsOff')}
            </p>
            <ul className="max-h-[430px] overflow-y-auto border-t border-ink">
              {variables.map((variable) => (
                <li key={variable.name}>
                  <button
                    type="button"
                    disabled={!wantsFormula || !editable}
                    className="grid w-full grid-cols-[1fr_auto] gap-x-3 border-b border-rule2 py-1.5 text-start -outline-offset-2! not-disabled:hover:bg-well"
                    onClick={() => {
                      insert(variable.name);
                    }}
                  >
                    <Figure className="font-semibold rtl:text-right">{variable.name}</Figure>
                    <Quantity value={variable.example} className="text-ink2" />
                    <span className="col-span-2 text-label text-ink2">
                      {name(variable.fr, variable.ar)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Box>
          {wantsFormula && (
            <NetPanel
              label={t('formula.result')}
              tone={problem ? 'gap' : 'net'}
              below={problem ?? t('formula.example')}
            >
              {tried?.result ? formatAmount(tried.result) : '—'}
            </NetPanel>
          )}
        </>
      }
    >
      <form
        noValidate
        className="px-6 pt-5 pb-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (editable) save();
        }}
      >
        <PageHead
          title={item ? <bdi>{name(item.labelFr, item.labelAr)}</bdi> : t('rubrique.new')}
          action={
            item &&
            editable && (
              <Button
                variant="quiet"
                busy={update.isPending}
                onClick={() => {
                  update.mutate({
                    params: { id: item.id },
                    body: { version: item.version, archived: item.archivedAt === null },
                  });
                }}
              >
                {t(item.archivedAt ? 'rubrique.restore' : 'rubrique.archive')}
              </Button>
            )
          }
        />
        {failure && <ErrorNotice className="mt-4" error={failure} />}
        <fieldset disabled={!editable} className="mt-6 grid max-w-[820px] gap-6">
          <div className="grid items-start gap-4 sm:grid-cols-[120px_1fr_1fr]">
            <TextField
              label={t('rubrique.code')}
              code
              value={draft.code}
              error={errors.code}
              autoComplete="off"
              onChange={(event) => {
                set({ code: event.target.value });
              }}
            />
            <TextField
              label={t('rubrique.labelFr')}
              dir="ltr"
              value={draft.labelFr}
              error={errors.labelFr}
              onChange={(event) => {
                set({ labelFr: event.target.value });
              }}
            />
            <TextField
              label={t('rubrique.labelAr')}
              dir="rtl"
              value={draft.labelAr}
              error={errors.labelAr}
              onChange={(event) => {
                set({ labelAr: event.target.value });
              }}
            />
          </div>
          <Choice label={t('rubrique.kind')}>
            <Segmented
              label={t('rubrique.kind')}
              value={draft.kind}
              options={KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
              onChange={(kind) => {
                set({ kind });
              }}
            />
          </Choice>
          <Choice label={t('rubrique.method')} hint={t(`methodHint.${draft.method}`)}>
            <Segmented
              label={t('rubrique.method')}
              value={draft.method}
              options={METHODS.map((value) => ({ value, label: t(`method.${value}`) }))}
              onChange={(method) => {
                set({ method });
              }}
            />
          </Choice>
          {wantsFormula && (
            <TextField
              ref={formulaField}
              label={t(`formulaLabel.${draft.method as Exclude<typeof draft.method, 'FIXED'>}`)}
              code
              spellCheck={false}
              autoComplete="off"
              value={draft.formula}
              error={problem ?? errors.formula}
              hint={t('formula.hint')}
              onChange={(event) => {
                set({ formula: event.target.value });
              }}
            />
          )}
          <div className="grid items-start gap-4 sm:grid-cols-3">
            {draft.method !== 'RATE_OF_BASE' && (
              <AmountField
                label={t(
                  draft.method === 'UNITS_TIMES_RATE' ? 'assign.unitPrice' : 'assign.amount',
                )}
                optional
                hint={t(
                  draft.method === 'UNITS_TIMES_RATE' ? 'rubrique.priceHint' : 'rubrique.valueHint',
                )}
                value={draft.value}
                error={errors.value}
                onChange={(value) => {
                  set({ value });
                }}
              />
            )}
            {draft.method !== 'FIXED' && (
              <AmountField
                label={t('assign.rate')}
                optional={draft.method !== 'RATE_OF_BASE'}
                value={draft.rate}
                error={errors.rate}
                onChange={(rate) => {
                  set({ rate });
                }}
              />
            )}
            <TextField
              label={t('rubrique.account')}
              code
              optional
              inputMode="numeric"
              value={draft.glAccountCode}
              error={errors.glAccountCode}
              onChange={(event) => {
                set({ glAccountCode: event.target.value.replace(/\D/g, '') });
              }}
            />
          </div>
          {earns && (
            <div className="grid items-start gap-x-8 gap-y-3 border-t border-rule2 pt-4 sm:grid-cols-2">
              <CheckField
                label={t('rubrique.contributoryLong')}
                hint={t('rubrique.contributoryHint')}
                checked={draft.isContributory}
                onChange={(isContributory) => {
                  set({ isContributory });
                }}
              />
              <SelectField
                label={t('rubrique.irgLong')}
                value={draft.irgRule}
                hint={t(`irgHint.${draft.irgRule}`)}
                options={IRG.map((value) => ({ value, label: t(`irgLong.${value}`) }))}
                onChange={(irgRule) => {
                  set({ irgRule });
                }}
              />
            </div>
          )}
          <div className="border-t border-rule2 pt-3">
            <CheckField
              label={t('rubrique.appliesToAll')}
              hint={t('rubrique.appliesToAllHint')}
              checked={draft.appliesToAll}
              onChange={(appliesToAll) => {
                set({ appliesToAll });
              }}
            />
          </div>
        </fieldset>
      </form>
      {editable && (
        <PrimaryAction busy={create.isPending || update.isPending} onRun={save}>
          {t('action.save')}
        </PrimaryAction>
      )}
    </Workspace>
  );
}

const Choice = ({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) => (
  <div>
    <p className="mb-1.5 text-label text-ink2">{label}</p>
    {children}
    {hint && <p className="mt-1.5 text-label text-ink2">{hint}</p>}
  </div>
);

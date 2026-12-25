import {
  Amount,
  AmountField,
  Box,
  Button,
  CheckField,
  DateField,
  Dialog,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  LoadingLine,
  Notice,
  SelectField,
  Switch,
  TextAreaField,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatDate, WILAYAS } from '@zaki/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isZero } from '../decimal.js';
import { CustomFieldsPart, useCustomFields } from '../custom-fields/form.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { CreditMeter } from '../shared/credit-meter.js';
import { backWith, changesOf, FULL, HALF, Part, THIRD, wayBack } from '../shared/form.js';
import { useNames } from '../shared/names.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import {
  bodyOf,
  draftOf,
  type ClientDraft,
  type ContactDraft,
  type TextKey,
  DIRECTORY,
} from './draft.js';
import { useT } from './messages.js';
import { ClientChips } from './status.js';
import { NumberChecks } from './verify.js';

const LISTS = [api.clients.list, api.receivables.aging];

export function ClientFile({ id }: { id: string }) {
  const isNew = id === 'new';
  const query = useApi(api.clients.get, { params: { id } }, { enabled: !isNew });
  if (isNew) return <ClientForm />;
  if (query.data) return <ClientForm key={query.data.version} client={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && (
        <ErrorNotice className="m-5" error={query.error} onRetry={() => void query.refetch()} />
      )}
    </div>
  );
}

const KINDS = ['COMPANY', 'INDIVIDUAL', 'PUBLIC_BODY', 'FOREIGN'] as const;
const FORMS = api.legalForm.options;
const NO_REP = 'none';
const POLICIES = ['INHERIT', 'WARN', 'BLOCK', 'UNLIMITED'] as const;

function ClientForm({ client }: { client?: Api.Client }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { locale } = useLocale();
  const { can } = useSession();
  const [location, navigate] = useLocation();
  const [search] = useState(() => window.location.search);
  const [initial] = useState(() =>
    draftOf(client, new URLSearchParams(search).get('name') ?? undefined),
  );
  const [draft, setDraft] = useState(initial);
  const [open, setOpen] = useState<
    'leave' | 'block' | 'unblock' | 'archive' | 'opening' | 'exemption' | null
  >(null);
  const mayEdit = can(client ? api.clients.update : api.clients.create);
  // Ceiling and block share one right.
  const mayCredit = can(api.clients.block);
  const reps = useApi(
    api.salesReps.list,
    { query: { limit: 200, archived: 'true' } },
    { enabled: can(api.salesReps.list) },
  );
  const tiers = useApi(api.priceTiers.list, {}, { enabled: can(api.priceTiers.list) });

  const before = bodyOf(initial);
  const { creditLimit, creditPolicy, maxOverdueDays, ...identity } = bodyOf(draft);
  const body = mayCredit
    ? { ...identity, creditLimit, creditPolicy, maxOverdueDays }
    : (identity as typeof before);
  const changes = changesOf(before, body);
  const custom = useCustomFields('PARTNER', client);
  const dirty = Object.keys(changes).length > 0 || custom.isDirty;
  const form = useFormCheck(api.clients.create.body, body);

  const create = useAction(api.clients.create, {
    refresh: LISTS,
    onDone: (created) => {
      navigate(backWith(search, 'client', created.id) ?? `${DIRECTORY}/${created.id}`, {
        replace: true,
      });
    },
  });
  const update = useAction(api.clients.update, {
    refresh: [...LISTS, api.clients.get, api.clients.verifications],
    onDone: () => {
      toast(t('file.saved'));
      const back = wayBack(search);
      if (back) navigate(back);
    },
  });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const busy = create.isPending || update.isPending;
  const save = () => {
    const checked = form.check();
    if (!custom.check() || !checked) return;
    if (!client) create.mutate({ body: { ...checked, ...custom.body } });
    else if (dirty)
      update.mutate({
        params: { id: client.id },
        body: { ...changes, ...custom.body, version: client.version },
      });
  };
  const leave = () => {
    if (dirty && open !== 'leave') setOpen('leave');
    else navigate(wayBack(search) ?? DIRECTORY);
  };
  const close = () => {
    setOpen(null);
  };
  const maySell = client && !client.isBlocked && can(api.salesDocuments.create);
  useShortcuts([
    ...(maySell
      ? [
          {
            combo: 'F3',
            label: t('file.newInvoice'),
            run: () => {
              navigate(`/sales/invoices/new?client=${client.id}`);
            },
          },
        ]
      : []),
    ...(client && can(api.payments.receive)
      ? [
          {
            combo: 'F10',
            label: t('file.receive'),
            run: () => {
              navigate(`/treasury/payments/new?client=${client.id}`);
            },
          },
        ]
      : []),
    { combo: 'Escape', label: t('action.close'), run: leave },
  ]);

  const set = (change: Partial<ClientDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const warningOf = (field: TextKey): ReactNode => {
    // A warning speaks of the saved value; once it is retyped, it no longer applies.
    if (!client || draft[field] !== initial[field]) return undefined;
    const warning = client.warnings.find((item) => item.field === field);
    return warning && t(`warning.${warning.code}`);
  };
  const text = (key: TextKey, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField
      label={t(`field.${key}`)}
      readOnly={!mayEdit}
      // An address such as `18, rue…` must not be turned around on an Arabic screen.
      dir="auto"
      autoComplete="off"
      value={draft[key]}
      error={errors[key]}
      warning={warningOf(key)}
      onChange={(event) => {
        set({ [key]: event.target.value });
      }}
      {...extra}
    />
  );
  const arabic = { dir: 'rtl', lang: 'ar' } as const;

  return (
    <>
      <Workspace
        aside={client && <ClientAside client={client} onAct={setOpen} mayCredit={mayCredit} />}
      >
        <div className="flex flex-wrap items-start justify-between gap-3 px-6 pt-5 pb-4">
          <div className="min-w-0">
            <h1 className="text-title">
              {client ? <bdi>{name(client.legalName, client.legalNameAr)}</bdi> : t('new.title')}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {client ? (
                <>
                  <Figure className="text-ink2">{client.code}</Figure>
                  <ClientChips client={client} />
                </>
              ) : (
                <p className="text-ink2">{t('new.hint')}</p>
              )}
            </div>
          </div>
        </div>
        <div className="grid gap-5 px-6 pb-8">
          {client?.isBlocked && (
            <Notice tone="bad" title={t('file.blockedTitle')}>
              {client.blockedReason}
            </Notice>
          )}
          {failure && <ErrorNotice error={failure} />}
          <Part title={t('part.identity')}>
            {text('legalName', { className: HALF, autoFocus: !client })}
            {text('legalNameAr', { className: HALF, ...arabic })}
            <SelectField
              className={THIRD}
              label={t('field.kind')}
              disabled={!mayEdit}
              value={draft.kind}
              options={KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
              onChange={(kind) => {
                set({ kind });
              }}
            />
            {draft.kind !== 'INDIVIDUAL' && (
              <SelectField
                className={THIRD}
                label={t('field.legalForm')}
                disabled={!mayEdit}
                placeholder={t('field.choose')}
                value={draft.legalForm}
                warning={
                  draft.legalForm === initial.legalForm &&
                  client?.warnings.some(({ field }) => field === 'legalForm') &&
                  t('warning.missing')
                }
                options={FORMS.map((value) => ({ value, label: t(`legalForm.${value}`) }))}
                onChange={(legalForm) => {
                  set({ legalForm });
                }}
              />
            )}
            {text('tradeName', { className: THIRD })}
            {text('activityLabel', { className: FULL })}
          </Part>

          <Part title={t('part.numbers')}>
            {text('rc', { className: HALF, code: true })}
            {text('nif', { className: HALF, code: true })}
            {text('nis', { className: HALF, code: true })}
            {text('ai', { className: HALF, code: true })}
          </Part>

          <Part title={t('part.place')}>
            {text('address', { className: HALF })}
            {text('addressAr', { className: HALF, ...arabic })}
            <SelectField
              className={THIRD}
              label={t('field.wilaya')}
              disabled={!mayEdit}
              placeholder={t('field.choose')}
              value={draft.wilayaCode}
              options={Object.entries(WILAYAS)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([value, names]) => ({
                  value,
                  label: `${value} ${locale === 'ar' ? names.ar : names.fr}`,
                }))}
              onChange={(wilayaCode) => {
                set({ wilayaCode });
              }}
            />
            {text('phone', { className: THIRD, code: true, type: 'tel' })}
            {text('whatsapp', { className: THIRD, code: true, type: 'tel' })}
            {text('email', { className: HALF, dir: 'ltr', type: 'email' })}
          </Part>

          <Part title={t('part.terms')}>
            {tiers.data && (
              <SelectField
                className={THIRD}
                label={t('field.tier')}
                disabled={!mayEdit}
                placeholder={t('field.choose')}
                value={draft.priceTierId}
                options={tiers.data.items.map((tier) => ({
                  value: tier.id,
                  label: name(tier.nameFr, tier.nameAr),
                }))}
                onChange={(priceTierId) => {
                  set({ priceTierId });
                }}
              />
            )}
            {reps.data && (
              <SelectField
                className={THIRD}
                label={t('field.salesRep')}
                disabled={!mayEdit}
                value={draft.salesRepId || NO_REP}
                options={[
                  { value: NO_REP, label: t('field.noSalesRep') },
                  // Someone archived stays on the clients they had, and is not given new ones.
                  ...reps.data.items
                    .filter((rep) => !rep.archived || rep.id === initial.salesRepId)
                    .map((rep) => ({ value: rep.id, label: rep.fullName })),
                ]}
                onChange={(value) => {
                  set({ salesRepId: value === NO_REP ? '' : value });
                }}
              />
            )}
            <TextField
              className={THIRD}
              code
              inputMode="numeric"
              label={t('field.paymentTermDays')}
              hint={t('field.daysHint')}
              readOnly={!mayEdit}
              value={draft.paymentTermDays}
              error={errors.paymentTermDays}
              onChange={(event) => {
                set({ paymentTermDays: event.target.value });
              }}
            />
            <TextField
              className={THIRD}
              code
              inputMode="numeric"
              label={t('field.maxOverdueDays')}
              hint={t('field.maxOverdueHint')}
              readOnly={!mayEdit || !mayCredit}
              value={draft.maxOverdueDays}
              error={errors.maxOverdueDays}
              onChange={(event) => {
                set({ maxOverdueDays: event.target.value });
              }}
            />
            <AmountField
              className={THIRD}
              label={t('field.creditLimit')}
              readOnly={!mayEdit || !mayCredit || draft.creditPolicy === 'UNLIMITED'}
              value={draft.creditLimit}
              error={errors.creditLimit}
              onChange={(typed) => {
                set({ creditLimit: typed });
              }}
            />
            <SelectField
              className="col-span-2 min-[700px]:col-span-4"
              label={t('field.creditPolicy')}
              disabled={!mayEdit || !mayCredit}
              value={draft.creditPolicy}
              options={POLICIES.map((value) => ({ value, label: t(`policy.${value}`) }))}
              onChange={(value) => {
                set({ creditPolicy: value });
              }}
            />
            <div className={FULL}>
              <CheckField
                label={t('field.isRegular')}
                hint={t('field.isRegularHint')}
                disabled={!mayEdit}
                checked={draft.isRegular}
                onChange={(isRegular) => {
                  set({ isRegular });
                }}
              />
            </div>
          </Part>

          <Part title={t('part.contacts')}>
            <div className={FULL}>
              <Contacts
                items={draft.contacts}
                errors={errors}
                readOnly={!mayEdit}
                onChange={(contacts) => {
                  set({ contacts });
                }}
              />
            </div>
          </Part>

          <CustomFieldsPart form={custom} error={failure} readOnly={!mayEdit} />

          <Part title={t('part.notes')}>
            <TextAreaField
              className={FULL}
              label={t('field.notes')}
              hint={t('field.notesHint')}
              maxLength={4000}
              readOnly={!mayEdit}
              value={draft.notes}
              onChange={(event) => {
                set({ notes: event.target.value });
              }}
            />
          </Part>
        </div>
      </Workspace>
      {mayEdit && (!client || dirty) && (
        <PrimaryAction busy={busy} onRun={save}>
          {t(client ? 'action.save' : 'new.create')}
        </PrimaryAction>
      )}
      {open === 'leave' && (
        <ConfirmDialog
          danger
          title={t('leave.title')}
          confirm={t('leave.confirm')}
          onConfirm={leave}
          onClose={close}
        >
          <p>{t('leave.text')}</p>
        </ConfirmDialog>
      )}
      {client && open === 'opening' && <OpeningDialog client={client} onClose={close} />}
      {client && open === 'exemption' && <ExemptionDialog client={client} onClose={close} />}
      {client && open === 'archive' && (
        <ArchiveDialog
          client={client}
          onClose={close}
          onDone={() => {
            navigate(location.replace(/\/[^/]+$/, ''));
          }}
        />
      )}
      {client && open === 'block' && <BlockDialog client={client} onClose={close} />}
      {client && open === 'unblock' && <UnblockDialog client={client} onClose={close} />}
    </>
  );
}

function Contacts({
  items,
  errors,
  readOnly,
  onChange,
}: {
  items: readonly ContactDraft[];
  errors: Readonly<Record<string, string>>;
  readOnly: boolean;
  onChange: (items: readonly ContactDraft[]) => void;
}) {
  const t = useT();
  const next = useRef(items.length);
  const change = (key: number, value: Partial<ContactDraft>) => {
    onChange(items.map((item) => (item.key === key ? { ...item, ...value } : item)));
  };
  return (
    <div className="grid gap-4">
      {items.length === 0 && <p className="text-ink2">{t('contacts.none')}</p>}
      {items.map((item, index) => (
        <div
          key={item.key}
          className="grid grid-cols-2 items-start gap-3 border-b border-rule2 pb-3 min-[900px]:grid-cols-[1.4fr_1fr_1fr_1.3fr]"
        >
          {(
            [
              ['fullName', 'contacts.name', {}],
              ['jobTitle', 'contacts.job', {}],
              ['phone', 'field.phone', { code: true, type: 'tel' }],
              ['email', 'field.email', { dir: 'ltr', type: 'email' }],
            ] as const
          ).map(([key, label, extra]) => (
            <TextField
              key={key}
              label={t(label)}
              autoComplete="off"
              autoFocus={key === 'fullName' && item.fullName === '' && index === items.length - 1}
              readOnly={readOnly}
              value={item[key]}
              error={errors[`contacts.${index}.${key}`]}
              onChange={(event) => {
                change(item.key, { [key]: event.target.value });
              }}
              {...extra}
            />
          ))}
          {!readOnly && (
            <div className="col-span-full flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-1">
                <Switch
                  checked={item.isPrimary}
                  label={t('contacts.primary')}
                  onChange={(isPrimary) => {
                    // One person to call first, not several.
                    onChange(
                      items.map((other) => ({
                        ...other,
                        isPrimary:
                          other.key === item.key ? isPrimary : !isPrimary && other.isPrimary,
                      })),
                    );
                  }}
                />
                {t('contacts.primary')}
              </label>
              <Button
                variant="quiet"
                onClick={() => {
                  onChange(items.filter((other) => other.key !== item.key));
                }}
              >
                {t('action.remove')}
              </Button>
            </div>
          )}
        </div>
      ))}
      {!readOnly && (
        <Button
          className="justify-self-start"
          onClick={() => {
            onChange([
              ...items,
              {
                key: next.current++,
                fullName: '',
                jobTitle: '',
                phone: '',
                email: '',
                isPrimary: items.length === 0,
              },
            ]);
          }}
        >
          {t('contacts.add')}
        </Button>
      )}
    </div>
  );
}

function ClientAside({
  client,
  mayCredit,
  onAct,
}: {
  client: Api.Client;
  mayCredit: boolean;
  onAct: (what: 'block' | 'unblock' | 'archive' | 'opening' | 'exemption') => void;
}) {
  const t = useT();
  const { can } = useSession();
  const mayRead = can(api.clients.aging);
  const aging = useApi(api.clients.aging, { params: { id: client.id } }, { enabled: mayRead });
  const exemptions = useApi(api.clients.taxExemptions, { params: { id: client.id } });
  const { exposure } = client;
  const buckets = aging.data?.buckets;
  const today = algiersDate(new Date());
  return (
    <>
      <Box title={t('credit.title')}>
        <CreditMeter limit={exposure.limit} used={exposure.total} />
        <div className="mt-2 border-t border-rule2 pt-1.5 text-[14px]">
          <Line label={t('exposure.balance')}>
            <Amount value={exposure.balance} />
          </Line>
          {!isZero(exposure.uninvoiced) && (
            <Line label={t('exposure.uninvoiced')}>
              <Amount value={exposure.uninvoiced} />
            </Line>
          )}
          {!isZero(exposure.checks) && (
            <Line label={t('exposure.checks')}>
              <Amount value={exposure.checks} />
            </Line>
          )}
        </div>
      </Box>
      {buckets && !isZero(buckets.total) && (
        <Box
          title={t('aging.title')}
          action={<GoLink href={`/clients/statements/${client.id}`}>{t('aging.statement')}</GoLink>}
        >
          {(['notDue', 'd0to30', 'd31to60', 'd61to90', 'over90', 'unallocated'] as const)
            .filter((key) => !isZero(buckets[key]))
            .map((key) => (
              <Line key={key} label={t(`aging.${key}`)}>
                <Amount value={buckets[key]} />
              </Line>
            ))}
        </Box>
      )}
      <Box title={t('checks.title')}>
        <NumberChecks client={client} />
      </Box>
      {(exemptions.data?.items.length ?? 0) > 0 && (
        <Box title={t('exemption.title')}>
          {exemptions.data?.items.map((item) => (
            <Line
              key={item.id}
              label={<Figure>{item.certificateNumber}</Figure>}
              note={t(item.validTo >= today ? 'exemption.until' : 'exemption.ended', {
                date: formatDate(item.validTo),
              })}
            >
              {null}
            </Line>
          ))}
        </Box>
      )}
      {!client.archivedAt && (
        <Box title={t('acts.title')}>
          <div className="grid justify-items-start">
            {can(api.clients.addTaxExemption) && (
              <Button
                variant="quiet"
                onClick={() => {
                  onAct('exemption');
                }}
              >
                {t('exemption.add')}
              </Button>
            )}
            {can(api.clients.setOpeningBalance) && isZero(exposure.balance) && (
              <Button
                variant="quiet"
                onClick={() => {
                  onAct('opening');
                }}
              >
                {t('opening.title')}
              </Button>
            )}
            {mayCredit && (
              <Button
                variant="quiet"
                onClick={() => {
                  onAct(client.isBlocked ? 'unblock' : 'block');
                }}
              >
                {t(client.isBlocked ? 'unblock.title' : 'block.title')}
              </Button>
            )}
            {can(api.clients.archive) && (
              <Button
                variant="quiet"
                onClick={() => {
                  onAct('archive');
                }}
              >
                {t('archive.title')}
              </Button>
            )}
          </div>
        </Box>
      )}
    </>
  );
}

interface ActProps {
  client: Api.Client;
  onClose: () => void;
}
const AFTER = [...LISTS, api.clients.get];

function BlockDialog({ client, onClose }: ActProps) {
  const t = useT();
  const block = useAction(api.clients.block, { refresh: AFTER, onDone: onClose });
  return (
    <ReasonDialog
      danger
      title={t('block.title')}
      confirm={t('block.confirm')}
      error={block.error}
      busy={block.isPending}
      onConfirm={(reason) => {
        block.mutate({ params: { id: client.id }, body: { reason, version: client.version } });
      }}
      onClose={onClose}
    >
      <p>{t('block.text')}</p>
    </ReasonDialog>
  );
}

function UnblockDialog({ client, onClose }: ActProps) {
  const t = useT();
  const unblock = useAction(api.clients.unblock, { refresh: AFTER, onDone: onClose });
  return (
    <ConfirmDialog
      title={t('unblock.title')}
      confirm={t('unblock.confirm')}
      error={unblock.error}
      busy={unblock.isPending}
      onConfirm={() => {
        unblock.mutate({ params: { id: client.id }, body: { version: client.version } });
      }}
      onClose={onClose}
    >
      <p>{t('unblock.text')}</p>
      {client.blockedReason && (
        <p className="border-s-4 border-stamp ps-3">
          <bdi>{client.blockedReason}</bdi>
        </p>
      )}
    </ConfirmDialog>
  );
}

function ArchiveDialog({ client, onClose, onDone }: ActProps & { onDone: () => void }) {
  const t = useT();
  const archive = useAction(api.clients.archive, { refresh: AFTER, onDone });
  return (
    <ConfirmDialog
      danger
      title={t('archive.title')}
      confirm={t('archive.confirm')}
      error={archive.error}
      busy={archive.isPending}
      onConfirm={() => {
        archive.mutate({ params: { id: client.id }, body: { version: client.version } });
      }}
      onClose={onClose}
    >
      <p>{t('archive.text')}</p>
    </ConfirmDialog>
  );
}

function OpeningDialog({ client, onClose }: ActProps) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const [amount, setAmount] = useState<string | null>(null);
  const [date, setDate] = useState(algiersDate(new Date()));
  const [dueDate, setDueDate] = useState('');
  const [reference, setReference] = useState('');
  const body = {
    amount: amount ?? typed,
    date,
    ...(dueDate ? { dueDate } : {}),
    ...(reference.trim() ? { reference: reference.trim() } : {}),
  };
  const form = useFormCheck(api.clients.setOpeningBalance.body, body);
  const set = useAction(api.clients.setOpeningBalance, {
    refresh: [...AFTER, api.clients.aging, api.clients.openItems, api.clients.statement],
    onDone: onClose,
  });
  return (
    <Dialog
      title={t('opening.title')}
      onClose={onClose}
      onSubmit={() => {
        const checked = form.check();
        if (checked) set.mutate({ params: { id: client.id }, body: checked });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={set.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {set.error && <ErrorNotice error={set.error} />}
      <p>{t('opening.text')}</p>
      <AmountField
        autoFocus
        label={t('opening.amount')}
        value={typed}
        error={form.errors.amount}
        onChange={(value, wire) => {
          setTyped(value);
          setAmount(wire);
        }}
      />
      <div className="grid grid-cols-2 gap-4">
        <DateField
          label={t('opening.date')}
          value={date}
          error={form.errors.date}
          onChange={setDate}
        />
        <DateField
          label={t('opening.due')}
          optional
          value={dueDate}
          error={form.errors.dueDate}
          onChange={setDueDate}
        />
      </div>
      <TextField
        label={t('opening.reference')}
        optional
        maxLength={120}
        value={reference}
        onChange={(event) => {
          setReference(event.target.value);
        }}
      />
    </Dialog>
  );
}

function ExemptionDialog({ client, onClose }: ActProps) {
  const t = useT();
  const [value, setValue] = useState({
    certificateNumber: '',
    issuedOn: '',
    validFrom: '',
    validTo: '',
  });
  const form = useFormCheck(api.clients.addTaxExemption.body, value);
  const add = useAction(api.clients.addTaxExemption, {
    refresh: [api.clients.taxExemptions],
    onDone: onClose,
  });
  const ordered = value.validFrom <= value.validTo;
  return (
    <Dialog
      title={t('exemption.add')}
      onClose={onClose}
      onSubmit={() => {
        const checked = form.check();
        if (checked && ordered) add.mutate({ params: { id: client.id }, body: checked });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={add.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {add.error && <ErrorNotice error={add.error} />}
      <p>{t('exemption.text')}</p>
      <TextField
        autoFocus
        code
        label={t('exemption.number')}
        value={value.certificateNumber}
        error={form.errors.certificateNumber}
        onChange={(event) => {
          setValue({ ...value, certificateNumber: event.target.value });
        }}
      />
      <div className="grid grid-cols-3 gap-4">
        {(['issuedOn', 'validFrom', 'validTo'] as const).map((key) => (
          <DateField
            key={key}
            label={t(`exemption.${key}`)}
            value={value[key]}
            error={
              form.errors[key] ??
              (key === 'validTo' && value.validTo && !ordered ? t('exemption.order') : undefined)
            }
            onChange={(date) => {
              setValue({ ...value, [key]: date });
            }}
          />
        ))}
      </div>
    </Dialog>
  );
}

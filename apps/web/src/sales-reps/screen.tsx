import {
  Button,
  CheckField,
  Chip,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  SearchField,
  Segmented,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useDeferredValue, useState } from 'react';
import { useAction, useApi, useApiPages, users as usersApi } from '../api.js';
import { useSession } from '../session.js';
import { changesOf } from '../shared/form.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';

const FILTERS = ['ACTIVE', 'DRIVERS', 'ALL'] as const;
type Filter = (typeof FILTERS)[number];
const QUERY: Record<Filter, { drivers?: 'true'; archived?: 'true' }> = {
  ACTIVE: {},
  DRIVERS: { drivers: 'true' },
  ALL: { archived: 'true' },
};

/** Who sells and who drives. The people a client, a sale or a tour can be given to. */
export function SalesReps() {
  const t = useT();
  const { can } = useSession();
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState<Filter>('ACTIVE');
  const [editing, setEditing] = useState<Api.SalesRep | 'new' | null>(null);
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.salesReps.list, {
    query: { ...(q ? { q } : {}), ...QUERY[filter] },
  });
  const mayEdit = can(api.salesReps.update);
  const columns: Column<Api.SalesRep>[] = [
    {
      key: 'name',
      header: t('rep.name'),
      share: 2.4,
      cell: (row) => (
        <b className="font-semibold">
          <bdi>{row.fullName}</bdi>
        </b>
      ),
    },
    {
      key: 'code',
      header: t('rep.code'),
      share: 0.9,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'role',
      header: t('rep.role'),
      share: 1.8,
      cell: (row) => (
        <span className="flex gap-1.5">
          <Chip tone={row.isDriver ? 'sel' : 'mute'}>
            {t(row.isDriver ? 'rep.driver' : 'rep.seller')}
          </Chip>
          {row.archived && <Chip tone="warn">{t('rep.archived')}</Chip>}
        </span>
      ),
    },
    {
      key: 'account',
      header: t('rep.account'),
      share: 2,
      cell: (row) =>
        row.user ? <bdi>{row.user.fullName}</bdi> : <span className="text-ink3">–</span>,
    },
    {
      key: 'phone',
      header: t('rep.phone'),
      share: 1.4,
      cell: (row) => row.phone && <Figure>{row.phone}</Figure>,
    },
    ...(mayEdit
      ? [
          {
            key: 'edit',
            pinned: true,
            header: <span className="sr-only">{t('action.edit')}</span>,
            share: 1,
            cell: (row: Api.SalesRep) => (
              <span className="flex justify-end">
                <Button
                  variant="quiet"
                  aria-label={`${t('action.edit')}, ${row.fullName}`}
                  onClick={() => {
                    setEditing(row);
                  }}
                >
                  {t('action.edit')}
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <LedgerPage
      title={t('page.sales.reps')}
      hint={t('rep.hint')}
      filters={
        <>
          <SearchField label={t('rep.search')} value={typed} onChange={setTyped} />
          <Segmented
            label={t('rep.filter')}
            value={filter}
            options={FILTERS.map((value) => ({ value, label: t(`rep.filter.${value}`) }))}
            onChange={setFilter}
          />
        </>
      }
    >
      <PagedTable
        pages={list}
        label={t('page.sales.reps')}
        columns={columns}
        rowKey={(row) => row.id}
        minWidth={860}
        empty={<EmptyState title={t('rep.none')}>{t('rep.noneHint')}</EmptyState>}
      />
      {can(api.salesReps.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setEditing('new');
          }}
        >
          {t('rep.new')}
        </PrimaryAction>
      )}
      {editing && (
        <RepDialog
          rep={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

const NOBODY = 'none';
const orNull = (typed: string) => typed.trim() || null;

function RepDialog({ rep, onClose }: { rep: Api.SalesRep | null; onClose: () => void }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [code, setCode] = useState(rep?.code ?? '');
  const [fullName, setFullName] = useState(rep?.fullName ?? '');
  const [phone, setPhone] = useState(rep?.phone ?? '');
  const [idCardNumber, setIdCardNumber] = useState(rep?.idCardNumber ?? '');
  const [isDriver, setIsDriver] = useState(rep?.isDriver ?? false);
  const [userId, setUserId] = useState(rep?.user?.id ?? null);
  const [employeeId, setEmployeeId] = useState(rep?.employeeId ?? null);
  const [attempted, setAttempted] = useState(false);

  const mayAccounts = can(usersApi.list);
  const mayEmployees = can(api.employees.list);
  const accounts = useApi(usersApi.list, { query: { limit: 200 } }, { enabled: mayAccounts });
  const employees = useApi(
    api.employees.list,
    { query: { status: 'PRESENT', limit: 200 } },
    { enabled: mayEmployees },
  );
  // The person already linked stays in the list, even once disabled or gone.
  const accountOptions = [
    ...(rep?.user && !accounts.data?.items.some((user) => user.id === rep.user?.id)
      ? [{ value: rep.user.id, label: rep.user.fullName }]
      : []),
    ...(accounts.data?.items ?? [])
      .filter((user) => user.status !== 'DISABLED' || user.id === rep?.user?.id)
      .map((user) => ({ value: user.id, label: name(user.fullName, user.fullNameAr) })),
  ];

  const body = {
    code: code.trim(),
    fullName: fullName.trim(),
    isDriver,
    phone: orNull(phone),
    idCardNumber: orNull(idCardNumber),
    userId,
    ...(mayEmployees ? { employeeId } : {}),
  };
  const before = rep && {
    code: rep.code,
    fullName: rep.fullName,
    isDriver: rep.isDriver,
    phone: rep.phone,
    idCardNumber: rep.idCardNumber,
    userId: rep.user?.id ?? null,
    ...(mayEmployees ? { employeeId: rep.employeeId ?? null } : {}),
  };
  const form = useFormCheck(api.salesReps.create.body, body);
  const refresh = [api.salesReps.list, api.salesReps.get];
  const done = () => {
    onClose();
    toast(t('rep.saved'));
  };
  const create = useAction(api.salesReps.create, { refresh, onDone: done });
  const update = useAction(api.salesReps.update, { refresh, onDone: done });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const needsAccount = isDriver && userId === null;

  const submit = () => {
    setAttempted(true);
    const checked = form.check();
    if (!checked || needsAccount) return;
    if (!rep || !before) create.mutate({ body: checked });
    else {
      update.mutate({
        params: { id: rep.id },
        body: { ...changesOf(before, body), version: rep.version },
      });
    }
  };
  return (
    <Dialog
      wide
      title={rep ? rep.fullName : t('rep.new')}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <TextField
          autoFocus
          label={t('rep.name')}
          dir="auto"
          autoComplete="off"
          value={fullName}
          error={errors.fullName}
          onChange={(event) => {
            setFullName(event.target.value);
          }}
        />
        <TextField
          code
          label={t('rep.code')}
          hint={t('rep.codeHint')}
          autoComplete="off"
          value={code}
          error={errors.code}
          onChange={(event) => {
            setCode(event.target.value.toUpperCase());
          }}
        />
      </div>
      <CheckField
        label={t('rep.isDriver')}
        hint={t('rep.isDriverHint')}
        checked={isDriver}
        onChange={setIsDriver}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField
          label={t('rep.account')}
          optional={!isDriver}
          hint={t('rep.accountHint')}
          error={errors.userId ?? (attempted && needsAccount ? t('rep.accountNeeded') : undefined)}
          disabled={!mayAccounts}
          value={userId ?? NOBODY}
          options={[{ value: NOBODY, label: t('rep.noAccount') }, ...accountOptions]}
          onChange={(value) => {
            setUserId(value === NOBODY ? null : value);
          }}
        />
        {mayEmployees && (
          <SelectField
            label={t('rep.employee')}
            optional
            error={errors.employeeId}
            value={employeeId ?? NOBODY}
            options={[
              { value: NOBODY, label: t('rep.noEmployee') },
              ...(employees.data?.items ?? []).map((person) => ({
                value: person.id,
                label: name(
                  `${person.lastName} ${person.firstName}`,
                  person.lastNameAr && `${person.lastNameAr} ${person.firstNameAr ?? ''}`,
                ),
              })),
            ]}
            onChange={(value) => {
              setEmployeeId(value === NOBODY ? null : value);
            }}
          />
        )}
        <TextField
          code
          type="tel"
          label={t('rep.phone')}
          optional
          autoComplete="off"
          value={phone}
          error={errors.phone}
          onChange={(event) => {
            setPhone(event.target.value);
          }}
        />
        <TextField
          code
          label={t('rep.idCard')}
          optional
          hint={isDriver ? t('rep.idCardHint') : undefined}
          autoComplete="off"
          value={idCardNumber}
          error={errors.idCardNumber}
          onChange={(event) => {
            setIdCardNumber(event.target.value);
          }}
        />
      </div>
      {rep && (
        <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-4">
          <Button
            variant={rep.archived ? 'outline' : 'danger'}
            busy={update.isPending}
            onClick={() => {
              update.mutate({
                params: { id: rep.id },
                body: { archived: !rep.archived, version: rep.version },
              });
            }}
          >
            {t(rep.archived ? 'rep.restore' : 'rep.archive')}
          </Button>
          <span className="text-label text-ink2">{t('rep.archiveHint')}</span>
        </div>
      )}
    </Dialog>
  );
}

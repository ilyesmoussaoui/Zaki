import {
  Button,
  CheckField,
  Chip,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  type Column,
  DataTable,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useState } from 'react';
import { useAction, useApi, users } from '../api.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';

const KINDS = ['DEPOT', 'STORE', 'QUARANTINE'] as const;

/** The depots, and who may take goods out of each or bring them in. */
export function Warehouses() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [editing, setEditing] = useState<Api.Warehouse | 'new' | null>(null);
  const [archiving, setArchiving] = useState<Api.Warehouse | null>(null);
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  const list = useApi(api.warehouses.list, {});
  const maySee = can(users.list) && can(api.warehouses.userAccess);
  const people = useApi(users.list, { query: {} }, { enabled: maySee });
  const mayEdit = can(api.warehouses.update);
  const archive = useAction(api.warehouses.archive, {
    refresh: [api.warehouses.list],
    onDone: () => {
      setArchiving(null);
    },
  });
  const columns: Column<Api.Warehouse>[] = [
    {
      key: 'name',
      header: t('field.name'),
      share: 2.4,
      cell: (row) => <b className="font-semibold">{name(row.name, row.nameAr)}</b>,
    },
    {
      key: 'code',
      header: t('field.code'),
      share: 0.8,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'kind',
      header: t('depot.kind'),
      share: 1.2,
      cell: (row) => t(`depot.${row.kind}`),
    },
    {
      key: 'address',
      header: t('depot.address'),
      share: 2.4,
      cell: (row) => row.address && <bdi>{row.address}</bdi>,
    },
    {
      key: 'state',
      header: '',
      share: 1.2,
      cell: (row) =>
        row.isDefault ? (
          <Chip tone="sel">{t('depot.default')}</Chip>
        ) : (
          row.isArchived && <Chip>{t('product.ARCHIVED')}</Chip>
        ),
    },
    {
      key: 'actions',
      header: '',
      share: 1.8,
      pinned: true,
      cell: (row) =>
        mayEdit &&
        !row.isArchived && (
          <span className="flex justify-end gap-4">
            <Button
              variant="quiet"
              onClick={() => {
                setEditing(row);
              }}
            >
              {t('action.edit')}
            </Button>
            {!row.isDefault && can(api.warehouses.archive) && (
              <Button
                variant="quiet"
                onClick={() => {
                  setArchiving(row);
                }}
              >
                {t('depot.archive')}
              </Button>
            )}
          </span>
        ),
    },
  ];
  return (
    <LedgerPage title={t('page.stock.warehouses')}>
      {list.error ? (
        <ErrorNotice error={list.error} />
      ) : (
        <DataTable
          label={t('page.stock.warehouses')}
          columns={columns}
          rows={list.data?.items}
          rowKey={(row) => row.id}
          loading={list.isFetching}
          empty={<EmptyState title={t('depot.none')} />}
        />
      )}
      {maySee && people.data && (
        <section className="mt-9">
          <h2 className="text-name">{t('access.title')}</h2>
          <p className="mt-1 mb-3 max-w-[70ch] text-ink2">{t('access.hint')}</p>
          <ul className="max-w-[720px] border-t border-ink">
            {people.data.items
              .filter((user) => user.status !== 'DISABLED')
              .map((user) => (
                <li
                  key={user.id}
                  className="flex min-h-11 items-center justify-between gap-4 border-b border-rule2"
                >
                  <span>
                    <b className="font-semibold">
                      <bdi>{name(user.fullName, user.fullNameAr)}</bdi>
                    </b>
                  </span>
                  {user.isTenantOwner ? (
                    <span className="text-ink2">{t('access.owner')}</span>
                  ) : (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setPerson({ id: user.id, name: name(user.fullName, user.fullNameAr) });
                      }}
                    >
                      {t('access.choose')}
                    </Button>
                  )}
                </li>
              ))}
          </ul>
        </section>
      )}
      {can(api.warehouses.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setEditing('new');
          }}
        >
          {t('depot.new')}
        </PrimaryAction>
      )}
      {editing && (
        <DepotDialog
          depot={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {archiving && (
        <ConfirmDialog
          danger
          title={t('depot.archive')}
          confirm={t('depot.archive')}
          error={archive.error}
          busy={archive.isPending}
          onConfirm={() => {
            archive.mutate({
              params: { id: archiving.id },
              body: { version: archiving.version },
            });
          }}
          onClose={() => {
            setArchiving(null);
          }}
        >
          <p>{t('depot.archiveText')}</p>
        </ConfirmDialog>
      )}
      {person && (
        <AccessDialog
          person={person}
          depots={list.data?.items.filter((item) => !item.isArchived) ?? []}
          onClose={() => {
            setPerson(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

function DepotDialog({ depot, onClose }: { depot: Api.Warehouse | null; onClose: () => void }) {
  const t = useT();
  const [code, setCode] = useState(depot?.code ?? '');
  const [name, setName] = useState(depot?.name ?? '');
  const [nameAr, setNameAr] = useState(depot?.nameAr ?? '');
  const [address, setAddress] = useState(depot?.address ?? '');
  const [kind, setKind] = useState<(typeof KINDS)[number]>('DEPOT');
  const [isDefault, setIsDefault] = useState(depot?.isDefault ?? false);
  const common = { name, nameAr: nameAr.trim() || null, address: address.trim() || null };
  const createForm = useFormCheck(api.warehouses.create.body, { ...common, code, kind });
  const editForm = useFormCheck(api.warehouses.update.body, {
    ...common,
    ...(isDefault ? { isDefault: true } : {}),
    version: depot?.version ?? 1,
  });
  const refresh = [api.warehouses.list];
  const create = useAction(api.warehouses.create, { refresh, onDone: onClose });
  const update = useAction(api.warehouses.update, { refresh, onDone: onClose });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...(depot ? editForm : createForm).errors };
  return (
    <Dialog
      title={depot ? depot.name : t('depot.new')}
      onClose={onClose}
      onSubmit={() => {
        if (depot) {
          const body = editForm.check();
          if (body) update.mutate({ params: { id: depot.id }, body });
        } else {
          const body = createForm.check();
          if (body) create.mutate({ body });
        }
      }}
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
      {!depot && (
        <div className="grid grid-cols-2 gap-4">
          <TextField
            autoFocus
            code
            label={t('field.code')}
            hint={t('depot.codeHint')}
            value={code}
            error={errors.code}
            onChange={(event) => {
              setCode(event.target.value.toUpperCase());
            }}
          />
          <SelectField
            label={t('depot.kind')}
            value={kind}
            options={KINDS.map((value) => ({ value, label: t(`depot.${value}`) }))}
            onChange={setKind}
          />
        </div>
      )}
      <TextField
        label={t('field.name')}
        value={name}
        error={errors.name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <TextField
        label={t('pack.nameAr')}
        optional
        dir="rtl"
        lang="ar"
        value={nameAr}
        onChange={(event) => {
          setNameAr(event.target.value);
        }}
      />
      <TextField
        label={t('depot.address')}
        optional
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
        }}
      />
      {depot && !depot.isDefault && (
        <CheckField label={t('depot.makeDefault')} checked={isDefault} onChange={setIsDefault} />
      )}
    </Dialog>
  );
}

type Access = { warehouseId: string; canIssue: boolean; canReceive: boolean };

function AccessDialog({
  person,
  depots,
  onClose,
}: {
  person: { id: string; name: string };
  depots: readonly Api.Warehouse[];
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const saved = useApi(api.warehouses.userAccess, { params: { id: person.id } });
  const [edited, setEdited] = useState<readonly Access[] | null>(null);
  const items = edited ?? saved.data?.items ?? [];
  const everywhere = items.length === 0;
  const save = useAction(api.warehouses.setUserAccess, {
    refresh: [api.warehouses.userAccess],
    onDone: onClose,
  });
  const change = (warehouseId: string, right: 'canIssue' | 'canReceive', value: boolean) => {
    const current = items.find((item) => item.warehouseId === warehouseId) ?? {
      warehouseId,
      canIssue: false,
      canReceive: false,
    };
    const next = { ...current, [right]: value };
    setEdited([
      ...items.filter((item) => item.warehouseId !== warehouseId),
      ...(next.canIssue || next.canReceive ? [next] : []),
    ]);
  };
  return (
    <Dialog
      title={person.name}
      onClose={onClose}
      onSubmit={() => {
        save.mutate({ params: { id: person.id }, body: { items: [...items] } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {(saved.error ?? save.error) && <ErrorNotice error={saved.error ?? save.error} />}
      <CheckField
        label={t('access.everywhere')}
        checked={everywhere}
        onChange={(checked) => {
          setEdited(
            checked
              ? []
              : depots.map(({ id }) => ({ warehouseId: id, canIssue: true, canReceive: true })),
          );
        }}
      />
      {!everywhere && (
        <table className="w-full">
          <thead>
            <tr className="border-y border-ink text-label text-ink2">
              <th className="py-1.5 text-start font-medium">{t('column.warehouse')}</th>
              <th className="font-medium">{t('access.issue')}</th>
              <th className="font-medium">{t('access.receive')}</th>
            </tr>
          </thead>
          <tbody>
            {depots.map((depot) => {
              const right = items.find((item) => item.warehouseId === depot.id);
              return (
                <tr key={depot.id} className="border-b border-rule2">
                  <th className="py-2 text-start font-medium">{name(depot.name, depot.nameAr)}</th>
                  {(['canIssue', 'canReceive'] as const).map((key) => (
                    <td key={key} className="text-center">
                      <input
                        type="checkbox"
                        className="size-[18px] accent-carbon"
                        aria-label={`${name(depot.name, depot.nameAr)}, ${t(
                          key === 'canIssue' ? 'access.issue' : 'access.receive',
                        )}`}
                        checked={right?.[key] ?? false}
                        onChange={(event) => {
                          change(depot.id, key, event.target.checked);
                        }}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}

import { platform } from '@zaki/contracts';
import {
  Button,
  Chip,
  DataTable,
  Dialog,
  EmptyState,
  ErrorNotice,
  InstantText,
  PageHead,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
  type Column,
  randomPassword,
  TemporaryPasswordDialog,
} from '@zaki/ui';
import { useState } from 'react';
import type { z } from 'zod';
import { can, useAction, useApi } from '../api.js';
import { useT } from '../messages.js';
import { useMe } from '../session.js';

type Member = z.output<typeof platform.platformUser>;
type Role = Member['role'];
const ROLES = platform.platformUser.shape.role.options;

export function TeamScreen() {
  const t = useT();
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [created, setCreated] = useState<{ login: string; password: string } | null>(null);
  const { data, error, isFetching } = useApi(platform.platformUsers.list, {});
  const mayEdit = can(me, platform.platformUsers.update);

  const columns: Column<Member>[] = [
    {
      key: 'name',
      header: t('person.name'),
      share: 1.8,
      cell: (row) => <span className="font-semibold">{row.fullName}</span>,
    },
    { key: 'email', header: t('login.email'), share: 2, cell: (row) => <bdi>{row.email}</bdi> },
    { key: 'role', header: t('team.role'), share: 1.3, cell: (row) => t(`role.${row.role}`) },
    {
      key: 'state',
      header: t('tenants.status'),
      share: 1.7,
      cell: (row) => (
        <span className="flex gap-1.5">
          <Chip tone={row.isActive ? 'ok' : 'mute'}>
            {t(row.isActive ? 'team.active' : 'team.inactive')}
          </Chip>
          {!row.mfaEnabled && <Chip tone="warn">{t('team.noCode')}</Chip>}
        </span>
      ),
    },
    {
      key: 'last',
      header: t('team.lastLogin'),
      figure: true,
      share: 1.3,
      cell: (row) => row.lastLoginAt && <InstantText value={row.lastLoginAt} />,
    },
    ...(mayEdit
      ? [
          {
            key: 'actions',
            pinned: true,
            header: <span className="sr-only">{t('actions')}</span>,
            share: 0.8,
            cell: (row: Member) =>
              row.id === me.id ? null : (
                <span className="flex justify-end">
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setEditing(row);
                    }}
                  >
                    {t('presets.edit')}
                  </Button>
                </span>
              ),
          },
        ]
      : []),
  ];
  return (
    <div className="px-7 pt-6 pb-10">
      <PageHead
        title={t('nav.team')}
        action={
          can(me, platform.platformUsers.create) && (
            <Button
              variant="primary"
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('team.add')}
            </Button>
          )
        }
      />
      <p className="mt-2 mb-5 max-w-[72ch] text-ink2">{t('team.hint')}</p>
      {error ? (
        <ErrorNotice error={error} />
      ) : (
        <DataTable
          label={t('nav.team')}
          columns={columns}
          rows={data?.items}
          rowKey={(row) => row.id}
          loading={isFetching}
          minWidth={860}
          empty={<EmptyState title={t('team.empty')} />}
        />
      )}
      {adding && (
        <AddMember
          onClose={() => {
            setAdding(false);
          }}
          onCreated={(login, password) => {
            setAdding(false);
            setCreated({ login, password });
          }}
        />
      )}
      {editing && (
        <EditMember
          member={editing}
          onClose={() => {
            setEditing(null);
          }}
          onPassword={(password) => {
            setEditing(null);
            setCreated({ login: editing.email, password });
          }}
        />
      )}
      {created && (
        <TemporaryPasswordDialog
          days={3}
          {...created}
          onDone={() => {
            setCreated(null);
          }}
        />
      )}
    </div>
  );
}

function RoleField({ value, onChange }: { value: Role; onChange: (role: Role) => void }) {
  const t = useT();
  return (
    <SelectField
      label={t('team.role')}
      hint={t(`role.${value}.hint`)}
      value={value}
      options={ROLES.map((role) => ({ value: role, label: t(`role.${role}`) }))}
      onChange={onChange}
    />
  );
}

function AddMember({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (login: string, password: string) => void;
}) {
  const t = useT();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('SUPPORT');
  const [temporaryPassword] = useState(randomPassword);
  const form = useFormCheck(platform.platformUsers.create.body, {
    fullName,
    email,
    role,
    temporaryPassword,
  });
  const create = useAction(platform.platformUsers.create, {
    refresh: [platform.platformUsers.list],
    onDone: (member) => {
      onCreated(member.email, temporaryPassword);
    },
  });
  const errors = { ...useServerFieldErrors(create.error), ...form.errors };
  return (
    <Dialog
      title={t('team.add')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) create.mutate({ body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('team.add')}
          </Button>
        </>
      }
    >
      {create.error && <ErrorNotice error={create.error} />}
      <TextField
        label={t('person.name')}
        autoFocus
        value={fullName}
        error={errors.fullName}
        onChange={(event) => {
          setFullName(event.target.value);
        }}
      />
      <TextField
        type="email"
        dir="ltr"
        label={t('login.email')}
        value={email}
        error={errors.email}
        onChange={(event) => {
          setEmail(event.target.value.trim());
        }}
      />
      <RoleField value={role} onChange={setRole} />
    </Dialog>
  );
}

function EditMember({
  member,
  onClose,
  onPassword,
}: {
  member: Member;
  onClose: () => void;
  onPassword: (password: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [role, setRole] = useState(member.role);
  const update = useAction(platform.platformUsers.update, {
    refresh: [platform.platformUsers.list],
    onDone: () => {
      onClose();
      toast(t('team.saved'));
    },
  });
  const reset = useAction(platform.platformUsers.update, {
    refresh: [platform.platformUsers.list],
  });
  const failure = update.error ?? reset.error;
  const params = { id: member.id };
  return (
    <Dialog
      title={member.fullName}
      onClose={onClose}
      onSubmit={() => {
        update.mutate({ params, body: { role } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <RoleField value={role} onChange={setRole} />
      <div className="flex flex-wrap gap-3 border-t border-rule pt-4">
        {member.mfaEnabled && (
          <Button
            onClick={() => {
              update.mutate({ params, body: { resetTotp: true } });
            }}
          >
            {t('team.resetCode')}
          </Button>
        )}
        <Button
          onClick={() => {
            const temporaryPassword = randomPassword();
            reset.mutate(
              { params, body: { temporaryPassword } },
              {
                onSuccess: () => {
                  onPassword(temporaryPassword);
                },
              },
            );
          }}
        >
          {t('team.resetPassword')}
        </Button>
        <Button
          variant={member.isActive ? 'danger' : 'outline'}
          onClick={() => {
            update.mutate({ params, body: { isActive: !member.isActive } });
          }}
        >
          {t(member.isActive ? 'team.disable' : 'team.enable')}
        </Button>
      </div>
      <p className="text-label text-ink2">{t('team.editHint')}</p>
    </Dialog>
  );
}

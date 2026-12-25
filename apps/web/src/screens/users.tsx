import {
  Button,
  Chip,
  DataTable,
  Dialog,
  EmptyState,
  ErrorNotice,
  InstantText,
  randomPassword,
  SearchField,
  Segmented,
  SelectField,
  TemporaryPasswordDialog,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  type Column,
  type Tone,
} from '@zaki/ui';
import { useDeferredValue, useState } from 'react';
import {
  useAction,
  useApi,
  useApiPages,
  roles as rolesApi,
  users as usersApi,
  type Role,
  type User,
} from '../api.js';
import { useT } from '../messages.js';
import { useSession } from '../session.js';
import { SettingsSheet } from './settings-tabs.js';

const TONE: Record<User['status'], Tone> = {
  INVITED: 'sel',
  ACTIVE: 'ok',
  LOCKED: 'warn',
  DISABLED: 'mute',
};

export function UsersScreen() {
  const t = useT();
  const { locale } = useLocale();
  const { can } = useSession();
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [password, setPassword] = useState<{ login: string; password: string } | null>(null);
  const list = useApiPages(usersApi.list, { query: q ? { q } : {} });
  const roles = useApi(rolesApi.list, {}, { enabled: can(rolesApi.list) });
  const mayEdit = can(usersApi.create) && can(rolesApi.list);

  useShortcuts(
    mayEdit
      ? [
          {
            combo: 'F3',
            label: t('users.new'),
            run: () => {
              setEditing('new');
            },
          },
        ]
      : [],
  );
  const roleNames = (user: User) =>
    [
      ...new Set(
        user.roles.map(({ roleId }) => roles.data?.items.find((role) => role.id === roleId)),
      ),
    ]
      .flatMap((role) => (role ? [locale === 'ar' ? role.nameAr : role.nameFr] : []))
      .join(locale === 'ar' ? '، ' : ', ');

  const columns: Column<User>[] = [
    {
      key: 'name',
      header: t('person.name'),
      share: 2,
      cell: (row) => (
        <b className="font-semibold">{(locale === 'ar' && row.fullNameAr) || row.fullName}</b>
      ),
    },
    {
      key: 'username',
      header: t('person.username'),
      share: 1.4,
      cell: (row) => <bdi>{row.username}</bdi>,
    },
    ...(roles.data ? [{ key: 'roles', header: t('users.roles'), share: 2, cell: roleNames }] : []),
    {
      key: 'status',
      header: t('users.status'),
      share: 1.5,
      cell: (row) => <Chip tone={TONE[row.status]}>{t(`users.${row.status}`)}</Chip>,
    },
    {
      key: 'pin',
      header: 'PIN',
      share: 0.8,
      cell: (row) => (row.hasPin ? t('state.yes') : <span className="text-ink3">–</span>),
    },
    {
      key: 'last',
      header: t('users.lastLogin'),
      figure: true,
      share: 1.7,
      cell: (row) => row.lastLoginAt && <InstantText value={row.lastLoginAt} />,
    },
    ...(mayEdit
      ? [
          {
            key: 'edit',
            pinned: true,
            header: <span className="sr-only">{t('action.edit')}</span>,
            share: 0.9,
            cell: (row: User) => (
              <span className="flex justify-end">
                <Button
                  variant="quiet"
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
    <SettingsSheet>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchField label={t('users.search')} value={typed} onChange={setTyped} />
        {mayEdit && (
          <Button
            variant="primary"
            combo="F3"
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('users.new')}
          </Button>
        )}
      </div>
      {list.error ? (
        <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <DataTable
          minWidth={940}
          label={t('page.settings.users')}
          columns={columns}
          rows={list.items}
          rowKey={(row) => row.id}
          loading={list.isFetching}
          empty={<EmptyState title={t('users.none')} />}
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
      {editing && roles.data && (
        <UserDialog
          user={editing === 'new' ? null : editing}
          roles={roles.data.items}
          onClose={() => {
            setEditing(null);
          }}
          onPassword={(login, value) => {
            setEditing(null);
            setPassword({ login, password: value });
          }}
        />
      )}
      {password && (
        <TemporaryPasswordDialog
          {...password}
          days={7}
          onDone={() => {
            setPassword(null);
          }}
        />
      )}
    </SettingsSheet>
  );
}

const ALL = 'all';

function UserDialog({
  user,
  roles,
  onClose,
  onPassword,
}: {
  user: User | null;
  roles: readonly Role[];
  onClose: () => void;
  onPassword: (login: string, password: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const { locale } = useLocale();
  const { me } = useSession();
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [fullNameAr, setFullNameAr] = useState(user?.fullNameAr ?? '');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [language, setLanguage] = useState<'fr' | 'ar'>(user?.locale === 'ar' ? 'ar' : 'fr');
  const [assigned, setAssigned] = useState(
    user?.roles.map(({ roleId, dossierId }) => ({ roleId, dossierId })) ?? [
      { roleId: '', dossierId: null },
    ],
  );
  const [temporaryPassword] = useState(randomPassword);
  const common = {
    fullName,
    fullNameAr: fullNameAr.trim() || null,
    phone: phone.trim() || null,
    locale: language,
    roles: assigned,
  };
  const createForm = useFormCheck(usersApi.create.body, { ...common, username, temporaryPassword });
  const editForm = useFormCheck(usersApi.update.body, { ...common, version: user?.version ?? 1 });
  const refresh = [usersApi.list, rolesApi.list];
  const create = useAction(usersApi.create, {
    refresh,
    onDone: (created) => {
      onPassword(created.username, temporaryPassword);
    },
  });
  const done = () => {
    onClose();
    toast(t('users.saved'));
  };
  const update = useAction(usersApi.update, { refresh, onDone: done });
  const setStatus = useAction(usersApi.setStatus, { refresh, onDone: done });
  const reset = useAction(usersApi.resetPassword, {
    refresh,
    onDone: () => {
      if (user) onPassword(user.username, temporaryPassword);
    },
  });
  const failure = create.error ?? update.error ?? setStatus.error ?? reset.error;
  const errors = { ...useServerFieldErrors(failure), ...(user ? editForm : createForm).errors };
  const params = { id: user?.id ?? '' };
  const self = user?.id === me.user.id;

  const submit = () => {
    if (user) {
      const body = editForm.check();
      if (body) update.mutate({ params, body });
    } else {
      const body = createForm.check();
      if (body) create.mutate({ body });
    }
  };
  return (
    <Dialog
      wide
      title={user ? user.fullName : t('users.new')}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t(user ? 'action.save' : 'users.create')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('person.name')}
          value={fullName}
          error={errors.fullName}
          onChange={(event) => {
            setFullName(event.target.value);
          }}
        />
        <TextField
          label={t('users.nameAr')}
          optional
          dir="rtl"
          lang="ar"
          value={fullNameAr}
          error={errors.fullNameAr}
          onChange={(event) => {
            setFullNameAr(event.target.value);
          }}
        />
        {!user && (
          <TextField
            label={t('person.username')}
            hint={t('person.usernameHint')}
            dir="ltr"
            autoCapitalize="none"
            autoComplete="off"
            value={username}
            error={errors.username}
            onChange={(event) => {
              setUsername(event.target.value.toLowerCase());
            }}
          />
        )}
        <TextField
          label={t('users.phone')}
          optional
          code
          type="tel"
          value={phone}
          error={errors.phone}
          onChange={(event) => {
            setPhone(event.target.value);
          }}
        />
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">{t('users.roles')}</legend>
        {assigned.map((item, index) => (
          <div key={index} className="flex flex-wrap items-start gap-3">
            <SelectField
              className="min-w-[200px] flex-1"
              label={t('users.role')}
              value={item.roleId}
              placeholder={t('users.chooseRole')}
              error={errors[`roles.${index}.roleId`]}
              options={roles.map((role) => ({
                value: role.id,
                label: locale === 'ar' ? role.nameAr : role.nameFr,
              }))}
              onChange={(roleId) => {
                setAssigned(
                  assigned.map((other, at) => (at === index ? { ...other, roleId } : other)),
                );
              }}
            />
            {me.dossiers.length > 1 && (
              <SelectField
                className="min-w-[200px] flex-1"
                label={t('users.where')}
                value={item.dossierId ?? ALL}
                options={[
                  { value: ALL, label: t('users.everywhere') },
                  ...me.dossiers.map((dossier) => ({
                    value: dossier.id,
                    label: dossier.legalName,
                  })),
                ]}
                onChange={(dossierId) => {
                  setAssigned(
                    assigned.map((other, at) =>
                      at === index
                        ? { ...other, dossierId: dossierId === ALL ? null : dossierId }
                        : other,
                    ),
                  );
                }}
              />
            )}
            {assigned.length > 1 && (
              <Button
                variant="quiet"
                className="mt-5"
                onClick={() => {
                  setAssigned(assigned.filter((_, at) => at !== index));
                }}
              >
                {t('action.remove')}
              </Button>
            )}
          </div>
        ))}
        <Button
          variant="quiet"
          className="justify-self-start"
          onClick={() => {
            setAssigned([...assigned, { roleId: '', dossierId: null }]);
          }}
        >
          {t('users.addRole')}
        </Button>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-ink2">{t('language.label')}</span>
        <Segmented
          label={t('language.label')}
          value={language}
          options={[
            { value: 'fr', label: 'Français', lang: 'fr' },
            { value: 'ar', label: 'العربية', lang: 'ar' },
          ]}
          onChange={setLanguage}
        />
      </div>
      {user && !self && (
        <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-4">
          <Button
            busy={reset.isPending}
            onClick={() => {
              reset.mutate({ params, body: { temporaryPassword } });
            }}
          >
            {t('users.resetPassword')}
          </Button>
          <Button
            variant={user.status === 'DISABLED' ? 'outline' : 'danger'}
            busy={setStatus.isPending}
            onClick={() => {
              setStatus.mutate({
                params,
                body: {
                  status: user.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED',
                  version: user.version,
                },
              });
            }}
          >
            {t(user.status === 'DISABLED' ? 'users.enable' : 'users.disable')}
          </Button>
          <span className="text-label text-ink2">{t('users.disableHint')}</span>
        </div>
      )}
    </Dialog>
  );
}

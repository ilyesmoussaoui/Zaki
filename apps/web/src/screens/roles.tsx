import { PERMISSIONS, type ModuleKey, type PermissionKey, type ResponseOf } from '@zaki/contracts';
import {
  Button,
  CheckField,
  Chip,
  cx,
  Dialog,
  ErrorNotice,
  LoadingLine,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useShortcuts,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, useApi, roles as rolesApi, type Role } from '../api.js';
import { fold, useT } from '../messages.js';
import { useSession } from '../session.js';
import { SettingsSheet } from './settings-tabs.js';

type Permission = ResponseOf<typeof rolesApi.permissions>['items'][number];
/** What the editor opens on: a role to change, or a new one copied from another. */
type Draft = { role: Role | null; from: Role | null };

export function RolesScreen() {
  const t = useT();
  const { locale } = useLocale();
  const { can } = useSession();
  const roles = useApi(rolesApi.list, {});
  const permissions = useApi(rolesApi.permissions, {});
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const mayEdit = can(rolesApi.create);
  useShortcuts(
    mayEdit
      ? [
          {
            combo: 'F3',
            label: t('roles.new'),
            run: () => {
              setDraft({ role: null, from: null });
            },
          },
        ]
      : [],
  );

  const error = roles.error ?? permissions.error;
  if (error) {
    return (
      <SettingsSheet>
        <ErrorNotice error={error} />
      </SettingsSheet>
    );
  }
  if (!roles.data || !permissions.data) return <LoadingLine active />;
  const role = roles.data.items.find((item) => item.id === selected) ?? roles.data.items[0];
  return (
    <SettingsSheet>
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-[300px_minmax(0,1fr)]">
        <div>
          <ul className="border-t border-ink">
            {roles.data.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={item === role}
                  className={cx(
                    'flex w-full items-baseline justify-between gap-3 border-b border-rule2 px-3 py-2.5 text-start',
                    item === role ? 'bg-carbon-wash font-semibold' : 'hover:bg-well',
                  )}
                  onClick={() => {
                    setSelected(item.id);
                  }}
                >
                  {locale === 'ar' ? item.nameAr : item.nameFr}
                  <span className="text-label font-normal text-ink2">
                    {t('roles.users', { count: item.userCount })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {mayEdit && (
            <Button
              className="mt-4 w-full"
              combo="F3"
              onClick={() => {
                setDraft({ role: null, from: null });
              }}
            >
              {t('roles.new')}
            </Button>
          )}
        </div>
        {role && (
          <section>
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ink pb-3">
              <div>
                <h2 className="text-name">{locale === 'ar' ? role.nameAr : role.nameFr}</h2>
                <p className="mt-1 text-ink2">
                  {t(role.isSystem ? 'roles.system' : 'roles.custom')}
                </p>
              </div>
              {mayEdit && (
                <span className="flex gap-3">
                  <Button
                    onClick={() => {
                      setDraft({ role: null, from: role });
                    }}
                  >
                    {t('roles.copy')}
                  </Button>
                  {!role.isSystem && (
                    <Button
                      variant="primary"
                      onClick={() => {
                        setDraft({ role, from: null });
                      }}
                    >
                      {t('action.edit')}
                    </Button>
                  )}
                </span>
              )}
            </div>
            <ul>
              {permissions.data.items
                .filter((item) => role.permissions.includes(item.key))
                .map((item) => (
                  <li
                    key={item.key}
                    className="flex items-center justify-between gap-4 border-b border-rule2 py-2.5"
                  >
                    {locale === 'ar' ? item.nameAr : item.nameFr}
                    {item.sensitive && <Chip tone="warn">{t('roles.sensitive')}</Chip>}
                  </li>
                ))}
            </ul>
          </section>
        )}
      </div>
      {draft && (
        <RoleDialog
          key={draft.role?.id ?? draft.from?.id ?? 'new'}
          draft={draft}
          permissions={permissions.data.items}
          onClose={(id) => {
            setDraft(null);
            if (id) setSelected(id);
          }}
        />
      )}
    </SettingsSheet>
  );
}

/** `Chef de dépôt` → `CHEF_DE_DEPOT`. Nobody should have to invent a code. */
export const codeOf = (name: string): string =>
  fold(name)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^[_0-9]+|_+$/g, '')
    .slice(0, 60);

function RoleDialog({
  draft: { role, from },
  permissions,
  onClose,
}: {
  draft: Draft;
  permissions: readonly Permission[];
  onClose: (id?: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const { locale } = useLocale();
  const { access } = useSession();
  const [nameFr, setNameFr] = useState(role?.nameFr ?? (from ? `${from.nameFr} 2` : ''));
  const [nameAr, setNameAr] = useState(role?.nameAr ?? (from ? `${from.nameAr} 2` : ''));
  // Copying a wider role than one's own keeps only what may be handed out.
  const mine = (key: PermissionKey) => access.permissions?.has(key) ?? false;
  const [chosen, setChosen] = useState<ReadonlySet<PermissionKey>>(
    new Set(role?.permissions ?? from?.permissions.filter(mine) ?? []),
  );
  const values = { nameFr, nameAr, permissions: [...chosen] };
  const createForm = useFormCheck(rolesApi.create.body, { ...values, code: codeOf(nameFr) });
  const editForm = useFormCheck(rolesApi.update.body, { ...values, version: role?.version ?? 1 });
  const options = {
    refresh: [rolesApi.list],
    onDone: (saved: Role) => {
      onClose(saved.id);
      toast(t('roles.saved'));
    },
  };
  const create = useAction(rolesApi.create, options);
  const update = useAction(rolesApi.update, options);
  const remove = useAction(rolesApi.remove, {
    refresh: [rolesApi.list],
    onDone: () => {
      onClose();
      toast(t('roles.removed'));
    },
  });
  const failure = create.error ?? update.error ?? remove.error;
  const errors = { ...useServerFieldErrors(failure), ...(role ? editForm : createForm).errors };
  const byModule = Map.groupBy(permissions, (item): ModuleKey => PERMISSIONS[item.key].module);
  return (
    <Dialog
      wide
      title={role ? (locale === 'ar' ? role.nameAr : role.nameFr) : t('roles.new')}
      onClose={() => {
        onClose();
      }}
      onSubmit={() => {
        if (role) {
          const body = editForm.check();
          if (body) update.mutate({ params: { id: role.id }, body });
        } else {
          const body = createForm.check();
          if (body) create.mutate({ body });
        }
      }}
      footer={
        <>
          {role?.userCount === 0 && (
            <Button
              variant="danger"
              className="me-auto"
              busy={remove.isPending}
              onClick={() => {
                remove.mutate({ params: { id: role.id } });
              }}
            >
              {t('roles.remove')}
            </Button>
          )}
          <Button
            onClick={() => {
              onClose();
            }}
          >
            {t('action.cancel')}
          </Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('roles.nameFr')}
          dir="ltr"
          value={nameFr}
          error={errors.nameFr ?? errors.code}
          onChange={(event) => {
            setNameFr(event.target.value);
          }}
        />
        <TextField
          label={t('roles.nameAr')}
          dir="rtl"
          lang="ar"
          value={nameAr}
          error={errors.nameAr}
          onChange={(event) => {
            setNameAr(event.target.value);
          }}
        />
      </div>
      <div className="max-h-[42vh] overflow-y-auto">
        {[...byModule].map(([module, items]) => (
          <fieldset key={module} className="mb-4">
            <legend className="w-full border-b border-ink pb-1.5 font-semibold">
              {t(`module.${module}`)}
            </legend>
            {items.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-4 border-b border-rule2"
              >
                <CheckField
                  label={locale === 'ar' ? item.nameAr : item.nameFr}
                  hint={mine(item.key) ? undefined : t('roles.notYours')}
                  disabled={!mine(item.key)}
                  checked={chosen.has(item.key)}
                  onChange={(on) => {
                    const next = new Set(chosen);
                    if (on) next.add(item.key);
                    else next.delete(item.key);
                    setChosen(next);
                  }}
                />
                {item.sensitive && <Chip tone="warn">{t('roles.sensitive')}</Chip>}
              </div>
            ))}
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}

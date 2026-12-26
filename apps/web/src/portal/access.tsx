import { api, portal, type api as Api } from '@zaki/contracts';
import { algiersDate, createTranslator, formatDate } from '@zaki/i18n';
import {
  Button,
  buttonClass,
  CheckField,
  Chip,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  InstantText,
  SearchField,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useToast,
  type Column,
  type Tone,
} from '@zaki/ui';
import { useDeferredValue, useState } from 'react';
import { useAction, useApiPages } from '../api.js';
import { ClientPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { changesOf } from '../shared/form.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { catalogs, useT } from './messages.js';

const TONES: Record<Api.PortalPerson['state'], Tone> = {
  INVITED: 'sel',
  EXPIRED: 'warn',
  ACTIVE: 'ok',
  DISABLED: 'mute',
};

/** The people of each client who may order. */
export function PortalAccess() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [typed, setTyped] = useState('');
  const [editing, setEditing] = useState<Api.PortalPerson | 'new' | null>(null);
  const [invitation, setInvitation] = useState<Api.PortalInvitation | null>(null);
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.portalPeople.list, { query: q ? { q } : {} });
  const mayEdit = can(api.portalPeople.update);
  const columns: Column<Api.PortalPerson>[] = [
    {
      key: 'person',
      header: t('access.person'),
      share: 1.8,
      cell: (row) => (
        <b className="font-semibold">
          <bdi>{row.fullName}</bdi>
        </b>
      ),
    },
    {
      key: 'client',
      header: t('access.client'),
      share: 2.2,
      cell: (row) => (
        <span className="flex flex-wrap items-baseline gap-x-2">
          <bdi>{name(row.clientName, row.clientNameAr)}</bdi>
          <Figure className="text-label text-ink2">{row.clientCode}</Figure>
        </span>
      ),
    },
    {
      key: 'login',
      header: t('access.login'),
      share: 1.8,
      cell: (row) => <Figure>{row.phone ?? row.email}</Figure>,
    },
    {
      key: 'state',
      header: t('access.state'),
      share: 2,
      cell: (row) => (
        <span className="flex gap-1.5">
          <Chip tone={TONES[row.state]}>{t(`access.${row.state}`)}</Chip>
          {row.seesAccount && <Chip>{t('access.balance')}</Chip>}
        </span>
      ),
    },
    {
      key: 'lastLogin',
      header: t('access.lastLogin'),
      share: 1.4,
      cell: (row) =>
        row.lastLoginAt ? (
          <InstantText value={row.lastLoginAt} />
        ) : (
          <span className="text-ink3">{t('access.never')}</span>
        ),
    },
    ...(mayEdit
      ? [
          {
            key: 'edit',
            pinned: true,
            header: <span className="sr-only">{t('action.edit')}</span>,
            share: 0.9,
            cell: (row: Api.PortalPerson) => (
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
  const showLink = (made: Api.PortalInvitation) => {
    setEditing(null);
    setInvitation(made);
  };
  return (
    <LedgerPage
      title={t('page.portal.access')}
      hint={t('access.hint')}
      filters={<SearchField label={t('access.search')} value={typed} onChange={setTyped} />}
    >
      <PagedTable
        pages={list}
        label={t('page.portal.access')}
        columns={columns}
        rowKey={(row) => row.id}
        minWidth={1020}
        empty={
          q ? (
            <EmptyState title={t('access.noMatch')} />
          ) : (
            <EmptyState title={t('access.none')}>{t('access.noneHint')}</EmptyState>
          )
        }
      />
      {can(api.portalPeople.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setEditing('new');
          }}
        >
          {t('access.invite')}
        </PrimaryAction>
      )}
      {editing === 'new' && (
        <NewPersonDialog
          onInvited={showLink}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {editing !== null && editing !== 'new' && (
        <EditPersonDialog
          person={editing}
          onInvited={showLink}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {invitation && (
        <InvitationDialog
          invitation={invitation}
          onDone={() => {
            setInvitation(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

interface Contact {
  fullName: string;
  phone: string;
  email: string;
  seesAccount: boolean;
}
/** What was typed, as the server keeps it. A phone that is not one goes as it is, to be refused. */
const bodyOf = ({ fullName, phone, email, seesAccount }: Contact) => ({
  fullName: fullName.trim(),
  phone: phone.trim() ? (portal.normalPhone(phone) ?? phone) : null,
  email: email.trim() ? email.trim().toLowerCase() : null,
  seesAccount,
});

function ContactFields({
  value,
  errors,
  onChange,
}: {
  value: Contact;
  errors: Partial<Record<string, string>>;
  onChange: (change: Partial<Contact>) => void;
}) {
  const t = useT();
  return (
    <>
      <TextField
        label={t('access.fullName')}
        dir="auto"
        autoComplete="off"
        value={value.fullName}
        error={errors['fullName']}
        onChange={(event) => {
          onChange({ fullName: event.target.value });
        }}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          code
          type="tel"
          label={t('access.phone')}
          hint={t('access.phoneHint')}
          autoComplete="off"
          value={value.phone}
          error={errors['phone']}
          onChange={(event) => {
            onChange({ phone: event.target.value });
          }}
        />
        <TextField
          type="email"
          label={t('access.email')}
          optional
          dir="ltr"
          autoComplete="off"
          value={value.email}
          error={errors['email']}
          onChange={(event) => {
            onChange({ email: event.target.value });
          }}
        />
      </div>
      <CheckField
        label={t('access.seesAccount')}
        hint={t('access.seesAccountHint')}
        checked={value.seesAccount}
        onChange={(seesAccount) => {
          onChange({ seesAccount });
        }}
      />
    </>
  );
}

function NewPersonDialog({
  onInvited,
  onClose,
}: {
  onInvited: (made: Api.PortalInvitation) => void;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const [client, setClient] = useState<Pick<
    Api.ClientSummary,
    'id' | 'legalName' | 'legalNameAr'
  > | null>(null);
  const [contact, setContact] = useState<Contact>({
    fullName: '',
    phone: '',
    email: '',
    seesAccount: true,
  });
  const form = useFormCheck(api.portalPeople.create.body, {
    clientId: client?.id,
    ...bodyOf(contact),
  });
  const create = useAction(api.portalPeople.create, {
    refresh: [api.portalPeople.list],
    onDone: onInvited,
  });
  const errors = { ...useServerFieldErrors(create.error), ...form.errors };
  return (
    <Dialog
      wide
      title={t('access.invite')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) create.mutate({ body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('access.create')}
          </Button>
        </>
      }
    >
      {create.error && <ErrorNotice error={create.error} />}
      {client ? (
        <div className="flex items-end justify-between gap-4 border-b border-rule pb-2">
          <div>
            <p className="text-label text-ink2">{t('access.client')}</p>
            <p className="text-name font-semibold">
              <bdi>{name(client.legalName, client.legalNameAr)}</bdi>
            </p>
          </div>
          <Button
            variant="quiet"
            onClick={() => {
              setClient(null);
            }}
          >
            {t('access.changeClient')}
          </Button>
        </div>
      ) : (
        <div>
          <ClientPicker onChoose={setClient} />
          {form.errors['clientId'] && (
            <p role="alert" className="mt-1 text-label text-stamp">
              {t('access.clientNeeded')}
            </p>
          )}
        </div>
      )}
      <ContactFields
        value={contact}
        errors={errors}
        onChange={(change) => {
          setContact({ ...contact, ...change });
        }}
      />
    </Dialog>
  );
}

function EditPersonDialog({
  person,
  onInvited,
  onClose,
}: {
  person: Api.PortalPerson;
  onInvited: (made: Api.PortalInvitation) => void;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const [contact, setContact] = useState<Contact>({
    fullName: person.fullName,
    phone: person.phone ?? '',
    email: person.email ?? '',
    seesAccount: person.seesAccount,
  });
  const [isActive, setActive] = useState(person.state !== 'DISABLED');
  const before = {
    fullName: person.fullName,
    phone: person.phone,
    email: person.email,
    seesAccount: person.seesAccount,
    isActive: person.state !== 'DISABLED',
  };
  const after = { ...bodyOf(contact), isActive };
  const form = useFormCheck(api.portalPeople.update.body, { ...after, version: person.version });
  const refresh = [api.portalPeople.list];
  const update = useAction(api.portalPeople.update, {
    refresh,
    onDone: () => {
      onClose();
      toast(t('access.saved'));
    },
  });
  const invite = useAction(api.portalPeople.invite, { refresh, onDone: onInvited });
  const failure = update.error ?? invite.error;
  const errors = { ...useServerFieldErrors(update.error), ...form.errors };
  return (
    <Dialog
      wide
      title={person.fullName}
      onClose={onClose}
      onSubmit={() => {
        if (!form.check()) return;
        update.mutate({
          params: { id: person.id },
          body: { ...changesOf(before, after), version: person.version },
        });
      }}
      footer={
        <>
          {person.state !== 'DISABLED' && (
            <Button
              className="me-auto"
              busy={invite.isPending}
              onClick={() => {
                invite.mutate({ params: { id: person.id } });
              }}
            >
              {t('access.newLink')}
            </Button>
          )}
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <p className="text-ink2">
        <bdi>{name(person.clientName, person.clientNameAr)}</bdi>
      </p>
      <ContactFields
        value={contact}
        errors={errors}
        onChange={(change) => {
          setContact({ ...contact, ...change });
        }}
      />
      <CheckField
        label={t('access.isActive')}
        hint={t('access.isActiveHint')}
        checked={isActive}
        onChange={setActive}
      />
    </Dialog>
  );
}

const LINES = { fr: createTranslator(catalogs, 'fr'), ar: createTranslator(catalogs, 'ar') };

/** Shown once. Closing it is the only way on, so nobody loses it by a stray Escape. */
function InvitationDialog({
  invitation: { person, link, expiresAt },
  onDone,
}: {
  invitation: Api.PortalInvitation;
  onDone: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const { dossier, me } = useSession();
  const [isCopied, setCopied] = useState(false);
  const date = formatDate(algiersDate(expiresAt));
  const company =
    (locale === 'ar' ? dossier?.legalNameAr : null) ?? dossier?.legalName ?? me.tenant.displayName;
  const message = LINES[locale === 'ar' ? 'ar' : 'fr']('invitation.message', {
    name: person.fullName,
    company,
    date,
    link,
  })
    // The marks that keep words in order on our page would stand inside the link.
    .replace(/[\u2068\u2069]/g, '');
  return (
    <Dialog
      wide
      title={t('invitation.title', { name: person.fullName })}
      onClose={() => undefined}
      onSubmit={onDone}
      footer={
        <>
          <Button
            onClick={() => {
              void navigator.clipboard.writeText(link).then(() => {
                setCopied(true);
              });
            }}
          >
            {t(isCopied ? 'action.copied' : 'action.copy')}
          </Button>
          {person.phone && (
            <a
              href={`https://wa.me/${person.phone.slice(1)}?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClass('outline')}
            >
              {t('invitation.whatsapp')}
            </a>
          )}
          <Button type="submit" variant="primary">
            {t('invitation.done')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('invitation.text', { date })}</p>
      <div className="bg-well p-4">
        <p className="text-label text-ink2">{t('invitation.link')}</p>
        <p dir="ltr" className="font-figure text-[17px] font-semibold break-all rtl:text-right">
          {link}
        </p>
      </div>
    </Dialog>
  );
}

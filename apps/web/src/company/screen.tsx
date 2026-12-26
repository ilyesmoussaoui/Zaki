import {
  Amount,
  Box,
  Button,
  CheckField,
  Chip,
  DateField,
  ErrorNotice,
  Figure,
  LoadingLine,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, WILAYAS } from '@zaki/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAction, useApi } from '../api.js';
import { SettingsSheet } from '../screens/settings-tabs.js';
import { useSession } from '../session.js';
import { changesOf, FULL, HALF, Part, THIRD } from '../shared/form.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';

type Profile = ResponseOf<typeof api.company.read>;
type Picture = Pick<ResponseOf<typeof api.company.logo>, 'bytes' | 'mimeType'>;

/** What prints on every document, and the few rules a company sets for itself. */
export function Company() {
  const query = useApi(api.company.read, {});
  return (
    <SettingsSheet>
      <LoadingLine active={query.isFetching && !query.data} />
      {query.error && <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && (
        <CompanyForm key={`${query.data.id}.${query.data.version}`} profile={query.data} />
      )}
    </SettingsSheet>
  );
}

const TEXTS = [
  'tradeName',
  'phone',
  'email',
  'website',
  'taxOffice',
  'cnasEmployerNumber',
  'cacobatphNumber',
  'blAuthorizationNo',
  'blAuthorizationDate',
] as const;
type TextKey = (typeof TEXTS)[number];

const draftOf = (profile: Profile) => ({
  ...(Object.fromEntries(TEXTS.map((key) => [key, profile[key] ?? ''])) as Record<TextKey, string>),
  closingGraceTime: profile.closingGraceTime,
  stampRefundReducesG50: profile.stampRefundReducesG50,
  vanIssueMode: profile.vanIssueMode,
  logoFileId: profile.logoFileId,
});
type Draft = ReturnType<typeof draftOf>;

const settingsOf = (draft: Draft) => ({
  ...(Object.fromEntries(TEXTS.map((key) => [key, draft[key].trim() || null])) as Record<
    TextKey,
    string | null
  >),
  closingGraceTime: draft.closingGraceTime,
  stampRefundReducesG50: draft.stampRefundReducesG50,
  vanIssueMode: draft.vanIssueMode,
  logoFileId: draft.logoFileId,
});

function CompanyForm({ profile }: { profile: Profile }) {
  const t = useT();
  const toast = useToast();
  const { can } = useSession();
  const mayEdit = can(api.company.update);
  const [initial] = useState(() => draftOf(profile));
  const [draft, setDraft] = useState(initial);
  const [picked, setPicked] = useState<Picture | null>(null);
  const [attempted, setAttempted] = useState(false);
  const saved = useApi(api.company.logo, {}, { enabled: profile.logoFileId !== null });
  const picture = draft.logoFileId === null ? null : (picked ?? saved.data ?? null);

  const changes = changesOf(settingsOf(initial), settingsOf(draft));
  const dirty = Object.keys(changes).length > 0;
  const body = { ...changes, version: profile.version };
  const form = useFormCheck(api.company.update.body, body);
  const update = useAction(api.company.update, {
    refresh: [api.company.read, api.company.logo, api.vanTours.readiness],
    onDone: () => {
      toast(t('company.saved'));
    },
  });
  const errors: Record<string, string | undefined> = {
    ...useServerFieldErrors(update.error),
    ...form.errors,
  };
  const number = draft.blAuthorizationNo.trim();
  const date = draft.blAuthorizationDate.trim();
  const isAlone = (number === '') !== (date === '');
  const isFuture = /^\d{4}-/.test(date) && date > algiersDate(new Date());
  if (attempted && isAlone) {
    errors[number === '' ? 'blAuthorizationNo' : 'blAuthorizationDate'] ??= t('company.blBoth');
  }
  if (isFuture) errors.blAuthorizationDate = t('company.blFuture');

  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const text = (
    key: Exclude<TextKey, 'blAuthorizationDate'>,
    label: string,
    extra: Partial<Parameters<typeof TextField>[0]> = {},
  ) => (
    <TextField
      label={label}
      readOnly={!mayEdit}
      dir="auto"
      autoComplete="off"
      value={draft[key]}
      error={errors[key]}
      onChange={(event) => {
        set({ [key]: event.target.value });
      }}
      {...extra}
    />
  );
  return (
    <div className="grid items-start gap-8 min-[1100px]:grid-cols-[1fr_380px]">
      <div className="grid min-w-0 gap-6">
        {update.error && <ErrorNotice error={update.error} />}
        <Part title={t('company.legal')}>
          <LegalIdentity profile={profile} />
        </Part>
        <Part title={t('company.contact')}>
          {text('tradeName', t('company.tradeName'), { className: HALF })}
          {text('phone', t('company.phone'), { className: HALF, code: true, type: 'tel' })}
          {text('email', t('company.email'), { className: HALF, dir: 'ltr', type: 'email' })}
          {text('website', t('company.website'), { className: HALF, dir: 'ltr' })}
          <LogoField
            picture={picture}
            readOnly={!mayEdit}
            error={errors.logoFileId}
            onChange={(next) => {
              setPicked(next?.picture ?? null);
              set({ logoFileId: next?.id ?? null });
            }}
          />
        </Part>
        <Part title={t('company.numbers')}>
          {text('taxOffice', t('company.taxOffice'), { className: FULL })}
          {text('cnasEmployerNumber', t('company.cnas'), { className: HALF, code: true })}
          {text('cacobatphNumber', t('company.cacobatph'), { className: HALF, code: true })}
        </Part>
        <Part title={t('company.bl')}>
          <p className={`${FULL} max-w-[64ch] text-ink2`}>{t('company.blHint')}</p>
          {text('blAuthorizationNo', t('company.blNumber'), { className: HALF, code: true })}
          <DateField
            className={HALF}
            label={t('company.blDate')}
            readOnly={!mayEdit}
            value={draft.blAuthorizationDate}
            error={errors.blAuthorizationDate}
            onChange={(blAuthorizationDate) => {
              set({ blAuthorizationDate });
            }}
          />
          {draft.vanIssueMode && (
            <div className={FULL}>
              <CheckField
                label={t('company.vanInvoices')}
                hint={t('company.vanInvoicesHint')}
                disabled={!mayEdit}
                checked={draft.vanIssueMode === 'DIRECT_FACTURE'}
                onChange={(invoices) => {
                  set({ vanIssueMode: invoices ? 'DIRECT_FACTURE' : 'BL_THEN_FACTURE' });
                }}
              />
            </div>
          )}
        </Part>
        <Part title={t('company.cash')}>
          <TextField
            className={THIRD}
            code
            inputMode="numeric"
            placeholder="12:00"
            maxLength={5}
            label={t('company.closing')}
            readOnly={!mayEdit}
            value={draft.closingGraceTime}
            error={errors.closingGraceTime}
            onChange={(event) => {
              set({ closingGraceTime: event.target.value });
            }}
          />
          <p className="col-span-2 self-end pb-2 text-label text-ink2 min-[700px]:col-span-4">
            {t('company.closingHint')}
          </p>
          <div className={FULL}>
            <CheckField
              label={t('company.stampRefund')}
              hint={t('company.stampRefundHint')}
              disabled={!mayEdit}
              checked={draft.stampRefundReducesG50}
              onChange={(stampRefundReducesG50) => {
                set({ stampRefundReducesG50 });
              }}
            />
          </div>
        </Part>
      </div>
      <div className="grid min-w-0 gap-4 bg-desk p-3 min-[1100px]:sticky min-[1100px]:top-4">
        <Letterhead profile={profile} draft={draft} picture={picture} />
        {profile.establishments.length > 0 && (
          <Box title={t('company.sites')}>
            <Establishments items={profile.establishments} />
          </Box>
        )}
      </div>
      {mayEdit && dirty && (
        <PrimaryAction
          busy={update.isPending}
          onRun={() => {
            setAttempted(true);
            const checked = form.check();
            if (checked && !isAlone && !isFuture) update.mutate({ body: checked });
          }}
        >
          {t('action.save')}
        </PrimaryAction>
      )}
    </div>
  );
}

/** Entered by the vendor, because the licence depends on it. Here to be read and compared. */
function LegalIdentity({ profile }: { profile: Profile }) {
  const t = useT();
  const { locale } = useLocale();
  const wilaya = WILAYAS[profile.wilayaCode];
  const rows: [string, ReactNode][] = [
    ['RC', <Figure key="rc">{profile.rc}</Figure>],
    ['NIF', <Figure key="nif">{profile.nif}</Figure>],
    ['NIS', <Figure key="nis">{profile.nis}</Figure>],
    ['AI', <Figure key="ai">{profile.ai}</Figure>],
    [t('company.regime'), t(`company.regime.${profile.taxRegime}`)],
    ...(profile.shareCapital
      ? [
          [t('company.capital'), <Amount key="c" value={profile.shareCapital} />] as [
            string,
            ReactNode,
          ],
        ]
      : []),
    ...(profile.activityLabel
      ? [[t('company.activity'), <bdi key="a">{profile.activityLabel}</bdi>] as [string, ReactNode]]
      : []),
    [
      t('company.wilaya'),
      <span key="w">
        <Figure>{profile.wilayaCode}</Figure> {locale === 'ar' ? wilaya?.ar : wilaya?.fr}
      </span>,
    ],
  ];
  return (
    <div className={FULL}>
      <p className="text-name leading-tight">
        <bdi>{profile.legalName}</bdi>
      </p>
      {profile.legalNameAr && (
        <p lang="ar" dir="rtl" className="mt-0.5 w-fit text-name leading-snug">
          {profile.legalNameAr}
        </p>
      )}
      <dl className="mt-3 grid gap-x-8 min-[700px]:grid-cols-2">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex items-baseline justify-between gap-4 border-b border-rule2 py-1.5"
          >
            <dt className="shrink-0 text-ink2">{label}</dt>
            <dd className="min-w-0 text-end">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2.5 text-label text-ink2">{t('company.legalHint')}</p>
    </div>
  );
}

function LogoImage({ picture, className }: { picture: Picture; className: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(
      new Blob([new Uint8Array(picture.bytes)], { type: picture.mimeType }),
    );
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
    };
  }, [picture]);
  return url ? <img src={url} alt="" className={className} /> : null;
}

function LogoField({
  picture,
  readOnly,
  error,
  onChange,
}: {
  picture: Picture | null;
  readOnly: boolean;
  error: string | undefined;
  onChange: (next: { id: string; picture: Picture } | null) => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [refusal, setRefusal] = useState<'company.logoType' | 'company.logoSize' | null>(null);
  const upload = useAction(api.files.upload, {});
  const choose = async (file: File) => {
    const isPicture = file.type === 'image/png' || file.type === 'image/jpeg';
    const problem = !isPicture
      ? 'company.logoType'
      : file.size > api.LOGO_MAX_BYTES
        ? 'company.logoSize'
        : null;
    setRefusal(problem);
    if (problem) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    upload.mutate(
      { query: { name: file.name }, body: bytes },
      {
        onSuccess: ({ id }) => {
          onChange({ id, picture: { bytes, mimeType: file.type } });
        },
      },
    );
  };
  const note = refusal ? t(refusal) : error;
  return (
    <div className={FULL}>
      <p className="mb-1 text-label text-ink2">{t('company.logo')}</p>
      <div className="flex flex-wrap items-center gap-4">
        {picture && (
          <span className="grid h-[72px] w-[168px] place-items-center border border-rule bg-sheet p-2">
            <LogoImage picture={picture} className="max-h-full max-w-full object-contain" />
          </span>
        )}
        {!readOnly && (
          <>
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              tabIndex={-1}
              aria-label={t('company.logo')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void choose(file);
              }}
            />
            <Button busy={upload.isPending} onClick={() => input.current?.click()}>
              {t(picture ? 'company.logoReplace' : 'company.logoAdd')}
            </Button>
            {picture && (
              <Button
                variant="quiet"
                onClick={() => {
                  onChange(null);
                }}
              >
                {t('action.remove')}
              </Button>
            )}
          </>
        )}
      </div>
      {upload.error && <ErrorNotice className="mt-3" error={upload.error} />}
      {note ? (
        <p role="alert" className="mt-1.5 text-label text-stamp">
          {note}
        </p>
      ) : (
        !readOnly && <p className="mt-1.5 text-label text-ink2">{t('company.logoHint')}</p>
      )}
    </div>
  );
}

/** The top of an invoice, as the print engine lays it out, following the typing. */
function Letterhead({
  profile,
  draft,
  picture,
}: {
  profile: Profile;
  draft: Draft;
  picture: Picture | null;
}) {
  const t = useT();
  const contact = [draft.phone.trim(), draft.email.trim()].filter(Boolean);
  return (
    <section>
      <h2 className="text-[15px]">{t('company.preview')}</h2>
      <p className="mb-2 text-label text-ink2">{t('company.previewHint')}</p>
      <div dir="ltr" lang="fr" className="border border-rule bg-sheet px-5 pt-5 pb-6">
        {picture && (
          <LogoImage picture={picture} className="mb-2 max-h-16 max-w-[200px] object-contain" />
        )}
        <p className="text-[17px] leading-tight font-semibold">{profile.legalName}</p>
        {profile.legalNameAr && (
          <p lang="ar" dir="rtl" className="w-fit text-[16px] leading-snug font-semibold">
            {profile.legalNameAr}
          </p>
        )}
        <div className="mt-2 border-t-2 border-ink pt-2 text-label leading-relaxed">
          {profile.activityLabel && <p>{profile.activityLabel}</p>}
          <p>{profile.address}</p>
          {contact.length > 0 && <p className="break-words">{contact.join(' · ')}</p>}
          <dl className="mt-1.5 grid grid-cols-[34px_1fr] gap-x-2">
            {(['rc', 'nif', 'nis', 'ai'] as const).map((key) => (
              <div key={key} className="contents">
                <dt className="text-ink2 uppercase">{key}</dt>
                <dd className="figure">{profile[key]}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

function Establishments({ items }: { items: Profile['establishments'] }) {
  const t = useT();
  const name = useNames();
  return (
    <ul className="divide-y divide-rule2">
      {items.map((site) => (
        <li key={site.id} className="py-2">
          <div className="flex items-baseline justify-between gap-3">
            <b className="min-w-0 font-semibold">
              <bdi>{name(site.name, site.nameAr)}</bdi>
            </b>
            {site.isHeadOffice ? (
              <Chip tone="sel">{t('company.headOffice')}</Chip>
            ) : (
              <Figure className="text-ink2">{site.code}</Figure>
            )}
          </div>
          <p className="text-label text-ink2">
            <bdi>{name(site.address, site.addressAr)}</bdi>
          </p>
        </li>
      ))}
    </ul>
  );
}

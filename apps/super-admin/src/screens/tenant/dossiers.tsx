import { platform } from '@zaki/contracts';
import { WILAYAS } from '@zaki/i18n';
import {
  Button,
  Chip,
  Dialog,
  ErrorNotice,
  Facts,
  Figure,
  Section,
  omit,
  TextField,
  useFormCheck,
  useLocale,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { can, useAction } from '../../api.js';
import {
  dossierBody,
  DossierFields,
  EMPTY_DOSSIER,
  type DossierDraft,
} from '../../dossier-form.js';
import { useT } from '../../messages.js';
import { ReasonDialog } from '../../reason-dialog.js';
import { useMe } from '../../session.js';

type Dossier = platform.Tenant['dossiers'][number];
const REFRESH = [platform.tenants.get, platform.entitlements.get];

/** The legal entities of the client. Each has its own numbering, stock and G50. */
export function DossiersTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const me = useMe();
  const { locale } = useLocale();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Dossier | null>(null);
  const [archiving, setArchiving] = useState<Dossier | null>(null);
  const archive = useAction(platform.tenants.archiveDossier, {
    refresh: REFRESH,
    onDone: () => {
      setArchiving(null);
      toast(t('dossier.archived'));
    },
  });
  const editable = can(me, platform.tenants.updateDossier) && tenant.status !== 'ARCHIVED';
  const dossiers = tenant.dossiers.filter((item) => item.archivedAt === null);
  return (
    <div className="px-7 pt-6 pb-10">
      <Section
        title={t('tab.dossiers')}
        hint={t('dossier.hint')}
        action={
          can(me, platform.tenants.addDossier) &&
          tenant.status !== 'ARCHIVED' && (
            <Button
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('dossier.add')}
            </Button>
          )
        }
      >
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(400px,100%),1fr))] gap-x-10">
          {dossiers.map((dossier) => (
            <article key={dossier.id} className="py-5">
              <div className="mb-2 flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-[17px]">{dossier.legalName}</h3>
                  {dossier.legalNameAr && (
                    <p className="mt-0.5 text-ink2">
                      <bdi lang="ar">{dossier.legalNameAr}</bdi>
                    </p>
                  )}
                </div>
                <span className="flex gap-1.5">
                  {dossier.isDefault && <Chip>{t('dossier.default')}</Chip>}
                  <Chip>{dossier.code}</Chip>
                </span>
              </div>
              <Facts
                items={[
                  { label: t('legal.form'), value: t(`form.${dossier.legalForm}`) },
                  { label: t('legal.regime'), value: t(`regime.${dossier.taxRegime}`) },
                  ...(['rc', 'nif', 'nis', 'ai'] as const).map((field) => {
                    const warning = dossier.warnings.find((item) => item.field === field);
                    return {
                      label: t(`legal.${field}`),
                      value: (
                        <>
                          <Figure className="text-figure">{dossier[field]}</Figure>
                          {warning && (
                            <span className="block text-label font-normal text-warn">
                              {t(`dossier.${warning.code}`)}
                            </span>
                          )}
                        </>
                      ),
                    };
                  }),
                  {
                    label: t('legal.address'),
                    value: (
                      <>
                        <bdi>{dossier.address}</bdi>
                        {locale === 'ar' ? '، ' : ', '}
                        {WILAYAS[dossier.wilayaCode]?.[locale === 'ar' ? 'ar' : 'fr']}
                      </>
                    ),
                  },
                ]}
              />
              {editable && (
                <div className="mt-2 flex gap-5">
                  <Button
                    variant="quiet"
                    className="px-0!"
                    onClick={() => {
                      setEditing(dossier);
                    }}
                  >
                    {t('action.edit')}
                  </Button>
                  {!dossier.isDefault && (
                    <Button
                      variant="quiet"
                      className="px-0!"
                      onClick={() => {
                        setArchiving(dossier);
                      }}
                    >
                      {t('dossier.archive')}
                    </Button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      </Section>
      {editing && (
        <EditDossier
          tenantId={tenant.id}
          dossier={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {archiving && (
        <ReasonDialog
          title={t('dossier.archiveTitle', { name: archiving.legalName })}
          text={t('dossier.archiveText')}
          confirm={t('dossier.archive')}
          danger
          busy={archive.isPending}
          error={archive.error}
          onClose={() => {
            setArchiving(null);
            archive.reset();
          }}
          onConfirm={(reason) => {
            archive.mutate({
              params: { id: tenant.id, dossierId: archiving.id },
              body: { reason, version: archiving.version },
            });
          }}
        />
      )}
      {adding && (
        <AddDossier
          tenant={tenant}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function AddDossier({ tenant, onClose }: { tenant: platform.Tenant; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [draft, setDraft] = useState({ ...EMPTY_DOSSIER, code: `S${tenant.dossiers.length + 1}` });
  const form = useFormCheck(platform.dossierInput, dossierBody(draft));
  const add = useAction(platform.tenants.addDossier, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('dossier.added'));
    },
  });
  return (
    <Dialog
      wide
      title={t('dossier.add')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) add.mutate({ params: { id: tenant.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={add.isPending}>
            {t('dossier.add')}
          </Button>
        </>
      }
    >
      {add.error && <ErrorNotice error={add.error} />}
      <TextField
        code
        className="max-w-[180px]"
        label={t('dossier.code')}
        hint={t('dossier.codeHint')}
        value={draft.code}
        error={form.errors.code}
        onChange={(event) => {
          setDraft({ ...draft, code: event.target.value.toUpperCase() });
        }}
      />
      <DossierFields value={draft} onChange={setDraft} errors={form.errors} />
    </Dialog>
  );
}

function EditDossier({
  tenantId,
  dossier,
  onClose,
}: {
  tenantId: string;
  dossier: Dossier;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [draft, setDraft] = useState({
    code: dossier.code,
    legalName: dossier.legalName,
    legalNameAr: dossier.legalNameAr ?? '',
    legalForm: dossier.legalForm,
    taxRegime: dossier.taxRegime,
    rc: dossier.rc,
    nif: dossier.nif,
    nis: dossier.nis,
    ai: dossier.ai,
    address: dossier.address,
    wilayaCode: dossier.wilayaCode,
    phone: dossier.phone ?? '',
  } as DossierDraft);
  const [reason, setReason] = useState('');
  const form = useFormCheck(platform.tenants.updateDossier.body, {
    ...omit(dossierBody(draft), 'code'),
    reason,
    version: dossier.version,
  });
  const save = useAction(platform.tenants.updateDossier, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('dossier.saved'));
    },
  });
  return (
    <Dialog
      wide
      title={dossier.legalName}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) save.mutate({ params: { id: tenantId, dossierId: dossier.id }, body });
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
      {save.error && <ErrorNotice error={save.error} />}
      <p className="text-ink2">{t('dossier.editHint')}</p>
      <DossierFields value={draft} onChange={setDraft} errors={form.errors} />
      <TextField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        value={reason}
        error={form.errors.reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </Dialog>
  );
}

import {
  Button,
  DateField,
  ErrorNotice,
  Figure,
  SelectField,
  TextAreaField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { typing } from '../decimal.js';
import { SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { changesOf, FULL, HALF, Part, THIRD } from '../shared/form.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { fileHref, FILES, INCOTERMS, isBefore, useKeepFile, type ImportFile } from './files.js';
import { useT } from './messages.js';

interface Draft {
  supplier: { id: string; name: string } | null;
  incoterm: Api.ImportFile['incoterm'];
  currencyCode: string;
  warehouseId: string;
  bankName: string;
  domiciliationNo: string;
  shippedOn: string;
  arrivedOn: string;
  clearedOn: string;
  billOfLading: string;
  containers: string;
  originCountry: string;
  d10Number: string;
  d10Date: string;
  customsOffice: string;
  customsRate: string;
  notes: string;
}
const draftOf = (file?: ImportFile): Draft => ({
  supplier: file ? { id: file.supplierId, name: file.supplierName } : null,
  incoterm: file?.incoterm ?? 'CIF',
  currencyCode: file?.currencyCode ?? 'EUR',
  warehouseId: file?.warehouseId ?? '',
  bankName: file?.bankName ?? '',
  domiciliationNo: file?.domiciliationNo ?? '',
  shippedOn: file?.shippedOn ?? '',
  arrivedOn: file?.arrivedOn ?? '',
  clearedOn: file?.clearedOn ?? '',
  billOfLading: file?.billOfLading ?? '',
  containers: file?.containerNumbers.join(' ') ?? '',
  originCountry: file?.originCountry ?? '',
  d10Number: file?.d10Number ?? '',
  d10Date: file?.d10Date ?? '',
  customsOffice: file?.customsOffice ?? '',
  customsRate: typing(file?.customsRate),
  notes: file?.notes ?? '',
});
const bodyOf = ({ supplier, containers, customsRate, ...draft }: Draft) => ({
  supplierId: supplier?.id ?? '',
  incoterm: draft.incoterm,
  currencyCode: draft.currencyCode,
  warehouseId: draft.warehouseId || null,
  bankName: draft.bankName || null,
  domiciliationNo: draft.domiciliationNo || null,
  shippedOn: draft.shippedOn || null,
  arrivedOn: draft.arrivedOn || null,
  clearedOn: draft.clearedOn || null,
  billOfLading: draft.billOfLading || null,
  containerNumbers: containers.split(/[\s,;،]+/).filter(Boolean),
  originCountry: draft.originCountry.toUpperCase() || null,
  d10Number: draft.d10Number || null,
  d10Date: draft.d10Date || null,
  customsOffice: draft.customsOffice || null,
  customsRate: customsRate.replace(/\s/g, '').replace(',', '.') || null,
  notes: draft.notes || null,
});
type TextKey = Exclude<keyof Draft, 'supplier' | 'incoterm'>;

/** Who sells, on which terms, and the papers that follow the goods. */
export function HeaderForm({ file }: { file?: ImportFile }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const keep = useKeepFile();
  const [location, navigate] = useLocation();
  const [initial] = useState(() => draftOf(file));
  const [draft, setDraft] = useState(initial);
  const [choosing, setChoosing] = useState(!file);
  const [leaving, setLeaving] = useState(false);
  const warehouses = useApi(api.warehouses.list, {});
  const known = useApi(api.exchangeRates.list, {});
  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const before = bodyOf(initial);
  const body = bodyOf(draft);
  const changes = changesOf(before, body);
  const dirty = Object.keys(changes).length > 0;
  const form = useFormCheck(api.importFiles.create.body, body);
  const done = (answer: ImportFile) => {
    keep(answer);
    toast(t(file ? 'header.saved' : 'header.created'));
    navigate(fileHref(answer.id), { replace: true });
  };
  const create = useAction(api.importFiles.create, { onDone: done });
  const update = useAction(api.importFiles.update, { onDone: done });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const back = file ? fileHref(file.id) : FILES;
  const save = () => {
    const checked = form.check();
    if (!checked) return;
    if (!file) create.mutate({ body: checked });
    else if (dirty)
      update.mutate({ params: { id: file.id }, body: { ...changes, version: file.version } });
    else navigate(back);
  };
  const leave = () => {
    if (dirty) setLeaving(true);
    else navigate(back);
  };
  // The debt and the stock already carry these.
  const fixed = file !== undefined && !isBefore(file);
  useShortcuts([
    ...(fixed
      ? []
      : [
          {
            combo: 'F4',
            label: t('file.supplier'),
            run: () => {
              setChoosing(true);
            },
          },
        ]),
    { combo: 'Escape', label: t('action.close'), run: leave },
  ]);

  const text = (key: TextKey, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField
      label={t(`file.${key}`)}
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
  const date = (key: 'shippedOn' | 'arrivedOn' | 'clearedOn' | 'd10Date', className = THIRD) => (
    <DateField
      className={className}
      label={t(`file.${key}`)}
      value={draft[key]}
      error={errors[key]}
      onChange={(value) => {
        set({ [key]: value });
      }}
    />
  );
  const currency = known.data?.currencies.find(({ code }) => code === draft.currencyCode);
  const depots = (warehouses.data?.items ?? []).filter(
    (item) =>
      (!item.isArchived && item.canReceive && item.kind !== 'VAN') || item.id === draft.warehouseId,
  );
  return (
    <>
      <Workspace>
        <div className="px-6 pt-5 pb-4">
          <h1 className="text-title">{t(file ? 'header.edit' : 'list.new')}</h1>
          {file ? (
            <Figure className="text-[17px] font-semibold">{file.number}</Figure>
          ) : (
            <p className="text-ink2">{t('header.hint')}</p>
          )}
        </div>
        <div className="grid gap-5 px-6 pb-8">
          {failure && <ErrorNotice error={failure} />}
          <Part title={t('header.deal')}>
            <div className={FULL}>
              {choosing ? (
                <SupplierPicker
                  onChoose={(chosen) => {
                    const code = chosen.currencyCode;
                    const offered = known.data?.currencies.some((item) => item.code === code);
                    set({
                      supplier: { id: chosen.id, name: chosen.legalName },
                      ...(offered && code !== 'DZD' && !file?.invoices.length
                        ? { currencyCode: code }
                        : {}),
                    });
                    setChoosing(false);
                  }}
                  {...(draft.supplier
                    ? {
                        onLeave: () => {
                          setChoosing(false);
                        },
                      }
                    : {})}
                  {...(can(api.suppliers.create)
                    ? {
                        onCreate: (typed: string) => {
                          navigate(
                            `/purchases/suppliers/new?name=${encodeURIComponent(typed)}&back=${encodeURIComponent(location)}`,
                          );
                        },
                      }
                    : {})}
                />
              ) : (
                <div className="flex flex-wrap items-baseline gap-x-4">
                  <p className="text-name font-semibold">
                    <bdi>{draft.supplier?.name}</bdi>
                  </p>
                  {!fixed && (
                    <Button
                      variant="quiet"
                      className="h-auto!"
                      onClick={() => {
                        setChoosing(true);
                      }}
                    >
                      {t('header.changeSupplier')}
                    </Button>
                  )}
                </div>
              )}
              {errors.supplierId && !draft.supplier && (
                <p role="alert" className="mt-1 text-label text-stamp">
                  {t('header.needSupplier')}
                </p>
              )}
            </div>
            <SelectField
              className={HALF}
              label={t('file.incoterm')}
              value={draft.incoterm}
              options={INCOTERMS.map((value) => ({
                value,
                label: `${value} · ${t(`incoterm.${value}`)}`,
              }))}
              onChange={(incoterm) => {
                set({ incoterm });
              }}
            />
            <SelectField
              className={HALF}
              label={t('file.currency')}
              disabled={fixed || Boolean(file?.invoices.length)}
              hint={file?.invoices.length ? t('header.currencyFixed') : undefined}
              value={draft.currencyCode}
              options={(known.data?.currencies ?? []).map((item) => ({
                value: item.code,
                label: `${item.code} · ${name(item.nameFr, item.nameAr)}`,
              }))}
              onChange={(currencyCode) => {
                set({ currencyCode });
              }}
            />
            {depots.length > 1 && (
              <SelectField
                className={HALF}
                label={t('file.warehouse')}
                disabled={fixed}
                value={draft.warehouseId || (depots.find((item) => item.isDefault)?.id ?? '')}
                options={depots.map((item) => ({
                  value: item.id,
                  label: name(item.name, item.nameAr),
                }))}
                onChange={(warehouseId) => {
                  set({ warehouseId });
                }}
              />
            )}
          </Part>
          <Part title={t('header.transport')}>
            {date('shippedOn')}
            {date('arrivedOn')}
            {text('originCountry', {
              className: THIRD,
              code: true,
              maxLength: 2,
              hint: t('header.countryHint'),
            })}
            {text('billOfLading', { className: HALF, code: true })}
            {text('containers', {
              className: HALF,
              code: true,
              hint: t('header.containersHint'),
              error: errors.containerNumbers,
            })}
          </Part>
          <Part title={t('header.customs')}>
            {text('d10Number', { className: HALF, code: true })}
            {text('customsOffice', { className: HALF })}
            {date('d10Date')}
            {date('clearedOn')}
            {text('customsRate', {
              className: THIRD,
              code: true,
              inputMode: 'decimal',
              hint: currency?.customsRate ? (
                <>
                  {t('rate.last')} <Figure>{typing(currency.customsRate.rate)}</Figure>
                </>
              ) : (
                t('header.rateHint', { currency: draft.currencyCode })
              ),
            })}
          </Part>
          <Part title={t('header.bank')}>
            {text('bankName', { className: HALF })}
            {text('domiciliationNo', { className: HALF, code: true })}
          </Part>
          <Part title={t('file.notes')}>
            <TextAreaField
              className={FULL}
              label={t('file.notes')}
              dir="auto"
              value={draft.notes}
              error={errors.notes}
              onChange={(event) => {
                set({ notes: event.target.value });
              }}
            />
          </Part>
        </div>
      </Workspace>
      <PrimaryAction busy={create.isPending || update.isPending} onRun={save}>
        {t(file ? 'action.save' : 'header.create')}
      </PrimaryAction>
      {leaving && (
        <LeaveDialog
          onLeave={() => {
            navigate(back);
          }}
          onClose={() => {
            setLeaving(false);
          }}
        />
      )}
    </>
  );
}

/** Nothing on these forms is saved by itself. */
export function LeaveDialog({ onLeave, onClose }: { onLeave: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <ConfirmDialog
      danger
      title={t('leave.title')}
      confirm={t('leave.confirm')}
      onConfirm={onLeave}
      onClose={onClose}
    >
      <p>{t('leave.text')}</p>
    </ConfirmDialog>
  );
}

import {
  allows,
  Amount,
  Box,
  Button,
  CheckField,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  LoadingLine,
  Quantity,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatQuantity, formatRate } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { compare } from '../decimal.js';
import { ProductCrates } from '../deposits/crates.js';
import { CustomFieldsPart, useCustomFields } from '../custom-fields/form.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { backWith, changesOf, FULL, HALF, Part, THIRD, wayBack } from '../shared/form.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { InPacks } from './packs.js';
import {
  bodyOf,
  draftOf,
  heldBy,
  newPack,
  type PackDraft,
  type ProductDraft,
} from './product-draft.js';
import { PRODUCTS } from './paths.js';
import { ProductStatus } from './product-status.js';
import { NameDialog } from './name-dialog.js';

/** Each exemption has its own code on the invoice, so each needs its own name. */
const EXEMPTIONS = {
  EXO: 'product.tva.EXO',
  FRANCHISE: 'product.tva.FRANCHISE',
  IFU_NONE: 'product.tva.IFU_NONE',
} as const;
const isExemption = (code: string): code is keyof typeof EXEMPTIONS => code in EXEMPTIONS;

export function ProductFile({ id }: { id: string }) {
  const isNew = id === 'new';
  const query = useApi(api.products.get, { params: { id } }, { enabled: !isNew });
  const units = useApi(api.units.list, {});
  const failed = query.error ?? units.error;
  if (units.data && (isNew || query.data)) {
    return (
      <ProductForm
        key={query.data?.version}
        {...(query.data ? { product: query.data } : {})}
        units={units.data.items}
      />
    );
  }
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching || units.isFetching} />
      {failed && (
        <ErrorNotice
          className="m-5"
          error={failed}
          onRetry={() => {
            void query.refetch();
            void units.refetch();
          }}
        />
      )}
    </div>
  );
}

const LISTS = [api.products.list, api.products.search, api.stock.levels];

/** These follow from the buyer or from the company, never from what is sold. */
const NOT_OF_GOODS = new Set(['FRANCHISE', 'IFU_NONE']);

function ProductForm({ product, units }: { product?: Api.Product; units: readonly Api.Unit[] }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can, access } = useSession();
  const [, navigate] = useLocation();
  const [search] = useState(() => window.location.search);
  const lots = allows({ module: 'batch_fefo' }, access);
  const crates = allows({ module: 'packaging_deposits' }, access);
  const [initial] = useState(() => {
    const blank = draftOf(product, units.find(({ code }) => code === 'PCE') ?? units[0]);
    const given = new URLSearchParams(search).get('name');
    return product || !given ? blank : { ...blank, nameFr: given };
  });
  const [draft, setDraft] = useState(initial);
  const [open, setOpen] = useState<'leave' | 'family' | 'brand' | 'status' | null>(null);
  const mayEdit = can(product ? api.products.update : api.products.create);
  const families = useApi(api.productFamilies.list, {});
  const brands = useApi(api.brands.list, {});
  const rates = useApi(api.legalRates.forDate, { query: { date: algiersDate(new Date()) } });

  const body = bodyOf(draft, { lots });
  const changes = changesOf(bodyOf(initial, { lots }), body);
  const custom = useCustomFields('PRODUCT', product);
  const dirty = Object.keys(changes).length > 0 || custom.isDirty;
  const form = useFormCheck(api.products.create.body, body);
  const create = useAction(api.products.create, {
    refresh: LISTS,
    onDone: (created) => {
      navigate(backWith(search, 'product', created.id) ?? `${PRODUCTS}/${created.id}`, {
        replace: true,
      });
    },
  });
  const update = useAction(api.products.update, {
    refresh: [...LISTS, api.products.get],
    onDone: () => {
      toast(t('product.saved'));
    },
  });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const set = (change: Partial<ProductDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const save = () => {
    const checked = form.check();
    if (!custom.check() || !checked) return;
    if (!product) create.mutate({ body: { ...checked, ...custom.body } });
    else if (dirty)
      update.mutate({
        params: { id: product.id },
        body: { ...changes, ...custom.body, version: product.version },
      });
  };
  const leave = () => {
    if (dirty && open !== 'leave') setOpen('leave');
    else navigate(wayBack(search) ?? PRODUCTS);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);
  const close = () => {
    setOpen(null);
  };
  type TextKey = 'nameFr' | 'nameAr' | 'sku' | 'hsCode' | 'originCountry' | 'shelfLifeDays';
  type FigureKey = 'minMarginRate' | 'minStock' | 'maxStock';
  const text = (key: TextKey | FigureKey, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField
      label={t(`product.${key}`)}
      readOnly={!mayEdit}
      autoComplete="off"
      value={draft[key]}
      error={errors[key]}
      onChange={(event) => {
        set({ [key]: event.target.value });
      }}
      {...extra}
    />
  );
  const figure = { code: true, inputMode: 'decimal' } as const;
  const none = { value: '', label: t('product.noFamily') };
  const noBrand = { value: '', label: t('product.noBrand') };

  return (
    <>
      <Workspace aside={product && <StockAside product={product} />}>
        <div className="px-6 pt-5 pb-4">
          <h1 className="text-title">
            {product ? <bdi>{name(product.nameFr, product.nameAr)}</bdi> : t('products.new')}
          </h1>
          <div className="mt-1.5 flex items-center gap-2">
            {product ? (
              <>
                <Figure className="text-ink2">{product.sku}</Figure>
                <ProductStatus status={product.status} />
                {can(api.products.setStatus) && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen('status');
                    }}
                  >
                    {t('product.changeStatus')}
                  </Button>
                )}
              </>
            ) : (
              <p className="text-ink2">{t('products.newHint')}</p>
            )}
          </div>
        </div>
        <div className="grid gap-5 px-6 pb-8">
          {failure && <ErrorNotice error={failure} />}
          <Part title={t('part.article')}>
            {text('nameFr', { className: HALF, autoFocus: !product, dir: 'ltr' })}
            {text('nameAr', { className: HALF, dir: 'rtl', lang: 'ar' })}
            {text('sku', { className: THIRD, code: true })}
            <SelectField
              className={THIRD}
              label={t('product.kind')}
              disabled={!mayEdit}
              value={draft.kind}
              options={(['GOODS', 'SERVICE'] as const).map((value) => ({
                value,
                label: t(`product.${value}`),
              }))}
              onChange={(kind) => {
                set({ kind });
              }}
            />
            <SelectField
              className={THIRD}
              label={t('product.tva')}
              disabled={!mayEdit}
              placeholder={t('product.choose')}
              value={draft.tvaCode}
              error={errors.tvaCode}
              options={
                rates.data?.content.tvaRates
                  .filter(({ code }) => !NOT_OF_GOODS.has(code) || code === draft.tvaCode)
                  .toSorted((a, b) => compare(b.rate, a.rate))
                  .map((item) => ({
                    value: item.code,
                    label: item.isExempt
                      ? t(isExemption(item.code) ? EXEMPTIONS[item.code] : 'product.exempt')
                      : formatRate(item.rate),
                  })) ?? (draft.tvaCode ? [{ value: draft.tvaCode, label: draft.tvaCode }] : [])
              }
              onChange={(tvaCode) => {
                set({ tvaCode });
              }}
            />
            <SelectField
              className={HALF}
              label={t('product.family')}
              hint={
                mayEdit && (
                  <AddLink
                    onClick={() => {
                      setOpen('family');
                    }}
                  >
                    {t('product.newFamily')}
                  </AddLink>
                )
              }
              disabled={!mayEdit}
              value={draft.familyId}
              options={[
                none,
                ...(families.data?.items.map((item) => ({
                  value: item.id,
                  label: name(item.nameFr, item.nameAr),
                })) ?? []),
              ]}
              onChange={(familyId) => {
                set({ familyId });
              }}
            />
            <SelectField
              className={HALF}
              label={t('product.brand')}
              hint={
                mayEdit && (
                  <AddLink
                    onClick={() => {
                      setOpen('brand');
                    }}
                  >
                    {t('product.newBrand')}
                  </AddLink>
                )
              }
              disabled={!mayEdit}
              value={draft.brandId}
              options={[
                noBrand,
                ...(brands.data?.items.map((item) => ({ value: item.id, label: item.name })) ?? []),
              ]}
              onChange={(brandId) => {
                set({ brandId });
              }}
            />
          </Part>
          <Part title={t('part.packs')}>
            <div className={FULL}>
              <PackLadder
                draft={draft}
                units={units}
                errors={errors}
                readOnly={!mayEdit}
                onChange={set}
              />
            </div>
          </Part>
          {draft.kind === 'GOODS' && (
            <Part title={t('part.stock')}>
              {text('minStock', { className: THIRD, ...figure, hint: t('product.minStockHint') })}
              {text('maxStock', { className: THIRD, ...figure })}
              {text('shelfLifeDays', {
                className: THIRD,
                code: true,
                inputMode: 'numeric',
                hint: t('product.shelfLifeHint'),
              })}
              {lots && (
                <div className={FULL}>
                  <CheckField
                    label={t('product.tracksLots')}
                    hint={t('product.tracksLotsHint')}
                    disabled={!mayEdit}
                    checked={draft.tracksLots}
                    onChange={(tracksLots) => {
                      set({ tracksLots });
                    }}
                  />
                </div>
              )}
            </Part>
          )}
          {product && draft.kind === 'GOODS' && crates && (
            <Part title={t('page.stock.deposits')}>
              <div className={FULL}>
                <ProductCrates product={product} />
              </div>
            </Part>
          )}
          <Part title={t('part.other')}>
            {text('minMarginRate', { className: THIRD, ...figure, hint: t('product.marginHint') })}
            {text('hsCode', { className: THIRD, code: true })}
            {text('originCountry', {
              className: THIRD,
              code: true,
              maxLength: 2,
              hint: t('product.originHint'),
            })}
          </Part>
          <CustomFieldsPart form={custom} error={failure} readOnly={!mayEdit} />
        </div>
      </Workspace>
      {mayEdit && (!product || dirty) && (
        <PrimaryAction busy={create.isPending || update.isPending} onRun={save}>
          {t(product ? 'action.save' : 'products.create')}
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
      {(open === 'family' || open === 'brand') && (
        <NameDialog
          what={open}
          onClose={close}
          onCreated={(id) => {
            set(open === 'family' ? { familyId: id } : { brandId: id });
            close();
          }}
        />
      )}
      {product && open === 'status' && <StatusDialog product={product} onClose={close} />}
    </>
  );
}

const AddLink = ({ children, onClick }: { children: string; onClick: () => void }) => (
  <button
    type="button"
    className="font-medium text-carbon underline underline-offset-3"
    onClick={onClick}
  >
    {children}
  </button>
);

const LEVELS = ['INNER', 'CARTON', 'PALLET'] as const;

/** From the piece up to the pallet: each step says how many of the one below it holds. */
function PackLadder({
  draft,
  units,
  errors,
  readOnly,
  onChange,
}: {
  draft: ProductDraft;
  units: readonly Api.Unit[];
  errors: Readonly<Record<string, string>>;
  readOnly: boolean;
  onChange: (change: Partial<ProductDraft>) => void;
}) {
  const t = useT();
  const name = useNames();
  const { packs } = draft;
  const change = (key: string, value: Partial<PackDraft>) => {
    onChange({ packs: packs.map((pack) => (pack.key === key ? { ...pack, ...value } : pack)) });
  };
  const base = packs[0];
  const add = () => {
    const level = LEVELS.find((item) => !packs.some((pack) => pack.level === item)) ?? 'PALLET';
    const pack = newPack(level, t(`packFr.${level}`), t(`packAr.${level}`));
    onChange({
      packs: [...packs, pack],
      // The biggest pack a customer buys is usually the carton, not the pallet.
      ...(level === 'PALLET' ? {} : { sold: pack.key, bought: pack.key }),
    });
  };
  return (
    <div>
      <div className="mb-3 max-w-[300px]">
        <SelectField
          label={t('product.unit')}
          hint={t('product.unitHint')}
          disabled={readOnly || base?.id !== undefined}
          value={draft.baseUnitId}
          error={errors.baseUnitId}
          options={units.map((unit) => ({ value: unit.id, label: name(unit.nameFr, unit.nameAr) }))}
          onChange={(baseUnitId) => {
            const unit = units.find(({ id }) => id === baseUnitId);
            onChange({
              baseUnitId,
              packs: packs.map((pack, index) =>
                index === 0 && unit ? { ...pack, nameFr: unit.nameFr, nameAr: unit.nameAr } : pack,
              ),
            });
          }}
        />
      </div>
      <ol className="border-t border-rule">
        {packs.map((pack, index) => {
          const below = packs[index - 1];
          const held = heldBy(packs, index);
          const renewed = pack.id !== undefined && pack.containsQuantity !== pack.savedQuantity;
          return (
            <li key={pack.key} className="grid gap-x-3 gap-y-2 border-b border-rule py-3">
              <div className="grid grid-cols-2 items-start gap-3 min-[900px]:grid-cols-[1fr_1fr_1.1fr_1.6fr]">
                <TextField
                  label={t('pack.nameFr')}
                  dir="ltr"
                  readOnly={readOnly}
                  value={pack.nameFr}
                  error={errors[`packagings.${index}.nameFr`]}
                  onChange={(event) => {
                    change(pack.key, { nameFr: event.target.value });
                  }}
                />
                <TextField
                  label={t('pack.nameAr')}
                  dir="rtl"
                  lang="ar"
                  readOnly={readOnly}
                  value={pack.nameAr}
                  onChange={(event) => {
                    change(pack.key, { nameAr: event.target.value });
                  }}
                />
                {below ? (
                  <TextField
                    label={t('pack.holds', { unit: name(below.nameFr, below.nameAr) })}
                    code
                    inputMode="decimal"
                    autoFocus={pack.id === undefined && pack.containsQuantity === ''}
                    readOnly={readOnly}
                    value={pack.containsQuantity}
                    error={errors[`packagings.${index}.containsQuantity`]}
                    warning={renewed ? t('pack.renewed') : undefined}
                    hint={
                      held && base && index > 1
                        ? t('pack.total', {
                            quantity: formatQuantity(held),
                            unit: name(base.nameFr, base.nameAr),
                          })
                        : undefined
                    }
                    onChange={(event) => {
                      change(pack.key, { containsQuantity: event.target.value });
                    }}
                  />
                ) : (
                  <p className="self-center pt-5 text-ink2">{t('pack.base')}</p>
                )}
                <TextField
                  label={t('pack.barcodes')}
                  code
                  autoComplete="off"
                  readOnly={readOnly}
                  value={pack.barcodes}
                  error={
                    Object.entries(errors).find(([path]) =>
                      path.startsWith(`packagings.${index}.barcodes`),
                    )?.[1]
                  }
                  onChange={(event) => {
                    change(pack.key, { barcodes: event.target.value });
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-6">
                {(['sold', 'bought'] as const).map((use) => (
                  <label key={use} className="flex cursor-pointer items-center gap-2 py-1">
                    <input
                      type="radio"
                      name={use}
                      className="size-[18px] accent-carbon"
                      disabled={readOnly}
                      checked={draft[use] === pack.key}
                      onChange={() => {
                        onChange({ [use]: pack.key });
                      }}
                    />
                    {t(`pack.${use}`)}
                  </label>
                ))}
                {!readOnly && index > 0 && index === packs.length - 1 && (
                  <Button
                    variant="quiet"
                    className="ms-auto"
                    onClick={() => {
                      const rest = packs.slice(0, -1);
                      const top = rest.at(-1)?.key ?? '';
                      onChange({
                        packs: rest,
                        ...(draft.sold === pack.key ? { sold: top } : {}),
                        ...(draft.bought === pack.key ? { bought: top } : {}),
                      });
                    }}
                  >
                    {t('action.remove')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!readOnly && packs.length < 12 && (
        <Button className="mt-3" onClick={add}>
          {t('pack.add')}
        </Button>
      )}
    </div>
  );
}

/** Where the goods are, and what they are worth to those who may know it. */
function StockAside({ product }: { product: Api.Product }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const mayRead = can(api.stock.levels);
  const found = useApi(
    api.products.search,
    { query: { q: product.sku } },
    { enabled: product.status === 'ACTIVE' },
  );
  const warehouses = useApi(api.warehouses.list, {});
  const hit = found.data?.items.find(({ id }) => id === product.id);
  const pack = product.packagings.find((item) => item.isSalesDefault);
  if (!hit) return null;
  return (
    <>
      {hit.price && (
        <Box title={t('aside.price')}>
          <Line label={pack ? name(pack.nameFr, pack.nameAr) : t('column.price')} strong>
            <Amount value={hit.price.unitPriceHt} />
          </Line>
          <p className="text-label text-ink2">{t('aside.priceHint')}</p>
        </Box>
      )}
      {mayRead && product.kind === 'GOODS' && (
        <Box
          title={t('aside.stock')}
          action={<GoLink href={`/stock/levels/${product.id}`}>{t('aside.movements')}</GoLink>}
        >
          {hit.stock.length === 0 && <p className="text-ink2">{t('aside.empty')}</p>}
          {hit.stock.map((item) => {
            const depot = warehouses.data?.items.find(({ id }) => id === item.warehouseId);
            return (
              <Line
                key={item.warehouseId}
                label={depot && name(depot.name, depot.nameAr)}
                note={<InPacks quantity={item.onHand} pack={pack} />}
              >
                <Quantity value={item.onHand} />
              </Line>
            );
          })}
          {hit.pmp && (
            <Line label={t('aside.pmp')} ruled>
              <Amount value={hit.pmp} />
            </Line>
          )}
        </Box>
      )}
    </>
  );
}

function StatusDialog({ product, onClose }: { product: Api.Product; onClose: () => void }) {
  const t = useT();
  const [status, setStatus] = useState(product.status);
  const change = useAction(api.products.setStatus, {
    refresh: [...LISTS, api.products.get],
    onDone: onClose,
  });
  return (
    <ConfirmDialog
      title={t('product.changeStatus')}
      confirm={t('action.save')}
      error={change.error}
      busy={change.isPending}
      onConfirm={() => {
        change.mutate({ params: { id: product.id }, body: { status, version: product.version } });
      }}
      onClose={onClose}
    >
      <div role="radiogroup" aria-label={t('product.status')}>
        {(['ACTIVE', 'BLOCKED', 'ARCHIVED'] as const).map((value) => (
          <label key={value} className="flex cursor-pointer gap-3 border-b border-rule2 py-2.5">
            <input
              type="radio"
              name="status"
              className="mt-px size-[18px] accent-carbon"
              checked={status === value}
              onChange={() => {
                setStatus(value);
              }}
            />
            <span>
              {t(`product.${value}`)}
              <span className="block text-label text-ink2">{t(`product.${value}.hint`)}</span>
            </span>
          </label>
        ))}
      </div>
    </ConfirmDialog>
  );
}

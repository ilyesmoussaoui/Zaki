import {
  allows,
  Amount,
  AmountField,
  Button,
  CheckField,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  Rate,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  type Column,
} from '@zaki/ui';
import { api, type api as Api, type BodyOf } from '@zaki/contracts';
import { algiersDate, parseDecimalInput } from '@zaki/i18n';
import { useRef, useState } from 'react';
import { useAction, useApi, useApiPages } from '../api.js';
import { typing } from '../decimal.js';
import { ProductPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';
import { InForce } from './in-force.js';

type Rule = Api.Promotion['rules'][number];

export function PromotionTable({
  onOpen,
}: {
  onOpen: ((promotion: Api.Promotion) => void) | undefined;
}) {
  const t = useT();
  const name = useNames();
  const list = useApiPages(api.promotions.list, { query: {} });
  const effect = (row: Api.Promotion) => {
    const [rule] = row.rules;
    if (!rule) return null;
    const buy = typing(rule.buyQuantity);
    if (row.kind === 'FREE_UNITS')
      return t('promo.effect.free', { buy, free: typing(rule.freeQuantity) });
    return (
      <>
        {t('promo.effect.from', { buy })}{' '}
        {row.kind === 'PERCENT_DISCOUNT' ? (
          <Rate value={`-${rule.discountValue ?? '0'}`} />
        ) : (
          <Amount value={`-${rule.discountValue ?? '0'}`} unit />
        )}
      </>
    );
  };
  const columns: Column<Api.Promotion>[] = [
    {
      key: 'name',
      header: t('field.name'),
      share: 3.4,
      cell: (row) =>
        onOpen ? (
          <button
            type="button"
            className="max-w-full truncate font-semibold hover:underline"
            onClick={() => {
              onOpen(row);
            }}
          >
            <bdi>{name(row.nameFr, row.nameAr)}</bdi>
          </button>
        ) : (
          <bdi>{name(row.nameFr, row.nameAr)}</bdi>
        ),
    },
    { key: 'effect', header: t('promo.effect'), share: 2.2, cell: effect },
    {
      key: 'dates',
      header: t('prices.dates'),
      share: 2,
      cell: (row) => (
        <>
          <DateText value={row.startsOn} />
          {row.endsOn && (
            <>
              {' – '}
              <DateText value={row.endsOn} />
            </>
          )}
        </>
      ),
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 1.2,
      cell: (row) => <InForce from={row.startsOn} to={row.endsOn} active={row.isActive} />,
    },
  ];
  return (
    <PagedTable
      pages={list}
      label={t('prices.promotions')}
      columns={columns}
      rowKey={(row) => row.id}
      empty={<EmptyState title={t('promo.none')}>{t('promo.noneHint')}</EmptyState>}
    />
  );
}

type Kind = Api.Promotion['kind'];
interface Goods {
  id: string;
  sku: string;
  label: string;
  packs: readonly Api.Packaging[];
}

export function PromotionDialog({
  promotion,
  onClose,
}: {
  promotion: Api.Promotion | null;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const { access } = useSession();
  const mayGive = allows({ flag: 'enable_promo_free_units' }, access);
  const kinds: readonly Kind[] = [
    ...(mayGive ? (['FREE_UNITS'] as const) : []),
    'PERCENT_DISCOUNT',
    'AMOUNT_DISCOUNT',
  ];
  const [first] = promotion?.rules ?? [];
  const [kind, setKind] = useState<Kind>(promotion?.kind ?? kinds[0] ?? 'PERCENT_DISCOUNT');
  const [nameFr, setNameFr] = useState(promotion?.nameFr ?? '');
  const [nameAr, setNameAr] = useState(promotion?.nameAr ?? '');
  const [startsOn, setStartsOn] = useState(promotion?.startsOn ?? algiersDate(new Date()));
  const [endsOn, setEndsOn] = useState(promotion?.endsOn ?? '');
  const [tierId, setTierId] = useState(promotion?.tierId ?? '');
  const [isActive, setIsActive] = useState(promotion?.isActive ?? true);
  const [familyId, setFamilyId] = useState(first?.familyId ?? '');
  const [packagingId, setPackagingId] = useState(first?.packagingId ?? '');
  const [buy, setBuy] = useState(typing(first?.buyQuantity ?? '10'));
  const [give, setGive] = useState(typing(first?.freeQuantity ?? '1'));
  const [off, setOff] = useState(typing(first?.discountValue));
  const [repeats, setRepeats] = useState(first?.isRepeatable ?? true);
  const [chosen, setChosen] = useState<Goods | null>(null);
  const [cleared, setCleared] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const tiers = useApi(api.priceTiers.list, {});
  const families = useApi(api.productFamilies.list, {});
  const savedProduct = useApi(
    api.products.get,
    { params: { id: first?.productId ?? '' } },
    { enabled: Boolean(first?.productId) },
  );
  const known = !cleared && !chosen && savedProduct.data ? goodsOf(savedProduct.data) : null;
  const goods = chosen ?? known;
  function goodsOf(product: Pick<Api.Product, 'id' | 'sku' | 'nameFr' | 'nameAr' | 'packagings'>) {
    return {
      id: product.id,
      sku: product.sku,
      label: name(product.nameFr, product.nameAr),
      packs: product.packagings,
    };
  }
  const wire = (typed: string) => parseDecimalInput(typed) ?? typed;
  const rule: BodyOf<typeof api.promotions.create>['rules'][number] = {
    productId: goods?.id ?? null,
    familyId: goods ? null : familyId || null,
    packagingId: goods ? packagingId || null : null,
    buyQuantity: wire(buy),
    isRepeatable: repeats,
    ...(kind === 'FREE_UNITS' ? { freeQuantity: wire(give) } : { discountValue: wire(off) }),
  };
  // Rules this window does not show are kept as they are.
  const others = (promotion?.rules.slice(1) ?? []).map(({ id: _id, ...rest }: Rule) => rest);
  const [code] = useState(
    () => promotion?.code ?? `PROMO-${Date.now().toString(36).toUpperCase()}`,
  );
  const body = {
    code,
    nameFr,
    nameAr: nameAr.trim() || null,
    kind,
    tierId: tierId || null,
    startsOn,
    endsOn: endsOn || null,
    rules: [rule, ...others],
  };
  const form = useFormCheck(api.promotions.create.body, body);
  const [tried, setTried] = useState(false);
  const refresh = [api.promotions.list, api.pricing.quote];
  const create = useAction(api.promotions.create, { refresh, onDone: onClose });
  const update = useAction(api.promotions.update, { refresh, onDone: onClose });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  const noGoods = !rule.productId && !rule.familyId;
  return (
    <Dialog
      wide
      title={promotion ? name(promotion.nameFr, promotion.nameAr) : t('promo.new')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        const checked = form.check();
        if (!checked || noGoods) return;
        if (promotion) {
          const { code: _code, kind: _kind, ...rest } = checked;
          update.mutate({
            params: { id: promotion.id },
            body: { ...rest, isActive, version: promotion.version },
          });
        } else create.mutate({ body: checked });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t(promotion ? 'action.save' : 'promo.create')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          autoFocus
          label={t('promo.nameFr')}
          value={nameFr}
          error={errors.nameFr}
          onChange={(event) => {
            setNameFr(event.target.value);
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
        {!promotion && (
          <SelectField
            label={t('promo.kind')}
            value={kind}
            options={kinds.map((value) => ({ value, label: t(`promo.${value}`) }))}
            onChange={setKind}
          />
        )}
        <SelectField
          label={t('promo.for')}
          value={tierId}
          options={[
            { value: '', label: t('promo.everyone') },
            ...(tiers.data?.items.map((tier) => ({
              value: tier.id,
              label: name(tier.nameFr, tier.nameAr),
            })) ?? []),
          ]}
          onChange={setTierId}
        />
      </div>
      <fieldset className="border-t border-rule pt-3">
        <legend className="sr-only">{t('promo.goods')}</legend>
        {goods ? (
          <div className="flex flex-wrap items-end gap-4">
            <p className="min-w-0 flex-1">
              <span className="block text-label text-ink2">{t('promo.product')}</span>
              <Figure className="text-ink2">{goods.sku}</Figure>{' '}
              <b className="font-semibold">
                <bdi>{goods.label}</bdi>
              </b>
            </p>
            <Button
              variant="quiet"
              onClick={() => {
                setChosen(null);
                setCleared(true);
              }}
            >
              {t('action.edit')}
            </Button>
          </div>
        ) : (
          <div className="grid items-end gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-label text-ink2">{t('promo.product')}</span>
              <div className="border-b-2 border-carbon">
                <ProductPicker
                  clientId={undefined}
                  inputRef={picker}
                  onChoose={(hit) => {
                    setChosen(goodsOf(hit));
                    setPackagingId(
                      hit.packagings.find((pack) => pack.isSalesDefault)?.id ??
                        hit.packagings[0]?.id ??
                        '',
                    );
                  }}
                />
              </div>
            </div>
            <SelectField
              label={t('promo.orFamily')}
              value={familyId}
              options={[
                { value: '', label: '–' },
                ...(families.data?.items.map((item) => ({
                  value: item.id,
                  label: name(item.nameFr, item.nameAr),
                })) ?? []),
              ]}
              onChange={setFamilyId}
            />
          </div>
        )}
        {tried && noGoods && (
          <p role="alert" className="mt-1 text-label text-stamp">
            {t('promo.needsGoods')}
          </p>
        )}
      </fieldset>
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <AmountField
          label={t('promo.buy')}
          value={buy}
          error={errors['rules.0.buyQuantity']}
          onChange={setBuy}
        />
        {goods && (
          <SelectField
            label={t('column.unit')}
            value={packagingId}
            options={goods.packs.map((pack) => ({
              value: pack.id,
              label: name(pack.nameFr, pack.nameAr),
            }))}
            onChange={setPackagingId}
          />
        )}
        {kind === 'FREE_UNITS' ? (
          <AmountField
            label={t('promo.give')}
            value={give}
            error={errors['rules.0.freeQuantity']}
            onChange={setGive}
          />
        ) : (
          <AmountField
            label={t(kind === 'PERCENT_DISCOUNT' ? 'promo.percent' : 'promo.amount')}
            value={off}
            error={errors['rules.0.discountValue']}
            onChange={setOff}
          />
        )}
      </div>
      {kind === 'FREE_UNITS' && (
        <CheckField
          label={t('promo.repeats')}
          hint={t('promo.repeatsHint')}
          checked={repeats}
          onChange={setRepeats}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <DateField
          label={t('prices.from')}
          value={startsOn}
          error={errors.startsOn}
          onChange={setStartsOn}
        />
        <DateField
          label={t('prices.to')}
          optional
          value={endsOn}
          error={errors.endsOn}
          onChange={setEndsOn}
        />
      </div>
      {promotion && (
        <CheckField label={t('prices.active')} checked={isActive} onChange={setIsActive} />
      )}
    </Dialog>
  );
}

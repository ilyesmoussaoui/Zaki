import type { TourPackaging, TourProduct } from '@zaki/contracts';
import { D, toAmount } from '@zaki/fiscal-engine';
import { formatAmount, formatDate, formatQuantity, formatRate } from '@zaki/i18n';
import { cx, Figure, useScanner, useToast } from '@zaki/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { rulesetToday, useLive, useVan } from '../day.js';
import {
  onHand,
  quote,
  sell,
  shelfPrice,
  uuidv7,
  type CartLine,
  type DraftRow,
  type Payment,
} from '../engine/index.js';
import { useT } from '../messages.js';
import { LinkBanner } from '../ui/banner.js';
import { CameraButton } from '../ui/camera.js';
import { matches, useAct, useName, usePrint } from '../ui/helpers.js';
import { Big, GrandTotal, Heading, Screen, Sheet, Stepper, Total, Totals } from '../ui/kit.js';
import { useVisitView, type VisitView } from './client.js';
import { PaySheet } from './pay.js';
import { SearchBox } from './route.js';

export function SaleScreen({ id }: { id: string }) {
  const { van } = useVan();
  const view = useVisitView(id);
  const saved = useLive(
    async () => (await van.engine.db.drafts.where('visitId').equals(id).first()) ?? null,
    `draft:${id}`,
  );
  // The first answer decides. Later ones are what this screen wrote itself.
  const first = useRef<DraftRow | null>(undefined);
  if (first.current === undefined && saved !== undefined) first.current = saved;
  if (!view || first.current === undefined) return null;
  return <Cart key={id} view={view} draft={first.current} />;
}

function Cart({ view, draft }: { view: VisitView; draft: DraftRow | null }) {
  const { van, day } = useVan();
  const { db } = van.engine;
  const t = useT();
  const name = useName();
  const toast = useToast();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const { print } = usePrint();
  const { visit, client } = view;
  const [saleId] = useState(() => draft?.id ?? uuidv7(van.engine.now(), van.engine.random));
  const [lines, setLines] = useState<readonly CartLine[]>(draft?.lines ?? []);
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<'pay' | 'credit' | null>(null);
  const sold = useRef(false);

  useEffect(() => {
    if (!sold.current) void db.drafts.put({ id: saleId, visitId: visit.id, lines });
  }, [db, saleId, visit.id, lines]);

  const ruleset = rulesetToday(van, day);
  const { features, tariffs, company } = day.sections;
  const tariff = tariffs?.find((x) => x.id === client.tariffId);
  const blockExpiredOn = features?.flags.block_expired_batches
    ? new Date(van.engine.now()).toISOString().slice(0, 10)
    : null;
  const price = { products: day.products, tariff };
  const q = useMemo(
    () =>
      ruleset &&
      quote({
        lines,
        products: day.products,
        tariff,
        ruleset,
        stock: day.stock,
        blockExpiredOn,
      }),
    [lines, day.products, day.stock, tariff, ruleset, blockExpiredOn],
  );

  const board = useMemo(() => {
    const ids = new Set(day.stock.map((s) => s.productId));
    return [...ids]
      .flatMap((productId) => {
        const product = day.products.get(productId);
        return product ? [{ product, left: onHand(day.stock, productId, blockExpiredOn) }] : [];
      })
      .sort((a, b) => a.product.nameFr.localeCompare(b.product.nameFr));
  }, [day.stock, day.products, blockExpiredOn]);

  const change = (productId: string, packagingId: string, quantity: number) => {
    setLines((all) => {
      const index = all.findIndex(
        (l) => l.productId === productId && l.packagingId === packagingId,
      );
      const line = { productId, packagingId, quantity: quantity.toString() };
      if (index < 0) return quantity > 0 ? [...all, line] : all;
      return quantity > 0 ? all.with(index, line) : all.toSpliced(index, 1);
    });
  };
  const add = (product: TourProduct, packagingId = product.salesPackagingId) => {
    const own = lines.find((l) => l.productId === product.id && l.packagingId === packagingId);
    change(product.id, packagingId, Number(own?.quantity ?? '0') + 1);
  };
  const scan = (code: string) => {
    for (const { product } of board) {
      const packaging = product.packagings.find((p) => p.barcodes.includes(code));
      if (packaging) {
        add(product, packaging.id);
        setQuery('');
        return;
      }
    }
    toast(t('sale.unknownCode', { code }), 'bad');
  };
  useScanner(scan);

  const inCart = new Set(lines.map((l) => l.productId));
  const shown = board.filter(
    ({ product }) =>
      (query !== '' || !inCart.has(product.id)) &&
      matches(query, product.nameFr, product.nameAr, product.sku),
  );
  const isShort = q?.problems.some((p) => p.code !== 'PRICE_MISSING') ?? false;
  const ready = q !== null && q.amounts !== null && q.problems.length === 0;
  const finish = (payment: Payment | null) =>
    run(
      async () => {
        const result = await sell(van.engine, { id: saleId, visitId: visit.id, lines, payment });
        sold.current = true;
        return result;
      },
      (result) => {
        void print([result.documentId, result.receiptId]);
        go(`/client/${visit.id}/fait/${result.documentId}?rendre=${result.change}`, {
          replace: true,
        });
      },
    );
  const toCollect = q ? q.ttc.plus(q.stampIfCash) : D('0');

  return (
    <Screen
      title={name(client.legalName, client.legalNameAr)}
      back={`/client/${visit.id}`}
      banner={<LinkBanner end={visit.gps ? t('link.gps') : undefined} />}
      footer={
        <>
          <Big
            tone="outline"
            narrow
            disabled={!ready}
            onClick={() => {
              setSheet('credit');
            }}
          >
            {t('sale.credit')}
          </Big>
          <Big
            disabled={!ready}
            onClick={() => {
              setSheet('pay');
            }}
          >
            {t('sale.pay')}
          </Big>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <SearchBox
          label={t('sale.search')}
          value={query}
          onChange={setQuery}
          end={<CameraButton label={t('sale.scan')} onCode={scan} />}
        />
        {query === '' &&
          lines.map((line) => {
            const product = day.products.get(line.productId);
            const packaging = product?.packagings.find((p) => p.id === line.packagingId);
            if (!product || !packaging) return null;
            const own = q?.lines.filter(
              (l) => !l.isFree && l.product.id === product.id && l.packaging.id === packaging.id,
            );
            const index = q?.lines.findIndex((l) => own?.includes(l)) ?? -1;
            const gifts = q?.lines.filter((l) => l.isFree && l.earnedBy === index) ?? [];
            const left = board.find((b) => b.product.id === product.id)?.left ?? D('0');
            const problem = q?.problems.find(
              (p) => p.productId === product.id && p.packagingId === packaging.id,
            );
            return (
              <div
                key={`${line.productId}${line.packagingId}`}
                className={cx(
                  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-rule2 px-4 py-3',
                  problem && 'bg-stamp-wash',
                )}
              >
                <span className="min-w-0">
                  <b className="block font-semibold">{name(product.nameFr, product.nameAr)}</b>
                  <PackagingChoice
                    product={product}
                    packaging={packaging}
                    price={own?.[0]?.unitPriceHt.toFixed(2) ?? null}
                    onChange={(next) => {
                      setLines((all) => [
                        ...all.filter(
                          (l) =>
                            l.productId !== product.id ||
                            (l.packagingId !== packaging.id && l.packagingId !== next),
                        ),
                        { ...line, packagingId: next },
                      ]);
                    }}
                  />
                </span>
                <Stepper
                  label={name(product.nameFr, product.nameAr)}
                  value={Number(line.quantity)}
                  {...(problem ? { tone: 'bad' as const } : {})}
                  onChange={(value) => {
                    change(product.id, packaging.id, value);
                  }}
                />
                <small
                  className={cx('text-[13px]', problem ? 'font-semibold text-stamp' : 'text-ink2')}
                >
                  {problem?.code === 'PRICE_MISSING'
                    ? t('sale.noPrice')
                    : t('sale.onBoard', {
                        quantity: formatQuantity(left.div(packaging.factor).floor().toFixed(0)),
                      })}
                </small>
                <Figure className="text-end text-[16px]">
                  {formatAmount((own?.[0]?.ht ?? D('0')).toFixed(2))}
                </Figure>
                {own?.[0] && own[0].discountRate.gt(0) && (
                  <small className="col-span-2 text-[13px] font-medium text-ok">
                    − <Figure>{formatRate(own[0].discountRate.toFixed(4))}</Figure>
                  </small>
                )}
                {gifts.map((gift) => (
                  <small
                    key={gift.packaging.id}
                    className="col-span-2 text-[13px] font-medium text-ok"
                  >
                    {t('sale.free')} : <Figure>{formatQuantity(toAmount(gift.quantity))}</Figure>{' '}
                    {name(gift.packaging.labelFr, gift.packaging.labelAr)}
                    {gift.product.id !== product.id &&
                      `, ${name(gift.product.nameFr, gift.product.nameAr)}`}
                  </small>
                ))}
              </div>
            );
          })}
        {(query !== '' || shown.length > 0) && lines.length > 0 && query === '' && (
          <Heading>{t('sale.inVan')}</Heading>
        )}
        {query !== '' && shown.length === 0 && <p className="p-4 text-ink2">{t('sale.nothing')}</p>}
        {shown.map(({ product, left }) => {
          const packaging = product.packagings.find((p) => p.id === product.salesPackagingId);
          const shelf = packaging && shelfPrice(price, product, packaging);
          const none = left.lte(0);
          return (
            <button
              key={product.id}
              type="button"
              disabled={none || !shelf}
              className="flex min-h-[58px] w-full items-center gap-3 border-b border-rule2 px-4 py-2.5 text-start active:bg-carbon-wash disabled:text-ink3"
              onClick={() => {
                add(product);
                setQuery('');
              }}
            >
              <span className="min-w-0 flex-1">
                <b className="block font-semibold">{name(product.nameFr, product.nameAr)}</b>
                <small className="block text-[13px] text-ink2">
                  {packaging && shelf
                    ? t('sale.at', {
                        packaging: name(packaging.labelFr, packaging.labelAr),
                        price: formatAmount(shelf.toFixed(2)),
                      })
                    : t('sale.noPrice')}
                </small>
              </span>
              <small className="text-[13px] text-ink2">
                {t('sale.onBoard', {
                  quantity: formatQuantity(
                    left
                      .div(packaging?.factor ?? '1')
                      .floor()
                      .toFixed(0),
                  ),
                })}
              </small>
              <span className="grid size-9 place-items-center rounded-paper border-[1.5px] border-current text-[22px] leading-none">
                +
              </span>
            </button>
          );
        })}
      </div>
      {q?.amounts && (
        <Totals>
          {isShort && <p className="pb-1 font-medium text-stamp">{t('sale.short')}</p>}
          <Total label={t('sale.ht')} value={q.amounts.ht.toFixed(2)} />
          {q.amounts.taxes.map((tax) => (
            <Total
              key={tax.tvaCode}
              label={t('sale.tva', { rate: formatRate(tax.rate.toFixed(4)) })}
              value={tax.tva.toFixed(2)}
            />
          ))}
          <Total label={t('sale.stamp')} value={q.stampIfCash.toFixed(2)} />
          <GrandTotal label={t('sale.toPay')} value={toCollect.toFixed(2)} />
        </Totals>
      )}
      {sheet === 'pay' && q && ruleset && (
        <PaySheet
          due={q.ttc}
          ruleset={ruleset}
          checks={Boolean(day.sections.tour?.checkPortfolio)}
          isDebt={false}
          busy={busy}
          onClose={() => {
            setSheet(null);
          }}
          onPay={(payment) => void finish(payment)}
        />
      )}
      {sheet === 'credit' && q && company && (
        <Sheet
          title={t('sale.creditTitle')}
          onClose={() => {
            setSheet(null);
          }}
          footer={
            <Big busy={busy} onClick={() => void finish(null)}>
              {t('sale.creditGo')}
            </Big>
          }
        >
          <p className="p-4 text-van-lg">
            {t('sale.creditText', {
              client: name(client.legalName, client.legalNameAr),
              amount: formatAmount(q.ttc.toFixed(2)),
              date: formatDate(
                new Date(van.engine.now() + client.paymentTermDays * 86_400_000)
                  .toISOString()
                  .slice(0, 10),
              ),
            })}
          </p>
        </Sheet>
      )}
    </Screen>
  );
}

/** `Fardeau × 6 à 705,00 DA`. A tap goes to the next packaging. */
function PackagingChoice({
  product,
  packaging,
  price,
  onChange,
}: {
  product: TourProduct;
  packaging: TourPackaging;
  price: string | null;
  onChange: (packagingId: string) => void;
}) {
  const t = useT();
  const name = useName();
  const label = name(packaging.labelFr, packaging.labelAr);
  const text = price ? t('sale.at', { packaging: label, price: formatAmount(price) }) : label;
  const all = product.packagings;
  if (all.length < 2) return <small className="block text-[13px] text-ink2">{text}</small>;
  return (
    <button
      type="button"
      className="block min-h-7 text-start text-[13px] text-carbon underline underline-offset-3"
      onClick={() => {
        const next = all[(all.findIndex((p) => p.id === packaging.id) + 1) % all.length];
        if (next) onChange(next.id);
      }}
    >
      {text}
    </button>
  );
}

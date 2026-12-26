import { formatQuantity, formatRate } from '@zaki/i18n';
import {
  Amount,
  Button,
  cx,
  DateText,
  Dialog,
  Facts,
  InstantText,
  LoadingLine,
  Notice,
  useToast,
} from '@zaki/ui';
import { compare, isPositive, isZero } from '@zaki/ui/decimal';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useHistoryState } from 'wouter/use-browser-location';
import { z } from 'zod';
import { orders, useAction, useApi, type Order } from '../api.js';
import { useCart } from '../cart.js';
import { useNamed } from '../language.js';
import { useMe } from '../me.js';
import { useT } from '../messages.js';
import { PAGES } from '../place.js';
import { Name, Packed, Refusal, Sheet, touchButton, Waiting } from '../ui/kit.js';
import { Progress, StateChip } from '../ui/state.js';
import { TotalBlock } from '../ui/totals.js';

const arrival = z.object({ isJustSent: z.literal(true) });
const REFRESH_MS = 60_000;

export function OrderScreen({ id }: { id: string }) {
  const t = useT();
  // The person may be waiting for the answer with the page open.
  const result = useApi(orders.get, { params: { id } }, { every: REFRESH_MS });
  const isJustSent = arrival.safeParse(useHistoryState()).success;
  return (
    <>
      <p className="px-4 py-3 lg:px-0 lg:pt-0">
        <Link
          href={PAGES.orders}
          className="inline-block py-1 font-medium text-carbon underline underline-offset-3"
        >
          {t('order.back')}
        </Link>
      </p>
      {result.data ? (
        <OrderSheet order={result.data} isJustSent={isJustSent && result.data.state === 'SENT'} />
      ) : result.error ? (
        <Refusal error={result.error} onRetry={() => void result.refetch()} />
      ) : (
        <Sheet>
          <LoadingLine active />
          <Waiting />
        </Sheet>
      )}
    </>
  );
}

function OrderSheet({ order, isJustSent }: { order: Order; isJustSent: boolean }) {
  const t = useT();
  const toast = useToast();
  const cart = useCart();
  const [, navigate] = useLocation();
  const { ordering } = useMe();
  const [isCancelling, setCancelling] = useState(false);
  const cancel = useAction(orders.cancel, {
    refresh: [orders.get, orders.list],
    onDone: () => {
      setCancelling(false);
      toast(t('order.cancelled'));
    },
  });
  const notes = [
    { label: t('order.reference'), value: order.yourReference },
    { label: t('order.address'), value: order.deliveryAddress },
    { label: t('order.note'), value: order.note },
  ].flatMap(({ label, value }) =>
    value ? [{ label, value: <bdi className="whitespace-pre-line">{value}</bdi> }] : [],
  );
  const again = () => {
    cart.put(
      order.lines
        .filter((line) => !line.isFree && isPositive(line.quantity))
        .map(({ productId, packagingId, quantity }) => ({ productId, packagingId, quantity })),
    );
    toast(t('order.againDone'));
    navigate(PAGES.cart);
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <article className="min-w-0">
        <header className="relative bg-bc px-4 pt-4 pb-4">
          <h1 className="text-title">
            {isJustSent ? (
              t('order.sent')
            ) : (
              <>
                {t('order.title')} <bdi className="whitespace-nowrap">{order.reference}</bdi>
              </>
            )}
          </h1>
          <p className="mt-1">
            {isJustSent && (
              <>
                <bdi className="font-semibold">{order.reference}</bdi>
                {' · '}
              </>
            )}
            <bdi>
              {order.sentAt ? (
                <InstantText value={order.sentAt} />
              ) : (
                <DateText value={order.date} />
              )}
            </bdi>
            {order.sentBy && <> · {t('order.by', { name: order.sentBy })}</>}
            {!order.isFromPortal && <> · {t('orders.byPhone')}</>}
          </p>
        </header>
        <Sheet className="grid gap-4 p-4">
          <Progress state={order.state} />
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className={cx(isJustSent && 'stamp-in')}>
              <StateChip state={order.state} />
            </span>
            <span>{t(`stateText.${order.state}`)}</span>
          </p>
          {order.refusalReason && (
            <Notice tone="bad" title={t('order.reason')}>
              <bdi>{order.refusalReason}</bdi>
            </Notice>
          )}
        </Sheet>
        <Sheet>
          <ul className="border-t border-ink">
            {order.lines.map((line, index) => (
              <Line key={index} line={line} state={order.state} />
            ))}
          </ul>
          {order.removed.length > 0 && (
            <div className="bg-warn-wash px-4 py-3">
              <p className="font-semibold text-warn">{t('order.removed')}</p>
              <ul>
                {order.removed.map((goods) => (
                  <li key={`${goods.productId}/${goods.packagingId}`} className="mt-1 line-through">
                    <Goods goods={goods} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Sheet>
      </article>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <TotalBlock totals={order.totals} />
        <Sheet className="grid gap-3 p-4">
          <button
            type="button"
            className={touchButton('primary', 'w-full')}
            disabled={ordering.state !== 'OPEN'}
            onClick={again}
          >
            {t('order.again')}
          </button>
          {order.canCancel && (
            <Button
              variant="danger"
              className="h-(--touch)"
              onClick={() => {
                setCancelling(true);
              }}
            >
              {t('order.cancel')}
            </Button>
          )}
          {notes.length > 0 && <Facts items={notes} />}
          {order.deliveries.length > 0 && (
            <div>
              <h2 className="border-b border-ink pb-2 text-name">{t('order.deliveries')}</h2>
              <Facts
                items={order.deliveries.map((delivery) => ({
                  label: (
                    <span className="figure border-s-4 border-bl ps-2 font-semibold text-ink">
                      {delivery.number}
                    </span>
                  ),
                  value: <DateText value={delivery.date} />,
                }))}
              />
            </div>
          )}
        </Sheet>
        <div className="slip-edge" aria-hidden />
      </div>
      {isCancelling && (
        <Dialog
          title={t('order.cancel')}
          onClose={() => {
            setCancelling(false);
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  setCancelling(false);
                }}
              >
                {t('order.keep')}
              </Button>
              <Button
                variant="danger"
                busy={cancel.isPending}
                onClick={() => {
                  cancel.mutate({ params: { id: order.id } });
                }}
              >
                {t('order.cancel')}
              </Button>
            </>
          }
        >
          <p>{t('order.cancelText')}</p>
          {cancel.error && <Refusal error={cancel.error} />}
        </Dialog>
      )}
    </div>
  );
}

function Goods({ goods }: { goods: Order['removed'][number] }) {
  const named = useNamed();
  return (
    <>
      <Name of={goods} />{' '}
      <Packed
        className="text-ink2"
        quantity={goods.quantity}
        label={named(goods.packaging, goods.packagingAr)}
      />
    </>
  );
}

function Line({ line, state }: { line: Order['lines'][number]; state: Order['state'] }) {
  const t = useT();
  const named = useNamed();
  const isPartly = state === 'PARTLY_DELIVERED' || state === 'CLOSED';
  return (
    <li
      className={cx(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-rule2 px-4 py-3',
        line.isFree && 'bg-ok-wash',
      )}
    >
      <div className="min-w-0">
        <p className="leading-snug font-semibold">
          <Name of={line} />
        </p>
        <p className="mt-0.5 text-label text-ink2">
          <Packed
            className="font-semibold text-ink"
            quantity={line.quantity}
            label={named(line.packaging, line.packagingAr)}
          />
          {!line.isFree && line.unitPriceHt !== null && (
            <>
              {' · '}
              <Amount value={line.unitPriceHt} />
            </>
          )}
          {!line.isFree && isPositive(line.discountRate) && (
            <span className="text-ok">
              {' · '}
              {t('cart.discount', { rate: formatRate(line.discountRate) })}
            </span>
          )}
        </p>
        {line.asked !== null && compare(line.asked, line.quantity) !== 0 && (
          <p className="text-label font-medium text-warn">
            {isZero(line.asked)
              ? t('order.added')
              : t('order.askedFor', { quantity: formatQuantity(line.asked) })}
          </p>
        )}
        {isPartly && line.delivered !== null && (
          <p className="text-label font-medium">
            {t('order.delivered', {
              done: formatQuantity(line.delivered),
              quantity: formatQuantity(line.quantity),
            })}
          </p>
        )}
      </div>
      {line.isFree ? (
        <span className="font-semibold text-ok">{t('cart.free')}</span>
      ) : (
        line.lineHt !== null && <Amount value={line.lineHt} className="text-portal-lg" />
      )}
    </li>
  );
}

import {
  Amount,
  Button,
  cx,
  Dialog,
  EmptyState,
  LoadingLine,
  Notice,
  TextAreaField,
  TextField,
} from '@zaki/ui';
import { formatRate } from '@zaki/i18n';
import { compare, isPositive } from '@zaki/ui/decimal';
import { useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { account, orders, useAction, type Quote } from '../api.js';
import { useCart, useQuote } from '../cart.js';
import { useNamed } from '../language.js';
import { useMe } from '../me.js';
import { useT } from '../messages.js';
import { orderPage, PAGES } from '../place.js';
import { ButtonLink, isCode, Name, Packed, Refusal, Sheet, Stepper, Waiting } from '../ui/kit.js';
import { MinimumNote } from '../ui/notes.js';
import { SlipHead } from '../ui/slip.js';
import { owed, Pending, TotalBlock } from '../ui/totals.js';

export function CartScreen() {
  const t = useT();
  const me = useMe();
  const [, navigate] = useLocation();
  const cart = useCart();
  const { quote, error, refetch, isCurrent } = useQuote();
  const [address, setAddress] = useState(me.client.address ?? '');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [isClearing, setClearing] = useState(false);
  const place = useAction(orders.place, {
    refresh: [orders.list, account.summary],
    onDone: (order) => {
      cart.clear();
      navigate(orderPage(order.id), { state: { isJustSent: true } });
    },
  });
  /** One key for one order as written, so sending it twice on a bad network makes one order. */
  const attempt = useRef({ body: '', key: '' });

  if (cart.lines.length === 0) {
    return (
      <Sheet className="p-4">
        <EmptyState
          title={t('cart.empty')}
          action={
            <ButtonLink href={PAGES.shelf} variant="primary">
              {t('cart.toShelf')}
            </ButtonLink>
          }
        >
          {t('cart.emptyHint')}
        </EmptyState>
      </Sheet>
    );
  }

  const gone = quote
    ? [
        ...quote.unknown,
        ...quote.lines.flatMap((line) => (line.problem === 'NOT_FOR_SALE' ? line.productId : [])),
      ]
    : [];
  const hasProblem = quote === undefined || quote.lines.some((line) => line.problem !== null);
  const canSend =
    me.ordering.state === 'OPEN' &&
    isCurrent &&
    !hasProblem &&
    gone.length === 0 &&
    quote.missingHt === null;
  const send = () => {
    if (!quote || !canSend) return;
    const body = {
      lines: [...cart.lines],
      expectedTotal: owed(quote.totals),
      ...(address.trim() ? { deliveryAddress: address.trim() } : {}),
      ...(reference.trim() ? { yourReference: reference.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const text = JSON.stringify(body);
    if (attempt.current.body !== text) attempt.current = { body: text, key: crypto.randomUUID() };
    place.mutate(
      { body, options: { idempotencyKey: attempt.current.key } },
      { onError: () => void refetch() },
    );
  };

  return (
    <form
      noValidate
      className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="min-w-0">
        <SlipHead title={t('cart.title')} below={t('cart.draft')} />
        <LoadingLine active={!isCurrent && !error} />
        {error && <Refusal error={error} onRetry={() => void refetch()} />}
        {gone.length > 0 && (
          <Notice
            tone="bad"
            action={
              <Button
                onClick={() => {
                  cart.drop(gone);
                }}
              >
                {t('cart.dropGone')}
              </Button>
            }
          >
            {t('cart.gone', { count: gone.length })}
          </Notice>
        )}
        <Sheet>
          {quote ? (
            <ul>
              {quote.lines.map((line) => (
                <CartRow key={`${line.productId}/${line.packagingId}`} line={line} />
              ))}
            </ul>
          ) : (
            !error && <Waiting rows={cart.lines.length} />
          )}
          <div className="flex justify-between gap-4 px-4 py-3">
            <Link
              href={PAGES.shelf}
              className="py-1 font-medium text-carbon underline underline-offset-3"
            >
              {t('cart.more')}
            </Link>
            <Button
              variant="quiet"
              onClick={() => {
                setClearing(true);
              }}
            >
              {t('cart.clear')}
            </Button>
          </div>
        </Sheet>
        <Sheet className="mt-4 p-4">
          <h2 className="mb-4 border-b border-ink pb-3 text-name">{t('send.title')}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <TextAreaField
              label={t('send.address')}
              optional
              maxLength={500}
              dir="auto"
              value={address}
              className="md:col-span-2"
              onChange={(event) => {
                setAddress(event.target.value);
              }}
            />
            <TextAreaField
              label={t('send.note')}
              optional
              maxLength={1000}
              dir="auto"
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
            <TextField
              label={t('send.reference')}
              optional
              maxLength={80}
              value={reference}
              onChange={(event) => {
                setReference(event.target.value);
              }}
            />
          </div>
        </Sheet>
      </div>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <TotalBlock totals={quote?.totals} isCurrent={isCurrent} />
        <Sheet className="p-4">
          {quote?.missingHt && <MinimumNote missing={quote.missingHt} />}
          {quote?.overCredit && (
            <p role="status" className="mb-3 font-medium text-warn">
              {t('cart.overCredit')}
            </p>
          )}
          {place.error &&
            (isCode(place.error, 'portal.total_changed') ? (
              <Notice tone="warn" className="mb-3">
                {t('cart.changed')}
              </Notice>
            ) : (
              <Refusal error={place.error} className="mb-3" />
            ))}
          <Button
            type="submit"
            variant="primary"
            disabled={!canSend}
            busy={place.isPending}
            className="h-13 w-full text-portal-lg"
          >
            {t('send.go')}
          </Button>
          <p className="mt-2 text-label text-ink2">{t('send.after')}</p>
        </Sheet>
        <div className="slip-edge" aria-hidden />
      </div>
      {isClearing && (
        <Dialog
          title={t('cart.clear')}
          onClose={() => {
            setClearing(false);
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  setClearing(false);
                }}
              >
                {t('action.cancel')}
              </Button>
              <Button variant="danger" onClick={cart.clear}>
                {t('cart.clear')}
              </Button>
            </>
          }
        >
          <p>{t('cart.clearText')}</p>
        </Dialog>
      )}
    </form>
  );
}

function CartRow({ line }: { line: Quote['lines'][number] }) {
  const t = useT();
  const named = useNamed();
  const cart = useCart();
  const name = named(line.name, line.nameAr);
  const quantity = cart.quantityOf(line.productId, line.packagingId);
  // Taken out a moment ago. The new figures are on their way.
  if (quantity === null) return null;
  const set = (next: string | null) => {
    cart.set(line.productId, line.packagingId, next);
  };
  return (
    <li className="border-b border-rule2 px-4 py-3.5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3 md:grid-cols-[minmax(0,1fr)_142px_140px]">
        <div className="col-span-2 min-w-0 md:col-span-1">
          <p className="text-portal-lg leading-snug font-semibold">
            <Name of={line} />
          </p>
          <p className="mt-0.5 text-label text-ink2">
            <bdi>{named(line.packaging, line.packagingAr)}</bdi>
            {line.unitPriceHt !== null && (
              <>
                {' · '}
                <Amount value={line.unitPriceHt} />
              </>
            )}
            {isPositive(line.discountRate) && (
              <span className="text-ok">
                {' · '}
                {t('cart.discount', { rate: formatRate(line.discountRate) })}
              </span>
            )}
          </p>
          {line.problem && (
            <p className="mt-0.5 font-medium text-stamp">{t(`problem.${line.problem}`)}</p>
          )}
        </div>
        <Stepper name={name} value={quantity} onChange={set} />
        <div className="text-end">
          <Pending
            value={line.lineHt ?? undefined}
            isCurrent={line.lineHt === null || compare(line.quantity, quantity) === 0}
            className={cx('text-portal-lg font-semibold', line.lineHt === null && 'invisible')}
          />
          <button
            type="button"
            aria-label={t('cart.removeName', { name })}
            className="block ms-auto py-1 text-label text-ink2 underline underline-offset-3 hover:text-stamp"
            onClick={() => {
              set(null);
            }}
          >
            {t('cart.remove')}
          </button>
        </div>
      </div>
      {line.free.map((free) => (
        <p
          key={`${free.productId}/${free.packagingId}`}
          className="mt-2 flex flex-wrap gap-x-2 bg-ok-wash px-2.5 py-1.5 text-ok"
        >
          <span className="font-semibold">{t('cart.free')}</span>
          <Packed quantity={free.quantity} label={named(free.packaging, free.packagingAr)} />
          {free.productId !== line.productId && <bdi>{named(free.name, free.nameAr)}</bdi>}
        </p>
      ))}
    </li>
  );
}

import { Amount, Button, DateText, EmptyState, LoadingLine } from '@zaki/ui';
import { Link } from 'wouter';
import { orders, useApiPages } from '../api.js';
import { useT } from '../messages.js';
import { orderPage, PAGES } from '../place.js';
import { ButtonLink, Refusal, Sheet, Waiting } from '../ui/kit.js';
import { StateChip } from '../ui/state.js';

export function OrdersScreen() {
  const t = useT();
  const list = useApiPages(orders.list, { query: {} });
  return (
    <Sheet>
      <h1 className="px-4 pt-5 pb-4 text-title">{t('orders.title')}</h1>
      <LoadingLine active={list.isFetching} />
      {list.error ? (
        <Refusal error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.items ? (
        <Waiting />
      ) : list.items.length === 0 ? (
        <div className="p-4">
          <EmptyState
            title={t('orders.none')}
            action={
              <ButtonLink href={PAGES.shelf} variant="primary">
                {t('cart.toShelf')}
              </ButtonLink>
            }
          >
            {t('orders.noneHint')}
          </EmptyState>
        </div>
      ) : (
        <ul className="border-t border-ink">
          {list.items.map((order) => (
            <li key={order.id} className="border-b border-rule2">
              <Link
                href={orderPage(order.id)}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 hover:bg-well md:grid-cols-[130px_minmax(0,1fr)_170px_150px]"
              >
                <span className="figure justify-self-start text-portal-lg font-semibold">
                  {order.reference}
                </span>
                <span className="justify-self-end md:order-3 md:justify-self-start">
                  <StateChip state={order.state} />
                </span>
                <span className="text-ink2 md:order-2">
                  <DateText value={order.date} />
                  {' · '}
                  {t('cart.lines', { count: order.lineCount })}
                  {!order.isFromPortal && ` · ${t('orders.byPhone')}`}
                </span>
                <Amount
                  value={order.totalTtc}
                  className="justify-self-end text-portal-lg font-semibold md:order-4"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <div className="grid place-items-center p-5">
          <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {t('action.loadMore')}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

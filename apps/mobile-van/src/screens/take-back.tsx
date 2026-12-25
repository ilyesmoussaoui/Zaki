import { TextField } from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useVan } from '../day.js';
import { takeBack, type ReturnLine } from '../engine/index.js';
import { useT } from '../messages.js';
import { matches, useAct, useName, usePrint } from '../ui/helpers.js';
import { Big, Choice, Screen, Stepper } from '../ui/kit.js';
import { useVisitView } from './client.js';
import { SearchBox } from './route.js';

/** Goods a client gives back. The credit note is the office's work. */
export function TakeBackScreen({ id }: { id: string }) {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const { print } = usePrint();
  const [query, setQuery] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<readonly ReturnLine[]>([]);
  const view = useVisitView(id);
  if (!view) return null;
  const set = (index: number, change: Partial<ReturnLine>) => {
    setLines((all) =>
      all
        .map((l, i) => (i === index ? { ...l, ...change } : l))
        .filter((l) => Number(l.quantity) > 0),
    );
  };
  const shown = [...day.products.values()]
    .filter(
      (p) =>
        (query !== '' || !lines.some((l) => l.productId === p.id)) &&
        matches(query, p.nameFr, p.nameAr, p.sku),
    )
    .slice(0, 40);
  return (
    <Screen
      title={t('back.title')}
      below={name(view.client.legalName, view.client.legalNameAr)}
      back={`/client/${id}`}
      footer={
        <Big
          busy={busy}
          disabled={lines.length === 0 || reason.trim().length < 3}
          onClick={() =>
            void run(
              () => takeBack(van.engine, { visitId: id, lines, reason }),
              (result) => {
                void print([result.id]);
                go(`/client/${id}/fait/${result.id}`, { replace: true });
              },
            )
          }
        >
          {t('back.go')}
        </Big>
      }
    >
      <p className="border-b border-rule bg-carbon-wash px-4 py-2.5 font-medium text-carbon-deep">
        {t('back.hint')}
      </p>
      {lines.map((line, index) => {
        const product = day.products.get(line.productId);
        const packaging = product?.packagings.find((p) => p.id === line.packagingId);
        if (!product || !packaging) return null;
        return (
          <div key={line.productId} className="grid gap-2.5 border-b border-rule2 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <span>
                <b className="block font-semibold">{name(product.nameFr, product.nameAr)}</b>
                <small className="text-[13px] text-ink2">
                  {name(packaging.labelFr, packaging.labelAr)}
                </small>
              </span>
              <Stepper
                label={name(product.nameFr, product.nameAr)}
                value={Number(line.quantity)}
                onChange={(value) => {
                  set(index, { quantity: value.toString() });
                }}
              />
            </div>
            <Choice
              label={name(product.nameFr, product.nameAr)}
              value={line.resalable ? 'good' : 'bad'}
              options={[
                { value: 'good', label: t('back.good') },
                { value: 'bad', label: t('back.bad') },
              ]}
              onChange={(value) => {
                set(index, { resalable: value === 'good' });
              }}
            />
          </div>
        );
      })}
      {lines.length > 0 && (
        <div className="border-b border-rule px-4 py-4">
          <TextField
            label={t('back.reason')}
            hint={t('back.reasonHint')}
            value={reason}
            maxLength={200}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>
      )}
      <SearchBox label={t('sale.search')} value={query} onChange={setQuery} />
      {shown.map((product) => {
        const packaging = product.packagings.find((p) => p.id === product.salesPackagingId);
        return (
          <button
            key={product.id}
            type="button"
            className="flex min-h-[58px] w-full items-center gap-3 border-b border-rule2 px-4 py-2.5 text-start active:bg-carbon-wash"
            onClick={() => {
              setQuery('');
              setLines((all) =>
                all.some((l) => l.productId === product.id)
                  ? all
                  : [
                      ...all,
                      {
                        productId: product.id,
                        packagingId: product.salesPackagingId,
                        quantity: '1',
                        resalable: true,
                      },
                    ],
              );
            }}
          >
            <span className="min-w-0 flex-1">
              <b className="block font-semibold">{name(product.nameFr, product.nameAr)}</b>
              <small className="text-[13px] text-ink2">
                {packaging && name(packaging.labelFr, packaging.labelAr)}
              </small>
            </span>
            <span className="grid size-9 place-items-center rounded-paper border-[1.5px] border-current text-[22px] leading-none">
              +
            </span>
          </button>
        );
      })}
    </Screen>
  );
}

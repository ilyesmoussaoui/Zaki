import {
  Button,
  Dialog,
  ErrorNotice,
  Figure,
  Quantity,
  SelectField,
  TextField,
  useToast,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { isPositive, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

interface Row {
  readonly key: number;
  readonly packagingId: string;
  readonly returnableId: string;
  readonly quantity: string;
}

/** On the product's own page: which crate leaves with which carton. */
export function ProductCrates({ product }: { product: Api.Product }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [editing, setEditing] = useState(false);
  const linked = useApi(api.returnables.ofProduct, { params: { id: product.id } });
  const kinds = useApi(api.returnables.list, { query: {} });
  const items = linked.data?.items;
  const packName = (id: string) => {
    const pack = product.packagings.find((item) => item.id === id);
    return pack && name(pack.nameFr, pack.nameAr);
  };
  const kindName = (id: string) => {
    const kind = kinds.data?.items.find((item) => item.id === id);
    return kind && name(kind.nameFr, kind.nameAr);
  };
  if (linked.error) return <ErrorNotice error={linked.error} />;
  return (
    <div>
      {items?.length === 0 && <p className="text-ink2">{t('crates.none')}</p>}
      <ul>
        {items?.map((item) => (
          <li
            key={`${item.packagingId}-${item.returnableId}`}
            className="flex gap-2 border-b border-rule2 py-2"
          >
            <span className="min-w-[110px] text-ink2">{packName(item.packagingId)}</span>
            <span>
              <Quantity value={item.quantity} className="font-semibold" />
              <Figure className="text-ink2"> × </Figure>
              {kindName(item.returnableId)}
            </span>
          </li>
        ))}
      </ul>
      {can(api.returnables.setOfProduct) && items && kinds.data && (
        <Button
          variant="quiet"
          className="mt-2"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t('crates.edit')}
        </Button>
      )}
      {editing && items && kinds.data && (
        <CratesDialog
          product={product}
          items={items}
          kinds={kinds.data.items}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

function CratesDialog({
  product,
  items,
  kinds,
  onClose,
}: {
  product: Api.Product;
  items: readonly Omit<Row, 'key'>[];
  kinds: readonly Api.Returnable[];
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  // The carton is what a crate usually goes with.
  const usual = product.packagings.find((pack) => pack.isSalesDefault) ?? product.packagings[0];
  const blank = (key: number): Row => ({
    key,
    packagingId: usual?.id ?? '',
    returnableId: kinds[0]?.id ?? '',
    quantity: '1',
  });
  const [rows, setRows] = useState<readonly Row[]>(() =>
    items.length === 0 && kinds.length > 0
      ? [blank(0)]
      : items.map((item, key) => ({ ...item, key, quantity: typing(item.quantity) })),
  );
  const [tried, setTried] = useState(false);
  const save = useAction(api.returnables.setOfProduct, {
    refresh: [api.returnables.ofProduct],
    onDone: () => {
      onClose();
      toast(t('crates.saved'));
    },
  });
  const change = (key: number, value: Partial<Row>) => {
    setRows(rows.map((row) => (row.key === key ? { ...row, ...value } : row)));
  };
  const countOf = (row: Row) => {
    const figure = parseDecimalInput(row.quantity);
    return figure !== null && isPositive(figure) ? figure : null;
  };
  const isTwin = (row: Row) =>
    rows.some(
      (other) =>
        other.key < row.key &&
        other.packagingId === row.packagingId &&
        other.returnableId === row.returnableId,
    );
  return (
    <Dialog
      wide
      title={t('crates.title')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        const sent = rows.flatMap((row) => {
          const quantity = countOf(row);
          const { packagingId, returnableId } = row;
          return quantity === null || isTwin(row) ? [] : [{ packagingId, returnableId, quantity }];
        });
        if (sent.length < rows.length) return;
        save.mutate({ params: { id: product.id }, body: { items: sent } });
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
      <p className="text-ink2">{t(kinds.length === 0 ? 'crates.noKinds' : 'crates.hint')}</p>
      {rows.map((row) => (
        <div key={row.key} className="grid grid-cols-[1fr_1.4fr_90px_auto] items-start gap-3">
          <SelectField
            label={t('crates.pack')}
            value={row.packagingId}
            options={product.packagings.map((pack) => ({
              value: pack.id,
              label: name(pack.nameFr, pack.nameAr),
            }))}
            onChange={(packagingId) => {
              change(row.key, { packagingId });
            }}
          />
          <SelectField
            label={t('crates.kind')}
            value={row.returnableId}
            error={tried && isTwin(row) ? t('crates.twice') : undefined}
            options={kinds.map((kind) => ({
              value: kind.id,
              label: name(kind.nameFr, kind.nameAr),
            }))}
            onChange={(returnableId) => {
              change(row.key, { returnableId });
            }}
          />
          <TextField
            code
            inputMode="decimal"
            autoComplete="off"
            label={t('crates.count')}
            value={row.quantity}
            error={tried && countOf(row) === null ? t('field.invalid') : undefined}
            onChange={(event) => {
              change(row.key, { quantity: event.target.value });
            }}
          />
          <Button
            variant="quiet"
            className="mt-[25px]"
            onClick={() => {
              setRows(rows.filter((other) => other.key !== row.key));
            }}
          >
            {t('action.remove')}
          </Button>
        </div>
      ))}
      {kinds.length > 0 && (
        <div>
          <Button
            onClick={() => {
              setRows([...rows, blank(Math.max(-1, ...rows.map(({ key }) => key)) + 1)]);
            }}
          >
            {t('crates.add')}
          </Button>
        </div>
      )}
    </Dialog>
  );
}

import { Amount, Box, Button, Line, Quantity, TextField } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { compare, typing } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { countedOf } from './counts.js';
import { useT } from './messages.js';

type Items = readonly api.DocumentDeposit[];

/** Crates that go with the goods. Their deposit is owed, outside the HT and the TVA. */
export function PackagingLines({ items = [] }: { items: Items | undefined }) {
  const name = useNames();
  return items.map((item) => (
    <Line
      key={item.returnableId}
      label={name(item.nameFr, item.nameAr)}
      note={
        <>
          <Quantity value={item.quantity} /> × <Amount value={item.unitDeposit} />
        </>
      }
    >
      <Amount value={item.amount} />
    </Line>
  ));
}

/** Where the count of a draft comes from, and the way to change it. */
export function PackagingBox({
  items = [],
  typed,
  onEdit,
}: {
  items: Items | undefined;
  typed: boolean;
  onEdit: () => void;
}) {
  const t = useT();
  return (
    <Box
      title={t('packaging.title')}
      action={
        <Button variant="quiet" className="text-[13px]" onClick={onEdit}>
          {t('packaging.edit')}
        </Button>
      }
    >
      <p className="text-ink2">
        {t(typed ? 'packaging.typed' : items.length > 0 ? 'packaging.computed' : 'packaging.none')}
      </p>
    </Box>
  );
}

/** The crates a client really brought back with the goods. */
export function ReturnedPackaging({
  billed,
  typed,
  tried,
  onType,
}: {
  billed: Items;
  typed: Readonly<Record<string, string>>;
  /** Mistakes are shown once the person has tried to go on. */
  tried: boolean;
  onType: (returnableId: string, count: string) => void;
}) {
  const t = useT();
  const name = useNames();
  return (
    <div className="grid grid-cols-[1fr_144px] items-start gap-x-3 gap-y-2">
      {billed.map((item) => {
        const kind = name(item.nameFr, item.nameAr);
        const text = typed[item.returnableId] ?? typing(item.quantity);
        const count = countedOf(text);
        return (
          <div key={item.returnableId} className="col-span-full grid grid-cols-subgrid items-start">
            <span className="pt-2.5">{kind}</span>
            <TextField
              code
              inputMode="numeric"
              autoComplete="off"
              label={<span className="sr-only">{t('packaging.countOf', { kind })}</span>}
              value={text}
              error={
                !tried
                  ? undefined
                  : count === null
                    ? t('packaging.whole')
                    : compare(count, item.quantity) > 0
                      ? t('packaging.atMost', { count: typing(item.quantity) })
                      : undefined
              }
              onChange={(event) => {
                onType(item.returnableId, event.target.value);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

import { Figure, Quantity } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { compare, isNegative, isZero, multiply, quotient, subtract, typing } from '../decimal.js';
import { useNames } from '../shared/names.js';

type Pack = Pick<api.Packaging, 'nameFr' | 'nameAr' | 'containsQuantity' | 'baseQuantity' | 'id'>;

/** `Carton × 24 = 24 pièces`: what one of each level holds. */
export function PackChain({ packs }: { packs: readonly Pack[] }) {
  const name = useNames();
  const [base, ...levels] = packs;
  if (!base) return null;
  return (
    <span className="flex flex-wrap gap-x-2">
      {levels.length === 0
        ? name(base.nameFr, base.nameAr)
        : levels.map((level) => (
            <span key={level.id} className="flex gap-1">
              {name(level.nameFr, level.nameAr)}
              <Figure className="text-ink2">× {typing(level.baseQuantity)}</Figure>
            </span>
          ))}
    </span>
  );
}

/**
 * A quantity in base units, said in the packs people see on the shelf: `41 cartons + 16`.
 * Whole packs only; a product kept by weight is said in its own unit.
 */
export function inPacks(
  quantity: string,
  pack: Pick<Pack, 'baseQuantity'> | undefined,
): { packs: string; rest: string } | null {
  if (!pack || compare(pack.baseQuantity, '1') <= 0) return null;
  const negative = isNegative(quantity);
  const size = negative ? quantity.slice(1) : quantity;
  const packs = quotient(size, pack.baseQuantity).replace(/\..*$/, '');
  const rest = subtract(size, multiply(packs, pack.baseQuantity));
  return { packs: negative && packs !== '0' ? `-${packs}` : packs, rest };
}

/** "412 Carton + 6": a figure in base units, said the way the depot counts. */
export function InPacks({ quantity, pack }: { quantity: string; pack: api.Packaging | undefined }) {
  const name = useNames();
  const parts = inPacks(quantity, pack);
  if (!parts || !pack) return null;
  return (
    <>
      <Quantity value={parts.packs} /> {name(pack.nameFr, pack.nameAr)}
      {!isZero(parts.rest) && (
        <>
          {' + '}
          <Quantity value={parts.rest} />
        </>
      )}
    </>
  );
}

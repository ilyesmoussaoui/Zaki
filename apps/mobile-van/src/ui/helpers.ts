import type { TourProduct } from '@zaki/contracts';
import { D, type Amount } from '@zaki/fiscal-engine';
import { formatAmount, formatDate, formatInstant, formatQuantity } from '@zaki/i18n';
import { useLocale, useToast } from '@zaki/ui';
import { useCallback, useRef, useState } from 'react';
import { useVan } from '../day.js';
import { Refusal } from '../engine/index.js';
import { useT, type VanT } from '../messages.js';
import { printEntries } from '../print/print.js';

/** The Arabic name when the screen is in Arabic and one exists. */
export function useName() {
  const { locale } = useLocale();
  return useCallback(
    (fr: string, ar: string | null | undefined): string => (locale === 'ar' && ar ? ar : fr),
    [locale],
  );
}

export const timeOf = (instant: string): string => formatInstant(instant).slice(11);

export function refusalText(
  t: VanT,
  error: unknown,
  products: ReadonlyMap<string, TourProduct>,
  name: ReturnType<typeof useName>,
): string {
  if (!(error instanceof Refusal)) return t('refusal.unexpected');
  const { code, params } = error;
  const { productId = '', amount = '0', date = '2027-01-01' } = params;
  switch (code) {
    case 'STOCK_SHORT':
    case 'PRICE_MISSING': {
      const product = products.get(productId);
      return t(`refusal.${code}`, { product: product ? name(product.nameFr, product.nameAr) : '' });
    }
    case 'CREDIT_LIMIT':
    case 'AMOUNT_ABOVE_DEBT':
    case 'CASH_SHORT':
      return t(`refusal.${code}`, { amount: formatAmount(amount) });
    case 'DAY_NOT_CLOSED':
      return t(`refusal.${code}`, { date: formatDate(date) });
    default:
      return t(`refusal.${code}`);
  }
}

/**
 * Runs one action of the driver. A second tap while the first is being written does nothing, and
 * a refusal is said in words.
 */
export function useAct() {
  const { day } = useVan();
  const t = useT();
  const name = useName();
  const toast = useToast();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async <T>(action: () => Promise<T>, done?: (result: T) => void): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      // Not `done?.(await action())`: without `done`, the action itself would be skipped.
      const result = await action();
      done?.(result);
    } catch (error) {
      if (!(error instanceof Refusal)) console.error(error);
      toast(refusalText(t, error, day.products, name), 'bad');
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { run, busy };
}

/** Prints in the background. The caller has already moved on. */
export function usePrint() {
  const { van } = useVan();
  const t = useT();
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  const print = async (ids: readonly (string | null)[]): Promise<void> => {
    setPrinting(true);
    try {
      await printEntries(
        van.engine.db,
        ids.filter((id) => id !== null),
      );
    } catch (error) {
      console.warn(error);
      toast(t('sale.printFailed'), 'bad');
    } finally {
      setPrinting(false);
    }
  };
  return { print, printing };
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Every word typed must be somewhere, accents and case aside. */
export function matches(query: string, ...texts: (string | null | undefined)[]): boolean {
  const all = plain(texts.filter(Boolean).join(' '));
  return plain(query)
    .split(/\s+/)
    .every((word) => all.includes(word));
}

/** `52` or `8 cartons + 3`: base units in the packaging the driver thinks in. */
export function inPackages(
  product: TourProduct,
  base: Amount,
  name: ReturnType<typeof useName>,
): string {
  const pack = product.packagings.find((p) => p.id === product.salesPackagingId);
  const unit = product.packagings.find((p) => p.isBase);
  const amount = D(base);
  if (!pack || pack.isBase) return formatQuantity(amount.toFixed(4));
  const whole = amount.abs().divToInt(pack.factor);
  const rest = amount.abs().minus(whole.times(pack.factor));
  const parts = [
    whole.isZero() && !rest.isZero()
      ? null
      : `${formatQuantity(whole.toFixed(0))} ${counted(name(pack.labelFr, pack.labelAr), whole.gte(2))}`,
    rest.isZero()
      ? null
      : `${formatQuantity(rest.toFixed(4))} ${unit ? counted(name(unit.labelFr, unit.labelAr), rest.gte(2)) : ''}`,
  ];
  return parts.filter(Boolean).join(' + ').trim();
}
/** `Fardeau × 6`, sixty times, is `fardeaux`. Arabic keeps the word as the company wrote it. */
export function counted(label: string, isPlural: boolean): string {
  const word = (label.split('×')[0] ?? label).trim().toLowerCase();
  if (!isPlural || !/[a-zà-ÿ]$/.test(word) || /[sxz]$/.test(word)) return word;
  return `${word}${/(eau|eu)$/.test(word) ? 'x' : 's'}`;
}

export const ZERO4 = '0.0000';

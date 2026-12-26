import type { TourClient, TourProduct, TourSections } from '@zaki/contracts';
import type { LegalRuleset } from '@zaki/fiscal-engine';
import { algiersDate } from '@zaki/i18n';
import { liveQuery } from 'dexie';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  CashRow,
  ClientStateRow,
  DeviceState,
  JournalRow,
  StockRow,
  VisitRow,
} from './engine/index.js';
import type { Link, Van } from './van.js';

/** Runs a database query again whenever what it read changes. `undefined` until the first answer. */
export function useLive<T>(query: () => Promise<T>, key: string): T | undefined {
  const [value, setValue] = useState<{ key: string; data: T }>();
  const stable = useCallback(query, [key]);
  useEffect(() => {
    const subscription = liveQuery(stable).subscribe({
      next: (data) => {
        setValue({ key, data });
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [stable, key]);
  return value?.key === key ? value.data : undefined;
}

/** Everything the screens show, from the phone's own database. */
export interface Day {
  readonly sections: Partial<TourSections>;
  readonly state: DeviceState | null;
  readonly products: ReadonlyMap<string, TourProduct>;
  readonly clients: ReadonlyMap<string, TourClient>;
  readonly accounts: ReadonlyMap<string, ClientStateRow>;
  readonly stock: readonly StockRow[];
  readonly visits: readonly VisitRow[];
  readonly journal: readonly JournalRow[];
  /** Movements since the last closing. */
  readonly cash: readonly CashRow[];
}

/**
 * The first screen of the moment. Once the office has received a finished tour it stops sending
 * it, but what the driver must hand over stays on screen until the next tour arrives.
 */
export function homeOf(
  state: Pick<DeviceState, 'phase' | 'tourId'> | null,
  tour: { readonly id: string } | null | undefined,
): 'ROUTE' | 'RETURNED' | 'LOAD' | 'NONE' {
  if (state?.phase === 'OPEN') return 'ROUTE';
  if (state?.phase === 'RETURNED' && (!tour || tour.id === state.tourId)) return 'RETURNED';
  return tour ? 'LOAD' : 'NONE';
}

const VanContext = createContext<{ readonly van: Van; readonly day: Day } | null>(null);

export function useVan() {
  const value = use(VanContext);
  if (!value) throw new Error('useVan needs a DayProvider');
  return value;
}

export const useLink = (van: Van): Link => useSyncExternalStore(van.subscribe, van.link);

export function DayProvider({ van, children }: { van: Van; children: ReactNode }) {
  const { db } = van.engine;
  const sections = useLive(
    async () =>
      Object.fromEntries(
        (await db.sections.toArray()).map((s) => [s.name, s.data]),
      ) as Partial<TourSections>,
    'sections',
  );
  const live = useLive(async () => {
    const state = (await db.state.get('device')) ?? null;
    const tourId = state?.tourId ?? '';
    const [accounts, stock, visits, journal, cash] = await Promise.all([
      db.clientStates.toArray(),
      db.stock.where('tourId').equals(tourId).sortBy('key'),
      db.visits.where('tourId').equals(tourId).sortBy('position'),
      db.journal.where('tourId').equals(tourId).toArray(),
      db.cash.filter((c) => c.closingId === null).toArray(),
    ]);
    return { state, accounts, stock, visits, journal, cash };
  }, 'live');
  const products = useMemo(
    () => new Map((sections?.products ?? []).map((p) => [p.id, p])),
    [sections],
  );
  const clients = useMemo(
    () => new Map((sections?.clients ?? []).map((c) => [c.id, c])),
    [sections],
  );
  const day = useMemo<Day | null>(
    () =>
      sections && live
        ? {
            ...live,
            sections,
            products,
            clients,
            accounts: new Map(live.accounts.map((a) => [a.clientId, a])),
            journal: [...live.journal].sort((a, b) => b.id.localeCompare(a.id)),
          }
        : null,
    [sections, live, products, clients],
  );
  const value = useMemo(() => (day ? { van, day } : null), [van, day]);
  return value ? <VanContext value={value}>{children}</VanContext> : null;
}

/** The rates in force today on this phone, or null when the office sent none. */
export function rulesetToday(van: Van, day: Day): LegalRuleset | null {
  const today = algiersDate(new Date(van.engine.now()));
  return (
    day.sections.rulesets?.find(
      (r) => r.effectiveFrom <= today && (r.effectiveTo === null || today <= r.effectiveTo),
    ) ?? null
  );
}

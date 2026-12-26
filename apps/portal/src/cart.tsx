import { portal } from '@zaki/contracts';
import { add, isPositive } from '@zaki/ui/decimal';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { z } from 'zod';
import { orders, useApi, type CartLine, type Me } from './api.js';

/** As many as one order may hold. */
export const MAX_LINES = 200;
const stored = z.array(portal.portalCartLine).max(MAX_LINES);

const isLine = (line: CartLine, productId: string, packagingId: string) =>
  line.productId === productId && line.packagingId === packagingId;

/** Puts lines in a cart. The same goods in the same packaging stay one line. */
export function merge(cart: readonly CartLine[], extra: readonly CartLine[]): CartLine[] {
  const merged = [...cart];
  for (const line of extra) {
    const at = merged.findIndex((other) => isLine(other, line.productId, line.packagingId));
    const known = merged[at];
    if (known) merged[at] = { ...known, quantity: add(known.quantity, line.quantity) };
    else merged.push(line);
  }
  return merged.slice(0, MAX_LINES);
}

/** Sets one quantity. Null or zero takes the line out. */
export function withQuantity(
  cart: readonly CartLine[],
  { productId, packagingId, quantity }: Omit<CartLine, 'quantity'> & { quantity: string | null },
): CartLine[] {
  const isKept = quantity !== null && isPositive(quantity);
  const isKnown = cart.some((line) => isLine(line, productId, packagingId));
  if (!isKept) return cart.filter((line) => !isLine(line, productId, packagingId));
  if (!isKnown) return merge(cart, [{ productId, packagingId, quantity }]);
  return cart.map((line) => (isLine(line, productId, packagingId) ? { ...line, quantity } : line));
}

function read(key: string): CartLine[] {
  try {
    return stored.parse(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    // Written by an older version, or by hand. An empty cart is better than no page.
    return [];
  }
}

interface Cart {
  lines: readonly CartLine[];
  quantityOf: (productId: string, packagingId: string) => string | null;
  set: (productId: string, packagingId: string, quantity: string | null) => void;
  put: (lines: readonly CartLine[]) => void;
  drop: (productIds: readonly string[]) => void;
  clear: () => void;
}
const CartContext = createContext<Cart | null>(null);

/** One cart for each person, kept on the device until it is sent. It holds no price. */
export function CartProvider({ me, children }: { me: Me; children: ReactNode }) {
  const key = `zaki.portal.cart/${me.supplier.tenant}/${me.supplier.company}/${me.login}`;
  const [lines, setLines] = useState(() => read(key));
  useEffect(() => {
    // The same portal, open in another tab.
    const changed = (event: StorageEvent) => {
      if (event.key === key) setLines(read(key));
    };
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('storage', changed);
    };
  }, [key]);
  const change = useCallback(
    (edit: (current: readonly CartLine[]) => CartLine[]) => {
      // From the device and not from the screen: another tab may just have added something.
      const next = edit(read(key));
      localStorage.setItem(key, JSON.stringify(next));
      setLines(next);
    },
    [key],
  );
  const cart = useMemo<Cart>(
    () => ({
      lines,
      quantityOf: (productId, packagingId) =>
        lines.find((line) => isLine(line, productId, packagingId))?.quantity ?? null,
      set: (productId, packagingId, quantity) => {
        change((current) => withQuantity(current, { productId, packagingId, quantity }));
      },
      put: (extra) => {
        change((current) => merge(current, extra));
      },
      drop: (productIds) => {
        change((current) => current.filter((line) => !productIds.includes(line.productId)));
      },
      clear: () => {
        change(() => []);
      },
    }),
    [lines, change],
  );
  return <CartContext value={cart}>{children}</CartContext>;
}

export function useCart(): Cart {
  const cart = use(CartContext);
  if (!cart) throw new Error('useCart needs a CartProvider');
  return cart;
}

const TYPING_MS = 300;

/** The cart, priced by the server exactly as the order will be. */
export function useQuote() {
  const { lines } = useCart();
  const [asked, setAsked] = useState(lines);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAsked(lines);
    }, TYPING_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [lines]);
  const isAsked = asked.length > 0 && lines.length > 0;
  const result = useApi(
    orders.quote,
    { body: { lines: [...asked] } },
    { enabled: isAsked, keepPrevious: true },
  );
  return {
    quote: isAsked ? result.data : undefined,
    error: isAsked ? result.error : null,
    refetch: result.refetch,
    /** The figures on screen are those of the cart as it is now. */
    isCurrent:
      asked === lines && result.isSuccess && !result.isPlaceholderData && !result.isFetching,
  };
}

import type { ResponseOf, Endpoint } from '@zaki/contracts';
import { MockProblem, type MockRoute } from '@zaki/ui/testing';
import type { MockState } from './install.js';

/** What every area of the sample company uses. */

/** One area's sample answers. `state` holds the signed-in person and the company's rights. */
export type MockArea = (state: MockState) => readonly MockRoute[];

let counter = 100;
export const uuid = () => `01940000-0000-7000-8000-${String(counter++).padStart(12, '0')}`;

export const found = <Item>(item: Item | undefined): Item => {
  if (!item) throw new MockProblem('resource.not_found');
  return item;
};
/** The answer of an endpoint that returns 204. */
export const nothing = null as never;

/** Everything on one page: sample lists are short. */
export const page = <Item>(items: readonly Item[]) => ({ items: [...items], nextCursor: null });

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Every word typed must be somewhere in the texts. */
export const matches = (q: string | undefined, ...texts: (string | null)[]): boolean => {
  const haystack = plain(texts.join(' '));
  return plain(q ?? '')
    .split(/\s+/)
    .every((word) => haystack.includes(word));
};

export type Answer<E extends Endpoint> = ResponseOf<E>;

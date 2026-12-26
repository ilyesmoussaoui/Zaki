import { act, renderHook } from '@testing-library/react';
import { LocaleProvider, ToastProvider } from '@zaki/ui';
import { expect, it, vi } from 'vitest';
import { useAct } from '../src/ui/helpers.js';

vi.mock('../src/day.js', () => ({ useVan: () => ({ day: { products: new Map() } }) }));

it('runs an action that has nothing to do afterwards, such as asking for the tour', async () => {
  const action = vi.fn(() => Promise.resolve(null));
  const { result } = renderHook(() => useAct(), {
    wrapper: ({ children }) => (
      <LocaleProvider locale="fr" onChange={vi.fn()}>
        <ToastProvider>{children}</ToastProvider>
      </LocaleProvider>
    ),
  });
  await act(() => result.current.run(action));
  expect(action).toHaveBeenCalledOnce();
});

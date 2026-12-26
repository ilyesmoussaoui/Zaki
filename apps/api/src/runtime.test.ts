import { pino } from 'pino';
import { afterEach, expect, it, vi } from 'vitest';
import { onShutdown, type Runtime } from './runtime.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function listen(stop: () => Promise<void>) {
  const signals = new Map<string | symbol, () => void>();
  vi.spyOn(process, 'on').mockImplementation((name, listener) => {
    signals.set(name, listener as () => void);
    return process;
  });
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  const close = vi.fn(async () => undefined);
  onShutdown(
    { log: pino({ level: 'silent' }), db: { close }, cache: { close } } as unknown as Runtime,
    stop,
  );
  return { signal: () => signals.get('SIGTERM')?.(), exit, close };
}

it('closes the connections once, and lets the process end by itself', async () => {
  const stop = vi.fn(async () => undefined);
  const { signal, exit, close } = listen(stop);
  signal();
  signal();
  await vi.waitFor(() => {
    expect(close).toHaveBeenCalledTimes(2);
  });
  expect(stop).toHaveBeenCalledOnce();
  expect(exit).not.toHaveBeenCalled();
});

it('ends the process when stopping fails, so that Docker starts it again', async () => {
  const { signal, exit } = listen(() => Promise.reject(new Error('Connection is closed.')));
  signal();
  await vi.waitFor(() => {
    expect(exit).toHaveBeenCalledWith(1);
  });
});

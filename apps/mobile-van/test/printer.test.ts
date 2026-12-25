import { expect, it } from 'vitest';
import { overBle, overSerial } from '../src/print/transport.js';
import type { BleDevice, SerialPort } from '../src/print/web-devices.js';

const ticket = Uint8Array.from({ length: 10_000 }, (_, i) => i % 251);

/** A BLE printer that keeps what it gets, on a link the test can cut. */
function blePrinter(canSkipAnswer: boolean, writable = true) {
  const got: Uint8Array[] = [];
  const state = { connects: 0, connected: false };
  const write = async (part: Uint8Array) => {
    if (!state.connected) throw new Error('GATT server is disconnected');
    got.push(part);
  };
  const channel = {
    properties: { write: writable, writeWithoutResponse: writable && canSkipAnswer },
    writeValueWithResponse: write,
    writeValueWithoutResponse: canSkipAnswer ? write : () => Promise.reject(new Error('no')),
  };
  const readOnly = { ...channel, properties: { write: false, writeWithoutResponse: false } };
  const server = {
    get connected() {
      return state.connected;
    },
    async connect() {
      state.connects += 1;
      state.connected = true;
      return server;
    },
    getPrimaryServices: async () => [
      { getCharacteristics: async () => [readOnly] },
      { getCharacteristics: async () => [readOnly, channel] },
    ],
  };
  return { got, state, device: { name: 'MTP-3', gatt: server } as unknown as BleDevice };
}
const joined = (parts: readonly Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

it.each([true, false])('sends a ticket whole and in small packets (fast: %s)', async (fast) => {
  const printer = blePrinter(fast);
  let pauses = 0;
  await overBle(printer.device, async () => (pauses += 1)).send(ticket);
  expect(joined(printer.got)).toEqual(ticket);
  expect(Math.max(...printer.got.map((p) => p.length))).toBeLessThanOrEqual(180);
  expect(pauses).toBe(2);
});

it('connects again when the printer slept between two tickets', async () => {
  const printer = blePrinter(true);
  const over = overBle(printer.device, async () => undefined);
  await over.send(ticket);
  await over.send(ticket);
  expect(printer.state.connects).toBe(1);
  printer.state.connected = false;
  await over.send(ticket);
  expect(printer.state.connects).toBe(2);
  expect(joined(printer.got)).toHaveLength(30_000);
});

it('says so when the device is no printer', async () => {
  await expect(overBle(blePrinter(true, false).device).send(ticket)).rejects.toThrow('not print');
});

it('opens a serial printer once and frees it after each ticket, also after a failure', async () => {
  const got: Uint8Array[] = [];
  let opens = 0;
  let fails = false;
  const stream = new WritableStream<Uint8Array>({
    write(part) {
      got.push(part);
    },
  });
  const port = {
    writable: null as unknown,
    async open() {
      opens += 1;
      port.writable = {
        getWriter() {
          const writer = stream.getWriter();
          return {
            write: (part: Uint8Array) =>
              fails ? Promise.reject(new Error('paper')) : writer.write(part),
            releaseLock: () => {
              writer.releaseLock();
            },
          };
        },
      };
    },
  };
  const printer = overSerial(port as unknown as SerialPort);
  await printer.send(ticket);
  fails = true;
  await expect(printer.send(ticket)).rejects.toThrow('paper');
  fails = false;
  await printer.send(ticket);
  expect(opens).toBe(1);
  expect(joined(got)).toHaveLength(20_000);
});

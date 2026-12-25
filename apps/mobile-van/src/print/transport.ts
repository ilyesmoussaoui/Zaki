import {
  bluetooth,
  serial,
  type BleCharacteristic,
  type BleDevice,
  type SerialPort,
} from './web-devices.js';

/** How a phone reaches a ticket printer. */
export type PrinterKind =
  /** Classic Bluetooth, which most 58 and 80 mm printers speak. */
  | 'SERIAL'
  /** Bluetooth Low Energy. */
  | 'BLE'
  /** The phone's own print dialog. Always there. */
  | 'SYSTEM';

export interface Printer {
  readonly name: string;
  send(bytes: Uint8Array): Promise<void>;
}

/** Serial Port Profile. */
const SPP = '00001101-0000-1000-8000-00805f9b34fb';
/** Services under which ticket printers offer their writable channel. */
const BLE_SERVICES = [
  0x18f0,
  0xff00,
  0xffe0,
  0xfee7,
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
] as const;
/** Fits the smallest packet a phone and a printer agree on without asking for more. */
const BLE_CHUNK = 180;
/** A pause that lets the motor keep up: a slow printer drops what its small buffer cannot hold. */
const BLE_PAUSE_EVERY = 4_096;
const BLE_PAUSE_MS = 60;

export const available = (): Record<PrinterKind, boolean> => ({
  SERIAL: serial() !== null,
  BLE: bluetooth() !== null,
  SYSTEM: true,
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function overSerial(port: SerialPort): Printer {
  return {
    name: 'Bluetooth',
    async send(bytes) {
      if (!port.writable) await port.open({ baudRate: 115_200 });
      const { writable } = port;
      if (!writable) throw new Error('The printer refused the connection');
      const writer = writable.getWriter();
      try {
        await writer.write(new Uint8Array(bytes));
      } finally {
        writer.releaseLock();
      }
    },
  };
}

export function overBle(
  device: BleDevice,
  pause: (ms: number) => Promise<unknown> = wait,
): Printer {
  let channel: BleCharacteristic | null = null;
  const connect = async (): Promise<BleCharacteristic> => {
    if (channel && device.gatt?.connected) return channel;
    const server = await device.gatt?.connect();
    for (const service of (await server?.getPrimaryServices()) ?? []) {
      const found = (await service.getCharacteristics()).find(
        (c) => c.properties.writeWithoutResponse || c.properties.write,
      );
      if (found) return (channel = found);
    }
    throw new Error('This device does not print');
  };
  return {
    name: device.name ?? 'Bluetooth',
    async send(bytes) {
      const to = await connect();
      let sent = 0;
      for (let at = 0; at < bytes.length; at += BLE_CHUNK) {
        const part = new Uint8Array(bytes.slice(at, at + BLE_CHUNK));
        if (to.properties.writeWithoutResponse) await to.writeValueWithoutResponse(part);
        else await to.writeValueWithResponse(part);
        sent += part.length;
        if (sent >= BLE_PAUSE_EVERY) {
          sent = 0;
          await pause(BLE_PAUSE_MS);
        }
      }
    },
  };
}

/** Opens the phone's list of devices. It must run from a tap. */
export async function choosePrinter(kind: 'SERIAL' | 'BLE'): Promise<Printer> {
  if (kind === 'SERIAL') {
    const port = await serial()?.requestPort({
      filters: [{ bluetoothServiceClassId: SPP }],
      allowedBluetoothServiceClassIds: [SPP],
    });
    if (!port) throw new Error('No serial support');
    return overSerial(port);
  }
  const device = await bluetooth()?.requestDevice({
    acceptAllDevices: true,
    optionalServices: BLE_SERVICES,
  });
  if (!device) throw new Error('No Bluetooth support');
  return overBle(device);
}

/** The printer allowed earlier, without asking again. Null when the phone forgot it. */
export async function knownPrinter(kind: 'SERIAL' | 'BLE', name: string): Promise<Printer | null> {
  if (kind === 'SERIAL') {
    const [port] = (await serial()?.getPorts()) ?? [];
    return port ? overSerial(port) : null;
  }
  const known = (await bluetooth()?.getDevices?.()) ?? [];
  const device = known.find((d) => d.name === name) ?? known[0];
  return device ? overBle(device) : null;
}

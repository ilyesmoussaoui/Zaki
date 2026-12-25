/**
 * The parts of Web Bluetooth and Web Serial that a printer needs. TypeScript does not ship them,
 * because not every browser has them.
 */
export interface BleCharacteristic {
  readonly properties: { readonly write: boolean; readonly writeWithoutResponse: boolean };
  writeValueWithResponse(value: Uint8Array<ArrayBuffer>): Promise<void>;
  writeValueWithoutResponse(value: Uint8Array<ArrayBuffer>): Promise<void>;
}
interface BleService {
  getCharacteristics(): Promise<BleCharacteristic[]>;
}
export interface BleServer {
  readonly connected: boolean;
  connect(): Promise<BleServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<BleService[]>;
}
export interface BleDevice {
  readonly id: string;
  readonly name?: string;
  readonly gatt?: BleServer;
}
interface Bluetooth {
  requestDevice(options: {
    readonly acceptAllDevices: true;
    readonly optionalServices: readonly (string | number)[];
  }): Promise<BleDevice>;
  getDevices?(): Promise<BleDevice[]>;
}
export interface SerialPort {
  readonly writable: WritableStream<Uint8Array<ArrayBuffer>> | null;
  open(options: { readonly baudRate: number }): Promise<void>;
  close(): Promise<void>;
}
interface Serial {
  requestPort(options: {
    readonly filters: readonly { readonly bluetoothServiceClassId: string }[];
    readonly allowedBluetoothServiceClassIds: readonly string[];
  }): Promise<SerialPort>;
  getPorts(): Promise<SerialPort[]>;
}

const devices = navigator as Navigator & {
  readonly bluetooth?: Bluetooth;
  readonly serial?: Serial;
};
export const bluetooth = (): Bluetooth | null => devices.bluetooth ?? null;
export const serial = (): Serial | null => devices.serial ?? null;

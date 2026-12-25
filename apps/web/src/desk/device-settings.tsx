import {
  Button,
  CheckField,
  Facts,
  Notice,
  Section,
  SelectField,
  TextField,
  useToast,
} from '@zaki/ui';
import { useEffect, useState } from 'react';
import { useT } from '../server/messages.js';
import {
  desktop,
  DeskError,
  type About,
  type Devices,
  type SerialPort,
  type SystemPrinter,
  type TicketPrinter,
} from './desktop.js';
import { testTicket } from './test-ticket.js';

const NONE = 'none';
const NETWORK = 'network';
/** Nearly every network ticket printer listens there. */
const USUAL_PORT = 9100;
const SPEEDS = [9600, 19200, 38400, 57600, 115200] as const;

interface Found {
  readonly about: About;
  readonly printers: readonly SystemPrinter[];
  readonly ports: readonly SerialPort[];
}

/** The printers and the scanner of this computer. Each choice is kept at once. */
export function DeviceSettings() {
  const t = useT();
  const toast = useToast();
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isTesting, setTesting] = useState(false);

  const attempt = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (refusal) {
      setError(refusal instanceof DeskError ? refusal.code : 'desktop.failed');
    }
  };
  useEffect(() => {
    void attempt(async () => {
      const [about, printers, ports] = await Promise.all([
        desktop.about(),
        desktop.printers(),
        desktop.serialPorts(),
      ]);
      setFound({ about, printers, ports });
    });
  }, []);

  const refusal = error && <Notice tone="bad">{t(t.has(error) ? error : 'desktop.failed')}</Notice>;
  if (!found) return refusal;

  const { about, printers, ports } = found;
  const { devices } = about;
  const save = (change: Partial<Devices>) => {
    const next = { ...devices, ...change };
    setFound({ ...found, about: { ...about, devices: next } });
    void attempt(() => desktop.saveDevices(next));
  };
  const ticket = devices.ticketPrinter;
  const chooseTicket = (choice: string) => {
    const same = { paper: ticket?.paper ?? 'THERMAL_80', drawer: ticket?.drawer ?? false } as const;
    if (choice === NONE) save({ ticketPrinter: null });
    else if (choice === NETWORK) {
      save({ ticketPrinter: { kind: 'network', host: '', port: USUAL_PORT, ...same } });
    } else save({ ticketPrinter: { kind: 'system', name: choice.slice(2), ...same } });
  };
  const changeTicket = (change: Partial<TicketPrinter>) => {
    if (ticket) save({ ticketPrinter: { ...ticket, ...change } as TicketPrinter });
  };
  const { scanner } = devices;
  const chosenTicket = !ticket ? NONE : ticket.kind === 'network' ? NETWORK : `p:${ticket.name}`;
  const names = printers.map(({ name }) => ({ value: `p:${name}`, label: name }));

  return (
    <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] gap-x-12">
      <Section title={t('desk.printers')} hint={t('desk.printersHint')}>
        <div className="grid gap-4 pt-4">
          {refusal}
          <SelectField
            label={t('desk.page')}
            value={devices.pagePrinter === null ? NONE : `p:${devices.pagePrinter}`}
            options={[{ value: NONE, label: t('desk.pageDefault') }, ...names]}
            onChange={(choice) => {
              save({ pagePrinter: choice === NONE ? null : choice.slice(2) });
            }}
          />
          <SelectField
            label={t('desk.ticket')}
            value={chosenTicket}
            options={[
              { value: NONE, label: t('desk.noTicket') },
              ...names,
              { value: NETWORK, label: t('desk.network') },
            ]}
            onChange={chooseTicket}
          />
          {ticket?.kind === 'network' && (
            <div className="grid grid-cols-[1fr_110px] gap-4">
              <TextField
                code
                label={t('desk.host')}
                placeholder="192.168.1.50"
                value={ticket.host}
                onChange={(event) => {
                  changeTicket({ host: event.target.value.trim() });
                }}
              />
              <TextField
                code
                inputMode="numeric"
                label={t('desk.port')}
                value={String(ticket.port)}
                onChange={(event) => {
                  const port = Number(event.target.value.replace(/\D/g, '').slice(0, 5));
                  if (port <= 65535) changeTicket({ port });
                }}
              />
            </div>
          )}
          {ticket && (
            <>
              <SelectField
                label={t('desk.paper')}
                value={ticket.paper}
                options={[
                  { value: 'THERMAL_80', label: t('desk.THERMAL_80') },
                  { value: 'THERMAL_58', label: t('desk.THERMAL_58') },
                ]}
                onChange={(paper) => {
                  changeTicket({ paper });
                }}
              />
              <CheckField
                label={t('desk.drawer')}
                checked={ticket.drawer}
                onChange={(drawer) => {
                  changeTicket({ drawer });
                }}
              />
              <Button
                className="justify-self-start"
                busy={isTesting}
                disabled={ticket.kind === 'network' && ticket.host === ''}
                onClick={() => {
                  setTesting(true);
                  void attempt(async () => {
                    await desktop.printTicket(await testTicket(ticket.paper));
                    toast(t('desk.testSent'));
                  }).finally(() => {
                    setTesting(false);
                  });
                }}
              >
                {t('desk.testTicket')}
              </Button>
            </>
          )}
        </div>
      </Section>
      <Section title={t('desk.connection')}>
        <div className="grid gap-4 pt-4">
          <SelectField
            label={t('desk.scannerKind')}
            value={scanner.kind === 'serial' ? `s:${scanner.port}` : scanner.kind}
            options={[
              { value: 'automatic', label: t('desk.automatic') },
              ...ports.map(({ name, device }) => ({
                value: `s:${name}`,
                label: t('desk.serial', { name: device ? `${name}, ${device}` : name }),
              })),
              // Chosen earlier and unplugged now: still shown, or the choice would look lost.
              ...(scanner.kind === 'serial' && ports.every(({ name }) => name !== scanner.port)
                ? [{ value: `s:${scanner.port}`, label: t('desk.serial', { name: scanner.port }) }]
                : []),
            ]}
            onChange={(choice) => {
              save({
                scanner:
                  choice === 'automatic'
                    ? { kind: 'automatic' }
                    : { kind: 'serial', port: choice.slice(2), baud: 9600 },
              });
            }}
          />
          {scanner.kind === 'serial' && (
            <SelectField
              label={t('desk.speed')}
              value={String(scanner.baud)}
              options={SPEEDS.map((speed) => ({ value: String(speed), label: String(speed) }))}
              onChange={(baud) => {
                save({ scanner: { ...scanner, baud: Number(baud) } });
              }}
            />
          )}
          <Facts
            items={[
              {
                label: t('desk.server'),
                value: <bdi dir="ltr">{about.server.replace('https://', '')}</bdi>,
              },
              { label: t('desk.version'), value: about.version },
            ]}
          />
          <div className="grid justify-items-start gap-2">
            <Button
              onClick={() => {
                void attempt(desktop.forgetServer);
              }}
            >
              {t('desk.change')}
            </Button>
            <p className="text-label text-ink2">{t('desk.changeHint')}</p>
          </div>
        </div>
      </Section>
    </div>
  );
}

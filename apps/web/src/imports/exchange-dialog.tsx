import { Amount, AmountField, Button, Dialog, ErrorNotice, Line, useToast } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useState } from 'react';
import { useAction } from '../api.js';
import { compare, isPositive, negate, typing } from '../decimal.js';
import { useKeepFile, type ImportFile, type ImportInvoice } from './files.js';
import { useT } from './messages.js';

/** The bank did not pay at the rate of the invoice. The rest is a gain, the excess a loss. */
export function ExchangeDialog({
  file,
  invoice,
  onClose,
}: {
  file: ImportFile;
  invoice: ImportInvoice;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const keep = useKeepFile();
  const { remaining = '0', unallocated = '0' } = invoice.payment ?? {};
  const isGain = isPositive(remaining);
  const [typed, setTyped] = useState(() => typing(unallocated));
  const [loss, setLoss] = useState<string | null>(unallocated);
  const settle = useAction(api.importFiles.settleExchange, {
    onDone: (answer) => {
      keep(answer, 'debts');
      toast(t('exchange.done'));
      onClose();
    },
  });
  const fits = loss !== null && isPositive(loss) && compare(loss, unallocated) <= 0;
  return (
    <Dialog
      title={t(isGain ? 'exchange.gain' : 'exchange.loss')}
      onClose={onClose}
      onSubmit={() => {
        if (!isGain && !fits) return;
        settle.mutate({
          params: { id: file.id, partId: invoice.id },
          body: { version: file.version, amount: isGain ? negate(remaining) : (loss ?? '0') },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={settle.isPending}>
            {t('exchange.confirm')}
          </Button>
        </>
      }
    >
      {settle.error && <ErrorNotice error={settle.error} />}
      <Line label={t('exchange.recorded')}>
        <Amount value={invoice.amountDzd} />
      </Line>
      {isGain ? (
        <>
          <Line label={t('exchange.left')} strong ruled>
            <Amount value={remaining} />
          </Line>
          <p className="mt-3 text-ink2">{t('exchange.gainText')}</p>
        </>
      ) : (
        <>
          <Line label={t('exchange.over')}>
            <Amount value={unallocated} />
          </Line>
          <p className="my-3 text-ink2">{t('exchange.lossText')}</p>
          <AmountField
            autoFocus
            label={t('exchange.amount')}
            value={typed}
            error={fits ? undefined : t('exchange.tooMuch')}
            onChange={(text, wire) => {
              setTyped(text);
              setLoss(wire);
            }}
          />
        </>
      )}
    </Dialog>
  );
}

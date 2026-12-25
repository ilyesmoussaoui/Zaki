import { api } from '@zaki/contracts';
import { AmountField, Button, Dialog, ErrorNotice } from '@zaki/ui';
import { parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useAction } from '../api.js';
import { typing } from '../decimal.js';
import { useT } from './messages.js';
import type { G50Return } from './types.js';

export type TypedLine = 'OTHER_MANUAL' | 'CREDIT_BROUGHT_FORWARD';

/** The two figures of a return that no document in Zaki can tell. */
export function TypedAmountDialog({
  detail,
  line,
  onClose,
}: {
  detail: G50Return;
  line: TypedLine;
  onClose: () => void;
}) {
  const t = useT();
  const before = detail.lines.find((item) => item.key === line)?.amount ?? '0';
  const [typed, setTyped] = useState(typing(before));
  const [tried, setTried] = useState(false);
  const wire = typed.trim() === '' ? '0' : parseDecimalInput(typed);
  const valid = wire !== null && /^\d{1,14}(\.\d{1,2})?$/.test(wire);
  const adjust = useAction(api.g50.adjust, {
    refresh: [api.g50.get, api.g50.year],
    onDone: onClose,
  });
  return (
    <Dialog
      title={t(`typed.${line}`)}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!valid) return;
        adjust.mutate({
          params: { month: detail.month },
          body: {
            version: detail.version,
            ...(line === 'OTHER_MANUAL' ? { other: wire } : { creditBroughtForward: wire }),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={adjust.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {adjust.error && <ErrorNotice error={adjust.error} />}
      <AmountField
        autoFocus
        label={t('g50.amount')}
        hint={t(`typed.${line}.hint`)}
        value={typed}
        error={tried && !valid ? t('typed.invalid') : undefined}
        onChange={setTyped}
      />
    </Dialog>
  );
}

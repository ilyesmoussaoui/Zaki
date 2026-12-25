import type { LegalRuleset } from '@zaki/fiscal-engine';
import { D, toAmount, type Amount } from '@zaki/fiscal-engine';
import { algiersDate, formatAmount, parseDecimalInput } from '@zaki/i18n';
import { DateField, TextField } from '@zaki/ui';
import { useMemo, useState } from 'react';
import { useVan } from '../day.js';
import { splitPayment, type Payment } from '../engine/index.js';
import { useT } from '../messages.js';
import { Big, Choice, GrandTotal, MoneyInput, Sheet, Total, Totals } from '../ui/kit.js';

/** Sums a client is likely to hand over: the next round notes above the total. */
export function likelySums(total: Amount): string[] {
  const due = D(total);
  const sums = ['100', '500', '1000', '2000', '5000', '10000']
    .map((step) => due.div(step).ceil().times(step))
    .filter((s) => s.gt(due));
  return [...new Set(sums.map((s) => s.toFixed(0)))].slice(0, 3);
}

/**
 * Takes the money. It says at every moment what comes off the debt, the duty the State asks for,
 * and what to give back.
 */
export function PaySheet({
  due,
  ruleset,
  checks,
  isDebt,
  busy,
  onClose,
  onPay,
}: {
  due: Amount;
  ruleset: LegalRuleset;
  /** The company takes checks on tour. */
  checks: boolean;
  /** An old debt, not a sale: part payment is the usual case. */
  isDebt: boolean;
  busy: boolean;
  onClose: () => void;
  onPay: (payment: Payment) => void;
}) {
  const t = useT();
  const { van } = useVan();
  const [method, setMethod] = useState<'CASH' | 'CHECK'>('CASH');
  const exact = useMemo(() => {
    const { stamp } = splitPayment(
      { ruleset },
      { method: 'CASH', handedOver: '999999999' },
      toAmount(due),
    );
    return stamp.duty.plus(due);
  }, [ruleset, due]);
  const [typed, setTyped] = useState(() => (isDebt ? '' : formatAmount(exact.toFixed(2))));
  const [checkAmount, setCheckAmount] = useState(() => formatAmount(toAmount(due)));
  const [check, setCheck] = useState(() => ({
    number: '',
    bankName: '',
    dueDate: algiersDate(new Date(van.engine.now())),
  }));

  const amount = parseDecimalInput(method === 'CASH' ? typed : checkAmount);
  const payment: Payment | null =
    amount === null
      ? null
      : method === 'CASH'
        ? { method, handedOver: amount }
        : { method, amount, check };
  let split: ReturnType<typeof splitPayment> | null = null;
  try {
    split = payment && splitPayment({ ruleset }, payment, toAmount(due));
  } catch {
    split = null;
  }
  const isComplete =
    split !== null &&
    split.credited.gt(0) &&
    (method === 'CASH' || (check.number.trim() && check.bankName.trim() && check.dueDate));
  const left = split ? D(due).minus(split.credited) : D(due);

  return (
    <Sheet
      title={t('pay.title')}
      onClose={onClose}
      footer={
        <Big
          busy={busy}
          disabled={!isComplete}
          onClick={() => {
            if (payment) onPay(payment);
          }}
        >
          {t('pay.go')}
        </Big>
      }
    >
      <div className="grid gap-5 px-4 py-4">
        {checks && (
          <Choice
            label={t('pay.title')}
            value={method}
            options={[
              { value: 'CASH', label: t('pay.CASH') },
              { value: 'CHECK', label: t('pay.CHECK') },
            ]}
            onChange={setMethod}
          />
        )}
        {method === 'CASH' ? (
          <>
            <MoneyInput label={t('pay.handed')} value={typed} onChange={setTyped} />
            <div className="-mt-2 grid grid-cols-2 gap-2">
              <Preset
                label={t('pay.exact')}
                onClick={() => {
                  setTyped(formatAmount(exact.toFixed(2)));
                }}
              />
              {likelySums(exact).map((s) => (
                <Preset
                  key={s}
                  label={formatAmount(s)}
                  onClick={() => {
                    setTyped(formatAmount(s));
                  }}
                />
              ))}
            </div>
          </>
        ) : (
          <>
            <MoneyInput
              label={t('pay.checkAmount')}
              value={checkAmount}
              onChange={setCheckAmount}
            />
            <TextField
              label={t('pay.checkNumber')}
              code
              inputMode="numeric"
              value={check.number}
              onChange={(event) => {
                setCheck({ ...check, number: event.target.value });
              }}
            />
            <TextField
              label={t('pay.checkBank')}
              value={check.bankName}
              onChange={(event) => {
                setCheck({ ...check, bankName: event.target.value });
              }}
            />
            <DateField
              label={t('pay.checkDate')}
              value={check.dueDate}
              onChange={(dueDate) => {
                setCheck({ ...check, dueDate });
              }}
            />
          </>
        )}
      </div>
      <Totals>
        <Total label={t('pay.credited')} value={(split?.credited ?? D('0')).toFixed(2)} />
        {method === 'CASH' && (
          <Total label={t('sale.stamp')} value={(split?.stamp.duty ?? D('0')).toFixed(2)} />
        )}
        {left.gt(0) ? (
          <GrandTotal label={t(isDebt ? 'sale.leftToPay' : 'pay.left')} value={left.toFixed(2)} />
        ) : (
          <GrandTotal label={t('pay.change')} value={(split?.change ?? D('0')).toFixed(2)} />
        )}
      </Totals>
    </Sheet>
  );
}

const Preset = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    className="figure min-h-(--touch) rounded-paper border border-ink3 px-3 text-[16px] font-semibold active:bg-carbon-wash"
    onClick={onClick}
  >
    {label}
  </button>
);

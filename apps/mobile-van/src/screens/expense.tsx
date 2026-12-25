import { D } from '@zaki/fiscal-engine';
import { formatAmount, parseDecimalInput } from '@zaki/i18n';
import { TextField, useToast } from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useVan } from '../day.js';
import { spend } from '../engine/index.js';
import { useT } from '../messages.js';
import { useAct, useName } from '../ui/helpers.js';
import { Big, Choice, MoneyInput, Screen } from '../ui/kit.js';

export function ExpenseScreen() {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const toast = useToast();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const [categoryId, setCategory] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [label, setLabel] = useState('');
  const amount = parseDecimalInput(typed);
  return (
    <Screen
      title={t('expense.title')}
      below={t('expense.inDrawer', { amount: formatAmount(day.state?.cash.balance ?? '0') })}
      back="/"
      footer={
        <Big
          busy={busy}
          disabled={categoryId === null || amount === null || D(amount).lte(0)}
          onClick={() =>
            void run(
              () =>
                spend(van.engine, { categoryId: categoryId ?? '', amount: amount ?? '', label }),
              () => {
                toast(t('expense.done'));
                go('/');
              },
            )
          }
        >
          {t('expense.go')}
        </Big>
      }
    >
      <div className="grid gap-6 p-4">
        <div>
          <p className="mb-2 font-semibold">{t('expense.what')}</p>
          <Choice
            label={t('expense.what')}
            value={categoryId}
            options={(day.sections.expenseCategories ?? []).map((c) => ({
              value: c.id,
              label: name(c.nameFr, c.nameAr),
            }))}
            onChange={setCategory}
          />
        </div>
        <MoneyInput label={t('expense.amount')} value={typed} onChange={setTyped} />
        <TextField
          label={t('expense.note')}
          optional
          value={label}
          maxLength={160}
          onChange={(event) => {
            setLabel(event.target.value);
          }}
        />
      </div>
    </Screen>
  );
}

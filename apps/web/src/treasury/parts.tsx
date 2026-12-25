import {
  AmountField,
  Button,
  CheckField,
  cx,
  DateField,
  GoLink,
  SelectField,
  TextField,
} from '@zaki/ui';
import type { api, BodyOf } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { useId } from 'react';
import { isPositive } from '../decimal.js';
import { useNames } from '../shared/names.js';
import type { Method, Place, Places } from '../shared/places.js';
import { useT } from './messages.js';
import { CASHBOXES } from './paths.js';

/** One way of paying, inside a payment that may be split over several. */

export const METHODS = [
  'CASH',
  'CHECK',
  'BANK_TRANSFER',
  'CARD',
  'CASH_BANK_DEPOSIT',
  'DRAFT',
] as const satisfies readonly Method[];

export interface PartDraft {
  readonly key: string;
  readonly mode: Method;
  readonly placeId: string;
  readonly amount: string;
  /** Cash: the sum put down already holds the stamp duty. */
  readonly inclusive: boolean;
  readonly reference: string;
  readonly bankName: string;
  readonly dueDate: string;
}
export const newPart = (mode: Method = 'CASH'): PartDraft => ({
  key: crypto.randomUUID(),
  mode,
  placeId: '',
  amount: '',
  inclusive: false,
  reference: '',
  bankName: '',
  dueDate: '',
});

type Part = BodyOf<typeof api.payments.receive>['parts'][number];
export type PartErrors = Partial<Record<'amount' | 'reference' | 'bankName' | 'dueDate', string>>;

const isPaper = (mode: Method) => mode === 'CHECK' || mode === 'DRAFT';
export const placeOf = (draft: PartDraft, places: readonly Place[]): Place | undefined =>
  places.find(({ id }) => id === draft.placeId) ?? places[0];

/** What the server must know, or the fields that are still missing. */
export function partBody(
  draft: PartDraft,
  {
    place,
    follows,
    incoming,
    today,
    amount = parseDecimalInput(draft.amount),
  }: {
    place: Place | undefined;
    /** The company follows its cheques until the bank pays them. */
    follows: boolean;
    incoming: boolean;
    today: string;
    amount?: string | null;
  },
): { part: Part } | { missing: readonly (keyof PartErrors)[] } {
  const reference = draft.reference.trim();
  const own = place && !place.drawer;
  // Our own cheque is drawn on our own bank.
  const bankName = incoming ? draft.bankName.trim() : (place?.name ?? '');
  const followed = isPaper(draft.mode) && (incoming ? place?.drawer === true : follows);
  const dueDate = draft.dueDate || today;
  const missing: (keyof PartErrors)[] = [
    ...(amount === null || !isPositive(amount) ? (['amount'] as const) : []),
    ...(draft.mode !== 'CASH' && reference === '' ? (['reference'] as const) : []),
    ...(followed && bankName.length < 2 ? (['bankName'] as const) : []),
    ...(followed && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? (['dueDate'] as const) : []),
  ];
  if (missing.length > 0 || amount === null) return { missing };
  return {
    part: {
      mode: draft.mode,
      ...(draft.mode === 'CASH' && incoming && draft.inclusive ? { tendered: amount } : { amount }),
      ...(own ? { accountId: place.id } : {}),
      ...(draft.mode === 'CASH' ? {} : { reference }),
      ...(followed
        ? { instrument: { bankName, issuedOn: dueDate < today ? dueDate : today, dueDate } }
        : {}),
    },
  };
}

/** No drawer or bank takes this kind of money yet: say so, and lead there. */
export function NoPlace() {
  const t = useT();
  return (
    <p className="text-stamp">
      {t('part.noPlace')} <GoLink href={CASHBOXES}>{t('account.title')}</GoLink>
    </p>
  );
}

export function PartFields({
  draft,
  onChange,
  places,
  incoming,
  errors,
  amountHint,
  fixedAmount = false,
  onRemove,
}: {
  draft: PartDraft;
  onChange: (change: Partial<PartDraft>) => void;
  places: Places;
  incoming: boolean;
  errors: PartErrors;
  amountHint?: string | undefined;
  /** The amount was settled elsewhere. */
  fixedAmount?: boolean;
  onRemove?: (() => void) | undefined;
}) {
  const t = useT();
  const name = useNames();
  const group = useId();
  const choices = places.placesFor(draft.mode, { incoming });
  const place = placeOf(draft, choices);
  const followed = isPaper(draft.mode) && (incoming ? place?.drawer : places.followsCheques);
  return (
    <fieldset className="grid gap-2.5 border-t border-ink pt-3 first:border-0 first:pt-0">
      <legend className="sr-only">{t('method.label')}</legend>
      <div
        role="radiogroup"
        aria-label={t('method.label')}
        className="grid grid-cols-3 border-s border-t border-ink3"
      >
        {METHODS.map((mode) => (
          <label
            key={mode}
            className={cx(
              'flex h-8 cursor-pointer items-center justify-center border-e border-b border-ink3 px-1 text-center text-[13px] leading-none has-focus-visible:outline-2 has-focus-visible:-outline-offset-4 has-focus-visible:outline-carbon',
              mode === draft.mode
                ? 'bg-ink font-semibold text-sheet has-focus-visible:outline-bl'
                : 'hover:bg-well',
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={group}
              checked={mode === draft.mode}
              onChange={() => {
                onChange({ mode, placeId: '' });
              }}
            />
            {t(`method.${mode}`)}
          </label>
        ))}
      </div>
      {!fixedAmount && (
        <AmountField
          label={t(draft.inclusive && draft.mode === 'CASH' ? 'part.tendered' : 'column.amount')}
          value={draft.amount}
          placeholder={amountHint}
          error={errors.amount}
          onChange={(amount) => {
            onChange({ amount });
          }}
        />
      )}
      {draft.mode === 'CASH' && incoming && (
        <CheckField
          label={t('part.inclusive')}
          checked={draft.inclusive}
          onChange={(inclusive) => {
            onChange({ inclusive });
          }}
        />
      )}
      {places.ready && choices.length === 0 ? (
        <NoPlace />
      ) : (
        choices.length > 1 && (
          <SelectField
            label={t(incoming ? 'part.into' : 'part.from')}
            value={place?.id ?? ''}
            options={choices.map((item) => ({
              value: item.id,
              label: name(item.name, item.nameAr),
            }))}
            onChange={(placeId) => {
              onChange({ placeId });
            }}
          />
        )
      )}
      {draft.mode !== 'CASH' && (
        <div className={cx('grid gap-2.5', followed && 'grid-cols-2')}>
          <TextField
            label={t(
              draft.mode === 'CHECK'
                ? 'part.checkNumber'
                : draft.mode === 'DRAFT'
                  ? 'part.draftNumber'
                  : 'column.reference',
            )}
            code
            autoComplete="off"
            maxLength={120}
            value={draft.reference}
            error={errors.reference}
            onChange={(event) => {
              onChange({ reference: event.target.value });
            }}
          />
          {followed && (
            <DateField
              label={t('part.due')}
              value={draft.dueDate}
              error={errors.dueDate}
              onChange={(dueDate) => {
                onChange({ dueDate });
              }}
            />
          )}
          {followed && incoming && (
            <TextField
              className="col-span-2"
              label={t('part.bank')}
              maxLength={120}
              value={draft.bankName}
              error={errors.bankName}
              onChange={(event) => {
                onChange({ bankName: event.target.value });
              }}
            />
          )}
        </div>
      )}
      {onRemove && (
        <Button variant="quiet" className="justify-self-start text-[13px]" onClick={onRemove}>
          {t('part.remove')}
        </Button>
      )}
    </fieldset>
  );
}

import {
  Button,
  DateField,
  DateText,
  Dialog,
  ErrorNotice,
  Figure,
  Notice,
  TextAreaField,
  TextField,
} from '@zaki/ui';
import { algiersDate } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';
import { useT } from './messages.js';

export interface Deposit {
  filedOn: string;
  reference: string;
  gapExplanation?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What the tax portal answered. Zaki sends nothing itself, and from here nothing changes. */
export function FilingDialog({
  title,
  needsExplanation = false,
  busy,
  error,
  onFile,
  onClose,
}: {
  title: ReactNode;
  /** The figures disagree with the returns, so the law expects a reason. */
  needsExplanation?: boolean;
  busy: boolean;
  error: unknown;
  onFile: (deposit: Deposit) => void;
  onClose: () => void;
}) {
  const t = useT();
  const today = algiersDate(new Date());
  const [filedOn, setFiledOn] = useState(today);
  const [reference, setReference] = useState('');
  const [explanation, setExplanation] = useState('');
  const [tried, setTried] = useState(false);
  const goodDay = DAY.test(filedOn) && filedOn <= today;
  const goodReference = reference.trim().length > 0;
  const goodExplanation = !needsExplanation || explanation.trim().length >= 5;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!goodDay || !goodReference || !goodExplanation) return;
        onFile({
          filedOn,
          reference: reference.trim(),
          ...(needsExplanation ? { gapExplanation: explanation.trim() } : {}),
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {t('filing.save')}
          </Button>
        </>
      }
    >
      {error != null && <ErrorNotice error={error} />}
      <Notice tone="warn">{t('filing.final')}</Notice>
      <DateField
        label={t('filing.filedOn')}
        value={filedOn}
        error={tried && !goodDay ? t('filing.badDay') : undefined}
        onChange={setFiledOn}
      />
      <TextField
        code
        autoFocus
        label={t('filing.reference')}
        hint={t('filing.referenceHint')}
        maxLength={120}
        value={reference}
        error={tried && !goodReference ? t('field.required') : undefined}
        onChange={(event) => {
          setReference(event.target.value);
        }}
      />
      {needsExplanation && (
        <TextAreaField
          label={t('filing.gap')}
          hint={t('filing.gapHint')}
          maxLength={2000}
          value={explanation}
          error={tried && !goodExplanation ? t('field.tooShort', { min: 5 }) : undefined}
          onChange={(event) => {
            setExplanation(event.target.value);
          }}
        />
      )}
    </Dialog>
  );
}

/** The receipt of a filed return, and its place in the hash chain. */
export function FiledFacts({
  filedOn,
  reference,
  revision,
  proof,
}: {
  filedOn: string | null;
  reference: string | null;
  revision: number;
  proof?: { sequenceNo: string; recordHash: string } | null;
}) {
  const t = useT();
  const line = (label: string, value: ReactNode) => (
    <div className="flex items-baseline justify-between gap-3 py-[3px]">
      <dt className="text-ink2">{label}</dt>
      <dd className="min-w-0 truncate text-end font-medium">{value}</dd>
    </div>
  );
  return (
    <dl>
      {filedOn && line(t('filing.filedOn'), <DateText value={filedOn} />)}
      {reference && line(t('filing.reference'), <Figure>{reference}</Figure>)}
      {revision > 0 && line(t('filing.revision'), <Figure>{revision}</Figure>)}
      {proof && (
        <div className="mt-1.5 border-t border-rule2 pt-2">
          <dt className="text-ink2">{t('filing.proof', { number: proof.sequenceNo })}</dt>
          <dd>
            <Figure className="text-label break-all whitespace-normal!">{proof.recordHash}</Figure>
          </dd>
        </div>
      )}
    </dl>
  );
}

import {
  Button,
  CheckField,
  Dialog,
  ErrorNotice,
  Segmented,
  useLocale,
  useProblemText,
  useToast,
} from '@zaki/ui';
import type { api, Paper } from '@zaki/contracts';
import { useState } from 'react';
import { printDocument } from '../desk/print.js';
import {
  choiceFor,
  keepChoice,
  printsWithValidation,
  setPrintsWithValidation,
} from '../desk/print-choice.js';
import { useT } from '../messages.js';
import { useSession } from '../session.js';
import { SideAction } from '../shell/primary-action.js';

export interface Printable {
  readonly endpoint: (typeof api.prints)[keyof typeof api.prints];
  readonly id: string;
  /** The first is the usual one. */
  readonly papers: readonly [Paper, ...Paper[]];
  /** After a cash payment. */
  readonly opensDrawer?: boolean;
  /** A statement's period. */
  readonly period?: { readonly from: string; readonly to: string };
}

/** Prints at once, the way this desk last printed the same kind of paper. */
export function usePrintNow() {
  const { locale } = useLocale();
  const toast = useToast();
  const problemText = useProblemText();
  return async ({ endpoint, papers, ...job }: Printable) => {
    try {
      await printDocument(endpoint, { ...job, ...choiceFor(endpoint.id, papers, locale) });
    } catch (error) {
      toast(problemText(error), 'bad');
    }
  };
}

/** The print button of a page, next to its main action. Ctrl+P, then Enter. */
export function PrintAction({
  withValidation = false,
  ...subject
}: Printable & {
  /** Offers to print by itself after F9. */
  withValidation?: boolean;
}) {
  const t = useT();
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  if (!can(subject.endpoint)) return null;
  return (
    <>
      <SideAction
        combo="Ctrl+P"
        onRun={() => {
          setOpen(true);
        }}
      >
        {t('print.run')}
      </SideAction>
      {open && (
        <PrintDialog
          subject={subject}
          withValidation={withValidation}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function PrintDialog({
  subject: { endpoint, papers, ...job },
  withValidation,
  onClose,
}: {
  subject: Printable;
  withValidation: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const [choice, setChoice] = useState(() => choiceFor(endpoint.id, papers, locale));
  const [byItself, setByItself] = useState(printsWithValidation);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const print = async () => {
    setBusy(true);
    setError(null);
    keepChoice(endpoint.id, choice);
    if (withValidation) setPrintsWithValidation(byItself);
    try {
      await printDocument(endpoint, { ...job, ...choice });
      onClose();
    } catch (reason) {
      setError(reason);
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={t('print.run')}
      onClose={onClose}
      onSubmit={() => void print()}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" autoFocus busy={busy}>
            {t('print.run')}
          </Button>
        </>
      }
    >
      {error !== null && <ErrorNotice error={error} />}
      <div className="grid gap-4">
        {papers.length > 1 && (
          <div>
            <p className="mb-1 text-label font-medium text-ink2">{t('print.paper')}</p>
            <Segmented
              label={t('print.paper')}
              value={choice.paper}
              options={papers.map((value) => ({ value, label: t(`print.paper.${value}`) }))}
              onChange={(paper) => {
                setChoice({ ...choice, paper });
              }}
            />
          </div>
        )}
        <div>
          <p className="mb-1 text-label font-medium text-ink2">{t('print.language')}</p>
          <Segmented<'fr' | 'ar'>
            label={t('print.language')}
            value={choice.locale}
            options={[
              { value: 'fr', label: 'Français', lang: 'fr' },
              { value: 'ar', label: 'العربية', lang: 'ar' },
            ]}
            onChange={(language) => {
              setChoice({ ...choice, locale: language });
            }}
          />
        </div>
        {withValidation && (
          <CheckField
            label={t('print.withValidation')}
            hint={t('print.withValidationHint')}
            checked={byItself}
            onChange={setByItself}
          />
        )}
      </div>
    </Dialog>
  );
}

import { Amount, Button, Dialog, ErrorNotice, Notice, problemOf } from '@zaki/ui';
import { api, type BodyOf, type ResponseOf } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { call, useApi } from '../api.js';
import { useSession } from '../session.js';
import { ApprovalDialog, approvableBy } from '../shared/approval.js';
import { InView } from '../shared/in-view.js';
import { isAway, sure } from '../shared/sure.js';
import type { SalesDocument } from './documents.js';
import { useT } from './messages.js';

type ValidateBody = BodyOf<typeof api.salesDocuments.validate>;
type Answer = ResponseOf<typeof api.salesDocuments.validate>;
export type Receipt = Answer['receipts'][number];

/** Everything else that shows sales figures, to be asked again after a validation. */
const TOUCHED = [
  api.salesDocuments.list,
  api.salesDocuments.get,
  api.clients.list,
  api.clients.get,
  api.products.search,
  api.stock.levels,
  api.treasuryAccounts.list,
  api.receivables.aging,
];

interface Attempt {
  readonly id: string;
  readonly body: ValidateBody;
  readonly key: string;
  /** One for each rule that a supervisor has let pass, in the order they refused. */
  readonly approvals: readonly string[];
}

/** F9, with what can come of it: a refusal to read, or a rule that a supervisor may let pass. */
export function useValidation(onDone: (answer: Answer) => void) {
  const cache = useQueryClient();
  const [refusal, setRefusal] = useState<{ error: unknown; attempt: Attempt } | null>(null);

  const attempt = async (next: Attempt) => {
    try {
      const answer = await sure(
        api.salesDocuments.validate,
        { params: { id: next.id }, body: next.body },
        {
          idempotencyKey: next.key,
          ...(next.approvals.length > 0 ? { approval: next.approvals.join(',') } : {}),
        },
      );
      setRefusal(null);
      onDone(answer);
      cache.setQueryData(
        keyOf(api.salesDocuments.get, { params: { id: next.id } }),
        answer.document,
      );
      for (const endpoint of TOUCHED) {
        void cache.invalidateQueries({ queryKey: keyOf(endpoint) });
      }
    } catch (error) {
      setRefusal({ error, attempt: next });
    }
  };

  return {
    refusal,
    clear: () => {
      setRefusal(null);
    },
    run: (id: string, body: ValidateBody) =>
      attempt({ id, body, key: crypto.randomUUID(), approvals: [] }),
    /** The same request once more, after the server was away. */
    again: refusal && isAway(refusal.error) ? () => attempt(refusal.attempt) : undefined,
    approve: async (token: string) => {
      if (!refusal) return;
      const { attempt: before } = refusal;
      await attempt({
        ...before,
        key: crypto.randomUUID(),
        approvals: [...before.approvals, token],
      });
    },
    /** A field of this company that must be filled in first. */
    lacksCustomField:
      problemOf(refusal?.error).fields?.some(({ path }) => path.startsWith('customFields.')) ??
      false,
    /** Goods that ran out while the paper was being written. */
    shortages: new Set(
      problemOf(refusal?.error).fields?.flatMap(({ path }) =>
        path.startsWith('products.') ? [path.slice('products.'.length)] : [],
      ),
    ) as ReadonlySet<string>,
  };
}
export type Validation = ReturnType<typeof useValidation>;

/** Why the paper was refused, above its lines. */
export function RefusalNotice({ validation }: { validation: Validation }) {
  const { refusal, again } = validation;
  if (!refusal || problemOf(refusal.error).approvable) return null;
  return (
    <InView key={refusal.attempt.key}>
      <ErrorNotice
        error={refusal.error}
        {...(again
          ? {
              onRetry: () => {
                void again();
              },
            }
          : {})}
      />
    </InView>
  );
}

/** A rule that a supervisor may let pass. The next rule asks again, for itself. */
export function RefusalApproval({ validation }: { validation: Validation }) {
  const t = useT();
  const { refusal, clear, approve } = validation;
  if (!refusal || !approvableBy(refusal.error)) return null;
  const { code, params } = problemOf(refusal.error);
  return (
    <ApprovalDialog
      key={refusal.attempt.approvals.length}
      subject={{
        error: refusal.error,
        type: 'sales_document',
        id: refusal.attempt.id,
        figures: code === 'sales.credit_limit_exceeded' &&
          typeof params?.exposureAfter === 'string' &&
          typeof params.limit === 'string' && (
            <>
              {t('credit.after')} <Amount value={params.exposureAfter} unit />. {t('credit.limit')}{' '}
              <Amount value={params.limit} unit />.
            </>
          ),
      }}
      onClose={clear}
      onApproved={(token) => {
        void approve(token);
      }}
    />
  );
}

const IDENTITY = {
  legalName: 'identity.legalName',
  legalForm: 'identity.legalForm',
  activityLabel: 'identity.activityLabel',
  address: 'identity.address',
  rc: 'identity.rc',
  nif: 'identity.nif',
  nis: 'identity.nis',
} as const;
const isIdentity = (field: string): field is keyof typeof IDENTITY => field in IDENTITY;

/** The fields of the client that the law wants and that are empty, by name. */
function useMissing(clientId: string): string {
  const t = useT();
  const { can } = useSession();
  const { data } = useApi(
    api.clients.get,
    { params: { id: clientId } },
    { enabled: can(api.clients.get) },
  );
  return (data?.warnings ?? [])
    .flatMap(({ code, field }) =>
      code === 'missing' && isIdentity(field) ? [t(IDENTITY[field])] : [],
    )
    .join(t('identity.separator'));
}

/** What the server will refuse, said while there is still time to fix it. */
export function Blockers({
  blockers,
  clientId,
}: {
  blockers: SalesDocument['blockers'];
  clientId: string;
}) {
  const t = useT();
  const [first] = blockers;
  const [location, navigate] = useLocation();
  const missing = useMissing(clientId);
  if (!first) return null;
  const aboutClient = first.startsWith('CLIENT_');
  return (
    <Notice
      tone="warn"
      action={
        aboutClient && (
          <Button
            onClick={() => {
              navigate(`/clients/directory/${clientId}?back=${encodeURIComponent(location)}`);
            }}
          >
            {t('blocker.openClient')}
          </Button>
        )
      }
    >
      {blockers.map((item) => (
        <p key={item}>
          {t(`blocker.${item}`)}
          {item === 'CLIENT_IDENTITY_INCOMPLETE' && missing && <b> {missing}</b>}
        </p>
      ))}
    </Notice>
  );
}

/** Throws a draft away. It never had a number, so nothing is missing afterwards. */
export function DiscardDialog({
  current,
  onDone,
  onClose,
}: {
  /** The draft as the server last saved it. */
  current: () => Promise<Pick<SalesDocument, 'id' | 'version'>>;
  onDone: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const cache = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const discard = async () => {
    const { id, version } = await current();
    await call(api.salesDocuments.discard, { params: { id }, body: { version } });
    void cache.invalidateQueries({ queryKey: keyOf(api.salesDocuments.list) });
    cache.removeQueries({ queryKey: keyOf(api.salesDocuments.get, { params: { id } }) });
    onDone();
  };
  return (
    <Dialog
      title={t('draft.discard')}
      onClose={onClose}
      onSubmit={() => {
        setBusy(true);
        discard().catch((reason: unknown) => {
          setError(reason);
          setBusy(false);
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="danger" busy={busy}>
            {t('draft.discard')}
          </Button>
        </>
      }
    >
      {Boolean(error) && <ErrorNotice error={error} />}
      <p>{t('draft.discardText')}</p>
    </Dialog>
  );
}

import { Amount, Button, Dialog, ErrorNotice, Notice, problemOf } from '@zaki/ui';
import { api, type BodyOf, type ResponseOf } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { call } from '../api.js';
import { ApprovalDialog, approvableBy } from '../shared/approval.js';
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

const PAUSES = [600, 2000];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The server stopped answering, perhaps after it had done the work. */
const isAway = (error: unknown) => problemOf(error).code === 'server.unavailable';

async function send({ id, body, key, approvals }: Attempt): Promise<Answer> {
  for (let turn = 0; ; turn += 1) {
    try {
      return await call(
        api.salesDocuments.validate,
        { params: { id }, body },
        {
          idempotencyKey: key,
          ...(approvals.length > 0 ? { approval: approvals.join(',') } : {}),
        },
      );
    } catch (error) {
      const wait = PAUSES[turn];
      if (wait === undefined || !isAway(error)) throw error;
      // The same key: a paper that did go through is not validated twice.
      await pause(wait);
    }
  }
}

/** F9, with what can come of it: a refusal to read, or a rule that a supervisor may let pass. */
export function useValidation(onDone: (answer: Answer) => void) {
  const cache = useQueryClient();
  const [refusal, setRefusal] = useState<{ error: unknown; attempt: Attempt } | null>(null);

  const attempt = async (next: Attempt) => {
    try {
      const answer = await send(next);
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
    /** Goods that ran out while the paper was being written. */
    shortages: new Set(
      problemOf(refusal?.error).fields?.flatMap(({ path }) =>
        path.startsWith('products.') ? [path.slice('products.'.length)] : [],
      ),
    ) as ReadonlySet<string>,
  };
}
export type Validation = ReturnType<typeof useValidation>;

/** Opens the client's file and comes back to this paper when it is closed. */
function OpenClient({ id }: { id: string }) {
  const t = useT();
  const [location, navigate] = useLocation();
  return (
    <Button
      onClick={() => {
        navigate(`/clients/directory/${id}?back=${encodeURIComponent(location)}`);
      }}
    >
      {t('blocker.openClient')}
    </Button>
  );
}

const IDENTITY = [
  'legalName',
  'legalForm',
  'activityLabel',
  'address',
  'rc',
  'nif',
  'nis',
] as const;

/** Names what the law asks for and the client's file does not have. */
function IdentityGap({ fields }: { fields: readonly string[] }) {
  const t = useT();
  const names = IDENTITY.filter((field) => fields.includes(field)).map((field) =>
    t(`identity.${field}`),
  );
  if (names.length === 0) return t('blocker.CLIENT_IDENTITY_INCOMPLETE');
  return t('blocker.identity', { fields: names.join(t('identity.and')) });
}

/** Why the paper was refused, above its lines. */
export function RefusalNotice({
  validation,
  clientId,
}: {
  validation: Validation;
  clientId: string | undefined;
}) {
  const { refusal, again } = validation;
  if (!refusal) return null;
  const { approvable, code, params } = problemOf(refusal.error);
  if (approvable) return null;
  if (clientId && code === 'sales.client_identity_incomplete') {
    return (
      <Notice tone="bad" action={<OpenClient id={clientId} />}>
        <IdentityGap fields={String(params?.missing ?? '').split(',')} />
      </Notice>
    );
  }
  return (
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

/** What the server will refuse, said while there is still time to fix it. */
export function Blockers({
  blockers,
  clientId,
  missing = [],
}: {
  blockers: SalesDocument['blockers'];
  clientId: string;
  /** The fields that the client's file lacks, when it could be read. */
  missing?: readonly string[];
}) {
  const t = useT();
  const [first] = blockers;
  if (!first) return null;
  const aboutClient = first.startsWith('CLIENT_');
  return (
    <Notice tone="warn" action={aboutClient && <OpenClient id={clientId} />}>
      {blockers.map((item) => (
        <p key={item}>
          {item === 'CLIENT_IDENTITY_INCOMPLETE' ? (
            <IdentityGap fields={missing} />
          ) : (
            t(`blocker.${item}`)
          )}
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

import { Amount, Button, Dialog, ErrorNotice, Notice, problemOf } from '@zaki/ui';
import { api, type BodyOf, type ResponseOf } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { call } from '../api.js';
import { ApprovalDialog, approvableBy } from '../shared/approval.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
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
/** On a draft that came from the portal: someone reads the answer on the other side. */
export function PortalNotice({
  document,
}: {
  document: Pick<SalesDocument, 'status' | 'channel'>;
}) {
  const t = useT();
  if (document.status !== 'DRAFT' || document.channel !== 'PORTAL') return null;
  return (
    <Notice tone="info" title={t('portalOrder.sent')}>
      {t('portalOrder.answer')}
    </Notice>
  );
}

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
      <InView key={refusal.attempt.key}>
        <Notice tone="bad" action={<OpenClient id={clientId} />}>
          <IdentityGap fields={String(params?.missing ?? '').split(',')} />
        </Notice>
      </InView>
    );
  }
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
  isFromPortal,
  onDone,
  onClose,
}: {
  /** A client ordered it on the portal, and waits for an answer. */
  isFromPortal: boolean;
  /** The draft as the server last saved it. */
  current: () => Promise<Pick<SalesDocument, 'id' | 'version'>>;
  onDone: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const cache = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const discard = async (reason?: string) => {
    const { id, version } = await current();
    await call(api.salesDocuments.discard, {
      params: { id },
      body: { version, ...(reason ? { reason } : {}) },
    });
    void cache.invalidateQueries({ queryKey: keyOf(api.salesDocuments.list) });
    cache.removeQueries({ queryKey: keyOf(api.salesDocuments.get, { params: { id } }) });
    onDone();
  };
  const run = (reason?: string) => {
    setBusy(true);
    discard(reason).catch((failure: unknown) => {
      setError(failure);
      setBusy(false);
    });
  };
  if (isFromPortal) {
    return (
      <ReasonDialog
        danger
        title={t('portalOrder.refuse')}
        confirm={t('portalOrder.refuse')}
        hint={t('portalOrder.reasonHint')}
        busy={busy}
        error={error}
        onConfirm={run}
        onClose={onClose}
      />
    );
  }
  return (
    <Dialog
      title={t('draft.discard')}
      onClose={onClose}
      onSubmit={() => {
        run();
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

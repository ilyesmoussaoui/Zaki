import { ErrorNotice, LoadingLine } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApi } from '../api.js';
import { useSession } from '../session.js';
import { hrefOf, KINDS } from './documents.js';
import { PurchaseEditor } from './editor.js';
import { PurchaseList, type ListKind } from './list.js';
import { PurchaseView } from './view.js';

function PurchaseScreen({ kind }: { kind: ListKind }) {
  const [, params] = useRoute(`${KINDS[kind].path}/:id`);
  // A blank paper gets its address with its first line. It stays the same paper on screen.
  const [born, setBorn] = useState<string | null>(null);
  if (!params) return <PurchaseList kind={kind} />;
  const seat = params.id === born ? 'new' : params.id;
  return (
    <PurchaseDesk key={seat} kind={kind} id={params.id} fresh={seat === 'new'} onBorn={setBorn} />
  );
}

export const Orders = () => <PurchaseScreen kind="BON_COMMANDE" />;
export const Receipts = () => <PurchaseScreen kind="BON_RECEPTION" />;
export const Invoices = () => <PurchaseScreen kind="FACTURE_FOURNISSEUR" />;

function PurchaseDesk({
  kind,
  id,
  fresh,
  onBorn,
}: {
  kind: ListKind;
  id: string;
  fresh: boolean;
  onBorn: (id: string) => void;
}) {
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [credit] = useState(() => new URLSearchParams(window.location.search).has('credit'));
  const blank = id === 'new';
  const query = useApi(api.purchaseDocuments.get, { params: { id } }, { enabled: !blank });
  const document = blank ? undefined : query.data;
  const leave = () => {
    navigate(KINDS[kind].path);
  };
  if (fresh && (document === undefined || document.status === 'DRAFT')) {
    return (
      <PurchaseEditor
        type={credit ? 'AVOIR_FOURNISSEUR' : kind}
        onCreated={(created) => {
          onBorn(created.id);
          navigate(hrefOf(created), { replace: true });
        }}
        onLeave={leave}
      />
    );
  }
  if (document?.status === 'DRAFT' && can(api.purchaseDocuments.update)) {
    return (
      <PurchaseEditor
        type={document.type}
        start={document}
        onCreated={() => undefined}
        onLeave={leave}
      />
    );
  }
  if (document) return <PurchaseView document={document} onLeave={leave} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

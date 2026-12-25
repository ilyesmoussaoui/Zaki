import { ErrorNotice, LoadingLine } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useLocation, useRoute } from 'wouter';
import { useApi } from '../api.js';
import { ChargesEditor } from './charges-editor.js';
import { ImportDesk } from './desk.js';
import { fileHref, FILES, type ImportFile } from './files.js';
import { HeaderForm } from './header-form.js';
import { InvoiceEditor } from './invoice-editor.js';
import { ImportList } from './list.js';

/** The list, one file, or one paper of a file. */
export function ImportFiles() {
  const [, paper] = useRoute(`${FILES}/:id/:part/:partId`);
  const [, edit] = useRoute(`${FILES}/:id/edit`);
  const [, one] = useRoute(`${FILES}/:id`);
  const id = paper?.id ?? edit?.id ?? one?.id;
  if (id === undefined) return <ImportList />;
  if (id === 'new') return <HeaderForm />;
  return (
    <OpenFile key={id} id={id}>
      {(file) => {
        if (edit) return <HeaderForm file={file} />;
        if (paper?.part === 'invoices') {
          return <InvoiceEditor key={paper.partId} file={file} invoiceId={paper.partId} />;
        }
        if (paper?.part === 'charges') {
          return <ChargesEditor key={paper.partId} file={file} paperId={paper.partId} />;
        }
        return <ImportDesk file={file} />;
      }}
    </OpenFile>
  );
}

function OpenFile({
  id,
  children,
}: {
  id: string;
  children: (file: ImportFile) => React.ReactNode;
}) {
  const query = useApi(api.importFiles.get, { params: { id } });
  if (query.data) return children(query.data);
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

/** Back to the file a paper belongs to. */
export function useBackTo(file: Pick<ImportFile, 'id'>): () => void {
  const [, navigate] = useLocation();
  return () => {
    navigate(fileHref(file.id));
  };
}

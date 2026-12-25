import { Box, Button, useToast } from '@zaki/ui';
import type { Endpoint } from '@zaki/contracts';
import type { ReactNode } from 'react';
import { useSession } from '../session.js';
import { FiledFacts } from './filing.js';
import { useT } from './messages.js';
import type { YearStatement } from './types.js';

type Summary = Pick<YearStatement, 'status' | 'revision' | 'filedOn' | 'reference' | 'checks'>;

/** Where a statement stands with the tax office, and the step that comes next. */
export function DepositBox({
  summary,
  hint,
  fileEndpoint,
  rectifyEndpoint,
  onFile,
  onRectify,
}: {
  summary: Summary;
  hint: ReactNode;
  fileEndpoint: Endpoint;
  rectifyEndpoint: Endpoint;
  onFile: () => void;
  onRectify: () => void;
}) {
  const t = useT();
  const { can } = useSession();
  const toast = useToast();
  const filed = summary.status === 'FILED';
  const blocked = summary.checks.some((check) => check.severity === 'BLOCKER');
  return (
    <Box title={t('filing.title')}>
      {filed ? (
        <FiledFacts
          filedOn={summary.filedOn}
          reference={summary.reference}
          revision={summary.revision}
        />
      ) : (
        <>
          <p className="text-ink2">{hint}</p>
          {summary.revision > 0 && (
            <p className="mt-2 font-medium">
              {t('filing.corrective', { number: summary.revision })}
            </p>
          )}
        </>
      )}
      {filed && can(rectifyEndpoint) && (
        <Button className="mt-3" onClick={onRectify}>
          {t('filing.rectify')}
        </Button>
      )}
      {!filed && can(fileEndpoint) && (
        <Button
          className="mt-3"
          onClick={() => {
            if (blocked) toast(t('errors.fiscal.checks_blocking'), 'bad');
            else onFile();
          }}
        >
          {t('filing.record')}
        </Button>
      )}
    </Box>
  );
}

import { ApiError, nodes, type ResponseOf } from '@zaki/contracts';
import { saveFile } from '../desk/save-file.js';
import { Button, cx, ErrorNotice, Notice, TextField, useProblemText } from '@zaki/ui';
import { useRef, useState, type ReactNode } from 'react';
import { useAction } from '../api.js';
import { useT } from './messages.js';
import { Liasse } from '../screens/liasse.js';
import { useInstallation } from './installation.js';

type Installation = ResponseOf<typeof nodes.installation.status>;
const STEPS = ['SIGN_IN', 'COMPANY', 'RECORDS', 'CHECK'] as const;

/** `ABCDE-FGHJK-…`, however it was typed or pasted. */
const grouped = (typed: string): string =>
  (typed.toUpperCase().match(/[A-Z0-9]/g) ?? [])
    .slice(0, 16)
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-');

/** The first screen of a customer's own server: a code, or a file on a USB key. */
export function ActivationScreen({ installation }: { installation: Installation }) {
  const t = useT();
  const text = useProblemText();
  const query = useInstallation();
  const { state, activation } = installation;
  const [code, setCode] = useState('');
  const [byFile, setByFile] = useState(false);
  const begin = { onDone: () => void query.refetch() };
  const activate = useAction(nodes.installation.activate, begin);
  const fromFile = useAction(nodes.installation.activateFromFile, begin);
  const request = useAction(nodes.installation.request, { onDone: saveFile });

  if (activation && activation.error === null) return <Progress activation={activation} />;

  const refused = activation?.error;
  const failure = activate.error ?? fromFile.error ?? request.error;
  return (
    <Liasse wide>
      <div className="grid gap-5">
        <div>
          <h1 className="text-title">
            {t(state === 'RESTORED' ? 'activation.restoredTitle' : 'activation.title')}
          </h1>
          <p className="mt-1 text-ink2">
            {t(state === 'RESTORED' ? 'activation.restoredHint' : 'activation.hint')}
          </p>
        </div>
        {failure ? (
          <ErrorNotice error={failure} />
        ) : (
          refused && (
            <Notice tone="bad">
              {text(new ApiError({ type: 'about:blank', status: 0, code: refused as never }))}
            </Notice>
          )
        )}
        <TextField
          code
          autoFocus
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          label={t('activation.code')}
          hint={t('activation.codeHint')}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          value={code}
          onChange={(event) => {
            setCode(grouped(event.target.value));
          }}
        />
        {byFile ? (
          <ol className="grid gap-4 border-t border-rule pt-4">
            <Step number={1} text={t('activation.file1')}>
              <Button
                busy={request.isPending}
                disabled={code.length < 19}
                onClick={() => {
                  request.mutate({ body: { code } });
                }}
              >
                {t('activation.saveRequest')}
              </Button>
            </Step>
            <Step number={2} text={t('activation.file2')} />
            <Step number={3} text={t('activation.file3')}>
              <FileButton
                busy={fromFile.isPending}
                label={t('activation.openFile')}
                onFile={(body) => {
                  fromFile.mutate({ body });
                }}
              />
            </Step>
          </ol>
        ) : (
          <Button
            variant="primary"
            className="h-12!"
            busy={activate.isPending}
            disabled={code.length < 19}
            onClick={() => {
              activate.mutate({ body: { code } });
            }}
          >
            {t('activation.start')}
          </Button>
        )}
        <Button
          variant="quiet"
          className="justify-self-start px-0!"
          onClick={() => {
            setByFile(!byFile);
          }}
        >
          {t(byFile ? 'activation.online' : 'activation.offline')}
        </Button>
      </div>
    </Liasse>
  );
}

function Step({ number, text, children }: { number: number; text: string; children?: ReactNode }) {
  return (
    <li className="grid grid-cols-[28px_1fr] items-start gap-x-3">
      <span className="figure text-figure font-semibold text-carbon">{number}</span>
      <div className="grid justify-items-start gap-2">
        <p>{text}</p>
        {children}
      </div>
    </li>
  );
}

export function FileButton({
  label,
  busy,
  onFile,
}: {
  label: string;
  busy: boolean;
  onFile: (bytes: Uint8Array<ArrayBuffer>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        accept=".zaki"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a failure.
          event.target.value = '';
          if (file) void file.arrayBuffer().then((content) => onFile(new Uint8Array(content)));
        }}
      />
      <Button busy={busy} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

/** Copying years of work takes minutes, so each step and the rows already here are shown. */
function Progress({ activation }: { activation: NonNullable<Installation['activation']> }) {
  const t = useT();
  const at = activation.step === 'DONE' ? STEPS.length : STEPS.indexOf(activation.step);
  return (
    <Liasse wide>
      <h1 className="text-title">{t('activation.running')}</h1>
      <p className="mt-1 text-ink2">{t('activation.runningHint')}</p>
      <ol className="mt-5 border-t border-ink" aria-live="polite">
        {STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={index === at ? 'step' : undefined}
            className={cx(
              'flex min-h-11 items-center justify-between gap-4 border-b border-rule2 py-2',
              index > at && 'text-ink3',
              index === at && 'font-semibold',
            )}
          >
            <span>{t(`activation.step.${step}`)}</span>
            <span className={cx('text-label', index < at ? 'text-ok' : 'text-ink2')}>
              {index < at
                ? t('activation.done')
                : index === at && step === 'RECORDS'
                  ? t('activation.rows', { count: activation.rows })
                  : index === at
                    ? t('activation.now')
                    : ''}
            </span>
          </li>
        ))}
      </ol>
    </Liasse>
  );
}

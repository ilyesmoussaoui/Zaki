import { Button, ErrorNotice } from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useRef, useState } from 'react';
import { call } from '../api.js';
import { useT } from '../messages.js';

export interface PickedFile {
  readonly id: string;
  readonly name: string;
}

/** Joins a scan or a photo to a form. It is sent at once, and saved with the form. */
export function FilePick({
  label,
  file,
  accept = 'application/pdf,image/png,image/jpeg,image/webp',
  onChange,
}: {
  label: string;
  file: PickedFile | null;
  accept?: string;
  onChange: (file: PickedFile | null) => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const send = async (chosen: File) => {
    setBusy(true);
    setError(null);
    try {
      const body = new Uint8Array(await chosen.arrayBuffer());
      const stored = await call(api.files.upload, { query: { name: chosen.name }, body });
      onChange({ id: stored.id, name: stored.name });
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <p className="mb-1 text-label text-ink2">{label}</p>
      {error !== null && <ErrorNotice error={error} />}
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        aria-label={label}
        onChange={(event) => {
          const [chosen] = event.target.files ?? [];
          event.target.value = '';
          if (chosen) void send(chosen);
        }}
      />
      {file ? (
        <p className="flex items-center justify-between gap-3 border-b border-rule py-1.5">
          <bdi className="min-w-0 truncate">{file.name}</bdi>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(null);
            }}
          >
            {t('action.remove')}
          </Button>
        </p>
      ) : (
        <Button busy={busy} onClick={() => input.current?.click()}>
          {t('file.choose')}
        </Button>
      )}
    </div>
  );
}

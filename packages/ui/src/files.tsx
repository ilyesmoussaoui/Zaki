import type { FileAnswer } from '@zaki/contracts';
import { useRef } from 'react';
import { Button } from './button.js';

/** Hands a file over, under the name the server gave it. */
export function saveFile({ name, mimeType, bytes }: FileAnswer): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers start reading only after this turn.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

/** Opens a file of the person's choice, and hands over its bytes. */
export function FileButton({
  label,
  busy,
  accept,
  variant,
  onFile,
}: {
  label: string;
  busy: boolean;
  /** Extensions, such as `.zaki`. */
  accept: string;
  variant?: 'primary';
  onFile: (bytes: Uint8Array<ArrayBuffer>, name: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        accept={accept}
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a failure.
          event.target.value = '';
          if (file)
            void file.arrayBuffer().then((content) => onFile(new Uint8Array(content), file.name));
        }}
      />
      <Button {...(variant ? { variant } : {})} busy={busy} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

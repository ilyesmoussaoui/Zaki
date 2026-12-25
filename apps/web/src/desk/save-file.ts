import type { FileAnswer } from '@zaki/contracts';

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

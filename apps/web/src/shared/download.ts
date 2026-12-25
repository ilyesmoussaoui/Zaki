import type { CallInput, Endpoint, FileAnswer } from '@zaki/contracts';
import { useProblemText, useToast } from '@zaki/ui';
import { useState } from 'react';
import { call } from '../api.js';

/** Saves the file an endpoint answers. A refusal shows as a message, not as a broken file. */
export function useDownload() {
  const toast = useToast();
  const problemText = useProblemText();
  const [busy, setBusy] = useState(false);
  const download = async <E extends Endpoint>(endpoint: E, input: CallInput<E>) => {
    setBusy(true);
    try {
      const file = (await call(endpoint, input)) as FileAnswer;
      const url = URL.createObjectURL(
        new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mimeType }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      // The browser reads the address after the click has returned.
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 60_000);
    } catch (error) {
      toast(problemText(error), 'bad');
    } finally {
      setBusy(false);
    }
  };
  return { busy, download };
}

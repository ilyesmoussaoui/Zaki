import { useEffect, useRef, useState } from 'react';
import { Sheet } from './kit.js';

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ readonly rawValue: string }[]>;
}
const Barcode = (
  globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }
).BarcodeDetector;

/** Reads a barcode with the phone's camera, where the phone can. A scanner works everywhere. */
export function CameraButton({ label, onCode }: { label: string; onCode: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!Barcode) return null;
  return (
    <>
      <button
        type="button"
        aria-label={label}
        className="grid size-12 shrink-0 place-items-center rounded-paper border-[1.5px] border-ink active:bg-well"
        onClick={() => {
          setOpen(true);
        }}
      >
        <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
          <path
            d="M4 6v12M7.5 6v12M10 6v12M14 6v12M16.5 6v12M20 6v12"
            stroke="currentColor"
            strokeWidth="1.8"
          />
        </svg>
      </button>
      {open && (
        <Sheet
          title={label}
          onClose={() => {
            setOpen(false);
          }}
        >
          <Viewfinder
            onCode={(code) => {
              setOpen(false);
              navigator.vibrate?.(40);
              onCode(code);
            }}
            onFail={() => {
              setOpen(false);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

function Viewfinder({ onCode, onFail }: { onCode: (code: string) => void; onFail: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const latest = useRef({ onCode, onFail });
  useEffect(() => {
    latest.current = { onCode, onFail };
  });
  useEffect(() => {
    if (!Barcode) return;
    const detector = new Barcode({
      formats: ['ean_13', 'ean_8', 'upc_a', 'code_128', 'itf', 'qr_code'],
    });
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const look = async () => {
      if (stopped || !video.current) return;
      const [code] = await detector.detect(video.current).catch(() => []);
      if (stopped) return;
      if (code) latest.current.onCode(code.rawValue);
      else timer = setTimeout(() => void look(), 120);
    };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(
      async (opened) => {
        stream = opened;
        if (stopped || !video.current) {
          opened.getTracks().forEach((track) => {
            track.stop();
          });
          return;
        }
        video.current.srcObject = opened;
        await video.current.play();
        void look();
      },
      () => {
        latest.current.onFail();
      },
    );
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
    };
  }, []);
  return (
    <video ref={video} muted playsInline className="aspect-[4/3] w-full bg-ink object-cover" />
  );
}

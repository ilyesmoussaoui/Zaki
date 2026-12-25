import type { Paper } from '@zaki/contracts';
import { useEffect, useRef, useState } from 'react';

/** Width of the page on screen, with the desk around a sheet, in CSS pixels. */
const WIDTH: Record<Paper, number> = { A4: 842, A5: 607, THERMAL_80: 576, THERMAL_58: 384 };

/** One pixel of a ticket is one dot of the printer, more than twice as fine as the screen. */
const LARGEST: Record<Paper, number> = { A4: 1, A5: 1, THERMAL_80: 0.62, THERMAL_58: 0.62 };

/**
 * The page as it prints, shrunk to the room there is. The frame may run no script, load nothing
 * and reach nothing of ours, because a template is written by a customer.
 */
export function PagePreview({ page, paper, title }: { page: string; paper: Paper; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRoom({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  // 16 pixels for the scrollbar of the page.
  const width = WIDTH[paper] + 16;
  const scale = Math.min(LARGEST[paper], room.width / width) || 1;
  return (
    <div ref={box} dir="ltr" className="relative min-h-[420px] flex-1 overflow-hidden bg-desk">
      <iframe
        title={title}
        sandbox=""
        srcDoc={page}
        className="absolute inset-y-0 border-0"
        style={{
          width,
          height: room.height / scale,
          left: Math.max(0, (room.width - width * scale) / 2),
          transform: `scale(${scale})`,
          transformOrigin: '0 0',
        }}
      />
    </div>
  );
}

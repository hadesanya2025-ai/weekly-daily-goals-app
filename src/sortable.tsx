// Drag to reorder with a handle. Pointer events, so one code path covers mouse and touch
// (the handle has touch-action: none, so the page does not scroll while you drag it).
// Arrow keys on a focused handle move the item too.
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';

interface Drag {
  from: number;
  to: number;
  dy: number;
  h: number;
}

interface Props<T> {
  items: T[];
  keyOf: (item: T) => string;
  /** Called once on drop, with positions in `items`. */
  onMove: (from: number, to: number) => void;
  render: (item: T, handle: ReactNode, index: number) => ReactNode;
  label: (item: T) => string;
}

const EDGE = 90; // px from the top or bottom of the screen where dragging scrolls the page

export function Sortable<T>({ items, keyOf, onMove, render, label }: Props<T>) {
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const g = useRef<{ startY: number; mids: number[]; from: number; h: number; clientY: number; raf: number; pointer: number } | null>(null);

  const targetFor = (pageY: number) => {
    const s = g.current!;
    const centre = s.mids[s.from] + (pageY - s.startY);
    return s.mids.filter((m, j) => j !== s.from && m < centre).length;
  };

  const update = () => {
    const s = g.current;
    if (!s) return;
    const pageY = s.clientY + window.scrollY;
    setDrag({ from: s.from, to: targetFor(pageY), dy: pageY - s.startY, h: s.h });
  };

  const tick = () => {
    const s = g.current;
    if (!s) return;
    const y = s.clientY;
    const step = y < EDGE ? -Math.ceil((EDGE - y) / 6) : y > window.innerHeight - EDGE ? Math.ceil((y - (window.innerHeight - EDGE)) / 6) : 0;
    if (step) {
      window.scrollBy(0, step);
      update();
    }
    s.raf = requestAnimationFrame(tick);
  };

  const down = (i: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const els = refs.current.slice(0, items.length);
    const rects = els.map((el) => el!.getBoundingClientRect());
    const gap = parseFloat(getComputedStyle(els[i]!.parentElement!).rowGap) || 0;
    const h = rects[i].height + gap;
    g.current = {
      startY: e.clientY + window.scrollY,
      mids: rects.map((r) => r.top + window.scrollY + r.height / 2),
      from: i,
      h,
      clientY: e.clientY,
      raf: requestAnimationFrame(tick),
      pointer: e.pointerId,
    };
    navigator.vibrate?.(8);
    setDrag({ from: i, to: i, dy: 0, h });
  };

  const move = (e: ReactPointerEvent) => {
    const s = g.current;
    if (!s || e.pointerId !== s.pointer) return;
    s.clientY = e.clientY;
    update();
  };

  const end = (commit: boolean) => (e: ReactPointerEvent) => {
    const s = g.current;
    if (!s || e.pointerId !== s.pointer) return;
    cancelAnimationFrame(s.raf);
    const to = targetFor(e.clientY + window.scrollY);
    g.current = null;
    setDrag(null);
    if (commit && to !== s.from) onMove(s.from, to);
  };

  useEffect(() => () => { if (g.current) cancelAnimationFrame(g.current.raf); }, []);

  const key = (i: number) => (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); onMove(i, i - 1); }
    if (e.key === 'ArrowDown' && i < items.length - 1) { e.preventDefault(); onMove(i, i + 1); }
  };

  const shift = (i: number): number => {
    if (!drag || i === drag.from) return 0;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -drag.h;
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return drag.h;
    return 0;
  };

  return (
    <div className={`sortable ${drag ? 'dragging' : ''}`}>
      {items.map((item, i) => {
        const lifted = drag?.from === i;
        const handle = (
          <button
            type="button"
            className="handle"
            aria-label={`Move ${label(item)}. Use the up and down arrow keys.`}
            onPointerDown={down(i)}
            onPointerMove={move}
            onPointerUp={end(true)}
            onPointerCancel={end(false)}
            onKeyDown={key(i)}
            onClick={(e) => e.stopPropagation()}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              {[7, 12, 17].map((y) => [9, 15].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
            </svg>
          </button>
        );
        return (
          <div
            key={keyOf(item)}
            ref={(el) => { refs.current[i] = el; }}
            className={`sort-item ${lifted ? 'lifted' : ''}`}
            style={{ transform: lifted ? `translateY(${drag!.dy}px)` : shift(i) ? `translateY(${shift(i)}px)` : undefined }}
          >
            {render(item, handle, i)}
          </div>
        );
      })}
    </div>
  );
}

/** Move one element of a list: the order `onMove(from, to)` describes. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

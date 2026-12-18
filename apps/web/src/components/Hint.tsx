import clsx from 'clsx';
import { CircleHelp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from './ui';

const WIDTH = 288;
const GAP = 8;
/** Only where there is no mouse to point with. */
const TOUCH_ONLY = 'hidden max-md:inline-flex [@media(hover:none)]:inline-flex';

function Bubble({ anchor, text }: { anchor: HTMLElement; text: string }) {
  const r = anchor.getBoundingClientRect();
  const width = Math.min(WIDTH, window.innerWidth - 2 * GAP);
  const left = Math.min(Math.max(GAP, r.left + r.width / 2 - width / 2), window.innerWidth - width - GAP);
  const below = r.top < 140;
  return createPortal(
    <div role="tooltip" className="pointer-events-none fixed z-[70] flex justify-center" style={{ left, width, ...(below ? { top: r.bottom + GAP } : { bottom: window.innerHeight - r.top + GAP }) }}>
      <div className="rounded-lg bg-slate-900 px-3 py-2 text-left text-xs leading-relaxed font-normal tracking-normal whitespace-normal text-white normal-case shadow-lg">{text}</div>
    </div>,
    document.body,
  );
}

/** Explains a control on hover or keyboard focus. With `dot`, phones get a "?" beside it that opens the same text. */
export function Hint({ text, dot, className, children }: { text: string; dot?: boolean; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const timer = useRef<number>(undefined);
  const [open, setOpen] = useState(false);
  const show = (delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [open]);
  return (
    <span className={clsx('inline-flex items-center gap-1', className)}>
      <span
        ref={ref}
        className="inline-flex"
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(250)}
        onPointerLeave={hide}
        onPointerDown={hide}
        onFocus={(e) => e.target.matches(':focus-visible') && show(0)}
        onBlur={hide}
      >
        {children}
      </span>
      {dot && <HelpButton title="Пояснення" items={[{ text }]} className={TOUCH_ONLY} />}
      {open && ref.current && <Bubble anchor={ref.current} text={text} />}
    </span>
  );
}

/** A "?" for phones: one window that explains several controls at once. */
export function HelpButton({ title, items, className = TOUCH_ONLY }: { title: string; items: { name?: string; text: string }[]; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={clsx('size-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100', className)} aria-label={title} onClick={() => setOpen(true)}>
        <CircleHelp className="size-5" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <dl className="space-y-3 text-sm">
          {items.map((i) => (
            <div key={i.name ?? i.text}>
              {i.name && <dt className="font-medium">{i.name}</dt>}
              <dd className="text-slate-600">{i.text}</dd>
            </div>
          ))}
        </dl>
      </Modal>
    </>
  );
}

'use client';

import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

export interface SplitPaneProps {
  readonly left: ReactNode;
  readonly right: ReactNode;
  readonly initialRatio?: number;
  readonly minRatio?: number;
  readonly maxRatio?: number;
  readonly ariaLabel?: string;
}

export function SplitPane({
  left,
  right,
  initialRatio = 0.52,
  minRatio = 0.3,
  maxRatio = 0.72,
  ariaLabel = 'Resize code and inspector panes',
}: SplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [ratio, setRatio] = useState(initialRatio);

  const clamp = useCallback(
    (next: number) => Math.min(maxRatio, Math.max(minRatio, next)),
    [maxRatio, minRatio],
  );

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!draggingRef.current) return;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      setRatio(clamp((event.clientX - rect.left) / rect.width));
    };
    const onUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [clamp]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setRatio((r) => clamp(r - 0.04));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setRatio((r) => clamp(r + 0.04));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setRatio(initialRatio);
    }
  };

  const pct = Math.round(ratio * 100);

  return (
    <div
      ref={containerRef}
      className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[var(--split-left)_6px_minmax(0,1fr)]"
      style={{ '--split-left': `minmax(0, ${pct}%)` } as React.CSSProperties}
    >
      <div className="flex min-h-0 min-w-0 flex-col">{left}</div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={ariaLabel}
        aria-valuemin={Math.round(minRatio * 100)}
        aria-valuemax={Math.round(maxRatio * 100)}
        aria-valuenow={pct}
        title="Drag to resize · Double-click to reset"
        onDoubleClick={() => setRatio(initialRatio)}
        onKeyDown={handleKeyDown}
        onPointerDown={() => {
          draggingRef.current = true;
          document.body.style.cursor = 'col-resize';
          document.body.style.userSelect = 'none';
        }}
        className="ds-focus group hidden cursor-col-resize items-center justify-center border-x border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] transition-colors hover:bg-[var(--ds-fn-wash)] lg:flex"
      >
        <span className="h-10 w-0.5 rounded-full bg-[var(--ds-line-strong)] transition-colors group-hover:bg-[var(--ds-fn)]" />
      </div>
      <div className="flex min-h-0 min-w-0 flex-col">{right}</div>
    </div>
  );
}

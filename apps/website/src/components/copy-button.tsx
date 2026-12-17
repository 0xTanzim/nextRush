'use client';

import { AlertTriangle, Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function CopyButton({ code, label = 'Copy code' }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState('');
  const timer = useRef<number | null>(null);

  const copy = async () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(code);
      setFailed(false);
      setCopied(true);
      setStatus('Copied to clipboard');
      timer.current = window.setTimeout(() => {
        setCopied(false);
        setStatus('');
        timer.current = null;
      }, 2000);
    } catch {
      setCopied(false);
      setFailed(true);
      setStatus('Copy failed — select the code and copy manually');
      timer.current = window.setTimeout(() => {
        setFailed(false);
        setStatus('');
        timer.current = null;
      }, 3000);
    }
  };

  return (
    <>
      <button
        onClick={copy}
        title={failed ? 'Copy failed — select the code and copy manually' : label}
        className="relative p-1.5 rounded-md hover:bg-[var(--code-border)] transition-colors text-[var(--code-punctuation)] hover:text-[var(--code-variable)]"
        aria-label={label}
      >
        {failed ? (
          <AlertTriangle className="size-4 text-[var(--status-danger-text)]" aria-hidden="true" />
        ) : copied ? (
          <Check className="size-4 text-[var(--status-success-text)]" aria-hidden="true" />
        ) : (
          <Copy className="size-4" aria-hidden="true" />
        )}
      </button>
      {failed && typeof document !== 'undefined'
        ? createPortal(
            <span
              aria-hidden="true"
              className="pointer-events-none fixed bottom-4 left-1/2 z-[60] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-fd-border bg-[var(--surface-card)] px-3 py-1.5 text-center font-sans text-xs font-medium leading-snug text-[var(--status-danger-text)] shadow-home"
            >
              Copy failed — copy manually
            </span>,
            document.body,
          )
        : null}
      <span role="status" aria-live="polite" className="sr-only">
        {status}
      </span>
    </>
  );
}

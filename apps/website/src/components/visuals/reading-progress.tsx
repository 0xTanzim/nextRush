'use client';

import { CheckCircle2, Clock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const COMPLETE_THRESHOLD = 0.98;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function readArticleProgress(): number {
  const article = document.getElementById('nd-page');
  const navOffset =
    Number.parseFloat(
      window.getComputedStyle(document.documentElement).getPropertyValue('--fd-nav-height'),
    ) || 52;

  if (!article) {
    const docScrollable = document.documentElement.scrollHeight - window.innerHeight;
    return docScrollable <= 0 ? 1 : clamp01(window.scrollY / docScrollable);
  }

  const rect = article.getBoundingClientRect();
  const articleTop = rect.top + window.scrollY;
  const start = Math.max(0, articleTop - navOffset);
  const scrollable = article.scrollHeight - (window.innerHeight - navOffset);

  if (scrollable <= 0) {
    return 1;
  }

  return clamp01((window.scrollY - start) / scrollable);
}

export interface ReadingProgressProps {
  readonly readingMinutes: number;
}

export function ReadingProgress({ readingMinutes }: ReadingProgressProps) {
  const safeMinutes = Math.max(1, Math.round(readingMinutes));
  const [percent, setPercent] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const lastPercentRef = useRef(0);
  const lastCompleteRef = useRef(false);

  useEffect(() => {
    let rafId: number | null = null;

    const update = () => {
      rafId = null;
      const rawProgress = readArticleProgress();
      const complete = rawProgress >= COMPLETE_THRESHOLD;
      const nextPercent = complete ? 100 : Math.round(rawProgress * 100);
      const scale = complete ? 1 : rawProgress;

      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${scale})`;
        barRef.current.style.backgroundColor = complete ? 'var(--ds-ok)' : 'var(--ds-fn)';
      }

      if (nextPercent !== lastPercentRef.current || complete !== lastCompleteRef.current) {
        lastPercentRef.current = nextPercent;
        lastCompleteRef.current = complete;
        setPercent(nextPercent);
      }
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(update);
    };

    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  const isComplete = percent >= 100;
  const minutesLeft = isComplete ? 0 : Math.max(1, Math.ceil(safeMinutes * (1 - percent / 100)));

  const statusText = isComplete
    ? `Complete · ${safeMinutes} min read`
    : percent > 0
      ? `~${safeMinutes} min read · ${percent}% · ~${minutesLeft} min left`
      : `~${safeMinutes} min read`;

  const pillToneStyle = isComplete
    ? {
        backgroundColor: 'var(--ds-ok-wash)',
        borderColor: 'var(--ds-ok-border)',
        color: 'var(--ds-ok-text)',
      }
    : {
        backgroundColor: 'var(--ds-card)',
        borderColor: 'var(--ds-line)',
        color: 'var(--ds-fg-secondary)',
      };

  return (
    <>
      <progress
        className="sr-only"
        aria-label="Reading progress"
        max={100}
        value={percent}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 right-0 z-40 h-[2px] overflow-hidden bg-transparent"
        style={{ top: 'var(--fd-nav-height, 52px)' }}
      >
        <div
          ref={barRef}
          className="h-full w-full origin-left motion-safe:transition-[transform,background-color] motion-safe:duration-150 motion-reduce:transition-none"
          style={{
            transform: 'scaleX(0)',
            backgroundColor: 'var(--ds-fn)',
            willChange: 'transform',
          }}
        />
      </div>

      <span
        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums leading-tight motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none"
        style={{
          ...pillToneStyle,
          boxShadow: 'var(--ds-shadow-l2)',
        }}
        data-reading-status={isComplete ? 'complete' : 'reading'}
      >
        {isComplete ? (
          <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
        ) : (
          <Clock className="size-3 shrink-0" aria-hidden="true" />
        )}
        <span>{statusText}</span>
      </span>
    </>
  );
}

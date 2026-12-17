'use client';

import { Check } from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

type ChallengeLevel = 'Starter' | 'Intermediate' | 'Advanced' | 'Expert';

const TONES: Record<ChallengeLevel, string> = {
  Starter:
    'text-[var(--accent-success-fg)] bg-[color-mix(in_srgb,var(--accent-success-fg)_10%,transparent)]',
  Intermediate:
    'text-[var(--brand-link)] bg-[color-mix(in_srgb,var(--brand-link)_10%,transparent)]',
  Advanced:
    'text-[var(--status-warning-text)] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)]',
  Expert:
    'text-[var(--learning-middleware)] bg-[color-mix(in_srgb,var(--learning-middleware)_12%,transparent)]',
};

const STORAGE_KEY = 'qs-challenges-done';

const CHANGE_EVENT = 'qs-challenges-done-change';

function readDoneList(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function subscribeDoneChanges(callback: () => void): () => void {
  window.addEventListener('storage', callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function ChallengeCard({
  level,
  title,
  time,
  children,
}: {
  level: ChallengeLevel;
  title: string;
  time?: string;
  children?: ReactNode;
}) {
  const id = slugify(title);
  const getSnapshot = useCallback(() => readDoneList().includes(id), [id]);
  const storedDone = useSyncExternalStore(subscribeDoneChanges, getSnapshot, () => false);
  const [localDone, setLocalDone] = useState<boolean | null>(null);
  const done = localDone ?? storedDone;

  const toggle = () => {
    const next = !done;
    setLocalDone(next);
    try {
      const list = readDoneList();
      const updated = next ? [...new Set([...list, id])] : list.filter((x) => x !== id);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {
      setLocalDone(next);
    }
  };

  return (
    <div
      className={`not-prose flex h-full flex-col rounded-xl border px-4 py-3.5 transition-colors ${
        done
          ? 'border-[color-mix(in_srgb,var(--status-success)_40%,var(--border-default))] bg-[color-mix(in_srgb,var(--status-success)_6%,var(--surface-card))]'
          : 'border-[var(--border-default)] bg-[var(--surface-card)]'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold uppercase tracking-wider ${TONES[level]}`}
        >
          {level}
        </span>
        {time ? (
          <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">{time}</span>
        ) : null}
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Mark “${title}” as not done` : `Mark “${title}” as done`}
          onClick={toggle}
          className={`ml-auto inline-flex size-6 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2 ${
            done
              ? 'border-[var(--status-success)] bg-[var(--status-success)] text-white'
              : 'border-[var(--border-strong)] text-transparent hover:border-[var(--status-success-text)]'
          }`}
        >
          <Check className="size-3.5" strokeWidth={3} aria-hidden />
        </button>
      </div>
      <p
        className={`mt-1.5 text-sm font-semibold ${
          done ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text-primary)]'
        }`}
      >
        {title}
      </p>
      {children ? (
        <div className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{children}</div>
      ) : null}
    </div>
  );
}

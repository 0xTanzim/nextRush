'use client';

import {
  AlertTriangle,
  BookOpen,
  Camera,
  ChevronDown,
  FolderTree,
  Gauge,
  GitBranch,
  Globe2,
  List,
  ListChecks,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

type IconColor = 'blue' | 'purple' | 'amber' | 'red' | 'green';

type IconName =
  | 'book-open'
  | 'settings'
  | 'folder-tree'
  | 'alert-triangle'
  | 'refresh-cw'
  | 'sparkles'
  | 'shield'
  | 'globe'
  | 'gauge'
  | 'list-checks'
  | 'terminal'
  | 'list'
  | 'zap'
  | 'camera'
  | 'branch';

const ICONS: Record<
  IconName,
  (props: { className?: string; 'aria-hidden'?: boolean }) => ReactNode
> = {
  'book-open': BookOpen,
  settings: Settings,
  'folder-tree': FolderTree,
  'alert-triangle': AlertTriangle,
  'refresh-cw': RefreshCw,
  sparkles: Sparkles,
  shield: ShieldCheck,
  globe: Globe2,
  gauge: Gauge,
  'list-checks': ListChecks,
  terminal: Terminal,
  list: List,
  zap: Zap,
  camera: Camera,
  branch: GitBranch,
};

const ICON_BADGE: Record<IconColor, { bg: string; fg: string }> = {
  blue: {
    bg: 'color-mix(in srgb, var(--brand-link) 14%, transparent)',
    fg: 'var(--brand-link)',
  },
  purple: {
    bg: 'color-mix(in srgb, var(--learning-middleware) 16%, transparent)',
    fg: 'var(--learning-middleware)',
  },
  amber: {
    bg: 'color-mix(in srgb, var(--status-warning) 16%, transparent)',
    fg: 'var(--status-warning-text)',
  },
  red: {
    bg: 'color-mix(in srgb, var(--status-danger) 14%, transparent)',
    fg: 'var(--status-danger)',
  },
  green: {
    bg: 'color-mix(in srgb, var(--status-success) 16%, transparent)',
    fg: 'var(--status-success)',
  },
};

interface GuideAccordionProps {

  icon: IconName;

  iconColor?: IconColor;

  title: ReactNode;

  description?: ReactNode;

  meta?: ReactNode;

  defaultOpen?: boolean;

  children: ReactNode;
}

export function GuideAccordion({
  icon,
  iconColor = 'blue',
  title,
  description,
  meta,
  defaultOpen = false,
  children,
}: GuideAccordionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [height, setHeight] = useState<number | 'auto'>(defaultOpen ? 'auto' : 0);
  const ref = useRef<HTMLElement>(null);
  const isInitial = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (isInitial.current) {
      isInitial.current = false;
      setHeight(open ? 'auto' : 0);
      return;
    }

    if (open) {
      setHeight(el.scrollHeight);
      const t = setTimeout(() => setHeight('auto'), 240);
      return () => clearTimeout(t);
    }

    setHeight(el.scrollHeight);
    requestAnimationFrame(() => setHeight(0));
  }, [open]);

  const badge = ICON_BADGE[iconColor];
  const Icon = ICONS[icon];
  const panelId = useId();

  return (
    <div
      className={`guide-accordion ${open ? 'guide-accordion--open' : ''}`}
      data-state={open ? 'open' : 'closed'}
    >
      <button
        type="button"
        className="guide-accordion__trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="guide-accordion__badge" style={{ background: badge.bg, color: badge.fg }}>
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="guide-accordion__heading">
          <span className="guide-accordion__title">{title}</span>
          {description ? (
            <span className="guide-accordion__desc">{description}</span>
          ) : null}
          {meta ? <span className="guide-accordion__meta">{meta}</span> : null}
        </span>
        <span className="guide-accordion__action" aria-hidden>
          <span className="guide-accordion__action-label">
            {open ? 'Collapse' : 'Expand'}
          </span>
          <ChevronDown
            className={`guide-accordion__chevron size-4 ${open ? 'guide-accordion__chevron--open' : ''}`}
          />
        </span>
      </button>
      <section
        id={panelId}
        ref={ref}
        className="guide-accordion__panel"
        style={{ height: height === 'auto' ? 'auto' : `${height}px` }}
        inert={!open}
        aria-hidden={!open || undefined}
      >
        <div className="guide-accordion__content">{children}</div>
      </section>
    </div>
  );
}

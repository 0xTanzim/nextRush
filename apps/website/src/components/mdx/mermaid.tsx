'use client';

import { useTheme } from 'next-themes';
import { Suspense, type KeyboardEvent, use, useId, useRef, useState, useSyncExternalStore, useEffect } from 'react';
import { MERMAID_ASPECTS } from './mermaid-aspects';

function hashChart(chart: string): string {
  const normalized = chart.replaceAll('\\n', '\n').replace(/\s+/g, ' ').trim();
  let h = 5381;
  for (let i = 0; i < normalized.length; i++) {
    h = ((h * 33) ^ normalized.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

function onDiagramKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  let el: HTMLElement = event.currentTarget;
  while (el.parentElement && el.scrollWidth <= el.clientWidth) {
    el = el.parentElement;
  }
  const page = Math.round(el.clientWidth * 0.9) || 200;
  switch (event.key) {
    case 'Home':
      el.scrollLeft = 0;
      break;
    case 'End':
      el.scrollLeft = el.scrollWidth;
      break;
    case 'PageDown':
      el.scrollLeft += page;
      break;
    case 'PageUp':
      el.scrollLeft -= page;
      break;
    case ' ':
      el.scrollLeft += event.shiftKey ? -page : page;
      break;
    default:
      return;
  }
  event.preventDefault();
}

export function Mermaid({ chart, label }: { chart: string; label?: string }) {
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  const frameRef = useRef<HTMLDivElement>(null);
  const [nearView, setNearView] = useState(false);
  const [aspect, setAspect] = useState<string | null>(() => MERMAID_ASPECTS[hashChart(chart)] ?? null);
  const probeId = useId();

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      void cachePromise('mermaid', () => import('mermaid')).catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timerId);
  }, []);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || nearView) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearView(true);
          io.disconnect();
        }
      },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [nearView]);

  useEffect(() => {
    if (!mounted || aspect) return;
    let alive = true;
    void (async () => {
      try {
        const { default: mermaid } = await cachePromise('mermaid', () => import('mermaid'));
        mermaid.initialize({ startOnLoad: false, securityLevel: 'loose', fontFamily: 'inherit' });
        const { svg } = await mermaid.render(probeId.replace(/:/g, ''), chart.replaceAll('\\n', '\n'));
        const parts = svg.match(/viewBox="([^"]+)"/)?.[1].split(/\s+/).map(Number);
        if (alive && parts && parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
          setAspect(`${parts[2]} / ${parts[3]}`);
        }
      } catch {
        return;
      }
    })();
    return () => {
      alive = false;
    };
  }, [mounted, aspect, chart, probeId]);

  const loading = (
    <div
      className={aspect ? 'mermaid-placeholder flex items-center justify-center bg-muted/30 rounded-lg' : 'flex items-center justify-center p-8 bg-muted/30 rounded-lg'}
      style={aspect ? { aspectRatio: aspect } : { minHeight: Math.min(720, 120 + chart.split('\n').length * 34) }}
    >
      <div className="animate-pulse text-muted-foreground">Loading diagram...</div>
    </div>
  );

  return (
    <div
      ref={frameRef}
      className="mermaid-diagram my-6 overflow-x-auto text-center"
      tabIndex={0}
      role="img"
      aria-label={label ?? 'Diagram'}
      onKeyDown={onDiagramKeyDown}
    >
      {!mounted || !nearView ? (
        loading
      ) : (
        <Suspense fallback={loading}>
          <MermaidContent chart={chart} />
        </Suspense>
      )}
    </div>
  );
}

const cache = new Map<string, Promise<unknown>>();

function cachePromise<T>(key: string, setPromise: () => Promise<T>): Promise<T> {
  const cached = cache.get(key);
  if (cached) return cached as Promise<T>;

  const promise = setPromise();
  cache.set(key, promise);
  return promise;
}

function MermaidContent({ chart }: { chart: string }) {
  const id = useId();
  const { resolvedTheme } = useTheme();
  const [, setClassTick] = useState(0);

  useEffect(() => {
    const observer = new MutationObserver(() => setClassTick((t) => t + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const { default: mermaid } = use(cachePromise('mermaid', () => import('mermaid')));

  const rootStyle = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) =>
    rootStyle.getPropertyValue(name).trim() || fallback;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    fontFamily: 'inherit',
    themeCSS: 'margin: 1.5rem auto 0;',
    theme: 'base',
    themeVariables: {
      background: 'transparent',
      primaryColor: token('--surface-card', 'currentColor'),
      primaryBorderColor: token('--border-strong', 'currentColor'),
      primaryTextColor: token('--ds-text-primary', 'currentColor'),
      secondaryColor: token('--surface-elevated', 'currentColor'),
      tertiaryColor: token('--surface-elevated', 'currentColor'),
      lineColor: token('--ds-text-muted', 'currentColor'),
      textColor: token('--ds-text-primary', 'currentColor'),
      mainBkg: token('--surface-card', 'currentColor'),
      nodeBorder: token('--border-strong', 'currentColor'),
      clusterBkg: token('--surface-elevated', 'currentColor'),
      edgeLabelBackground: token('--surface-card', 'currentColor'),
    },
  });

  const { svg, bindFunctions } = use(
    cachePromise(`${chart}-${resolvedTheme}-${document.documentElement.className.includes('dark') ? 'dark' : 'light'}`, () => {

      return mermaid.render(id.replace(/:/g, ''), chart.replaceAll('\\n', '\n'));
    })
  );

  return (
    <div
      ref={(container) => {
        if (container) bindFunctions?.(container);
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

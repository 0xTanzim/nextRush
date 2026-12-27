'use client';

import { useTheme } from 'next-themes';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { MERMAID_ASPECTS } from './mermaid-aspects';

function hashChart(chart: string): string {
  const normalized = chart.replaceAll('\\n', '\n').replace(/\s+/g, ' ').trim();
  let h = 5381;
  for (let i = 0; i < normalized.length; i++) {
    h = ((h * 33) ^ normalized.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

let colorCtx: CanvasRenderingContext2D | null = null;
const hexPrefix = String.fromCharCode(35);

function rgbToHex(r: number, g: number, b: number): string {
  return (
    hexPrefix +
    [r, g, b]
      .map((channel) => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0'))
      .join('')
  );
}

function resolveDsColorToHex(
  rootStyle: CSSStyleDeclaration,
  varName: string,
  fallbackRgb: readonly [number, number, number],
  backdropHex?: string,
): string {
  const raw = rootStyle.getPropertyValue(varName).trim();
  const fallbackHex = rgbToHex(fallbackRgb[0], fallbackRgb[1], fallbackRgb[2]);
  if (!raw || typeof document === 'undefined') {
    return fallbackHex;
  }
  if (!colorCtx) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    colorCtx = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!colorCtx) {
    return fallbackHex;
  }
  try {
    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = backdropHex ?? fallbackHex;
    colorCtx.fillRect(0, 0, 1, 1);
    colorCtx.fillStyle = raw;
    colorCtx.fillRect(0, 0, 1, 1);
    const pixel = colorCtx.getImageData(0, 0, 1, 1).data;
    return rgbToHex(
      pixel[0] ?? fallbackRgb[0],
      pixel[1] ?? fallbackRgb[1],
      pixel[2] ?? fallbackRgb[2],
    );
  } catch {
    return fallbackHex;
  }
}

const svgCache = new Map<string, string>();
let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;
let renderQueue: Promise<void> = Promise.resolve();

function loadMermaid() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  return mermaidModulePromise;
}

function applyInstanceId(svg: string, instanceId: string): string {
  return svg.replace(/<svg\b([^>]*?)\bid="[^"]*"/, `<svg$1id="${instanceId}"`);
}

export function Mermaid({
  chart,
  label,
  track,
  bare = false,
  zoom = 'fit',
  onError,
}: {
  readonly chart: string;
  readonly label?: string;
  readonly track?: 'fn' | 'cls' | 'shared';
  readonly bare?: boolean;
  readonly zoom?: 'fit' | '100' | '125';
  readonly onError?: (message: string | null) => void;
}) {
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const { resolvedTheme } = useTheme();
  const [domDark, setDomDark] = useState<boolean | null>(null);
  const [svgState, setSvgState] = useState<{ readonly key: string; readonly svg: string } | null>(
    null,
  );
  const [errorState, setErrorState] = useState<{
    readonly key: string;
    readonly message: string;
  } | null>(null);
  const [nearView, setNearView] = useState(bare);
  const frameRef = useRef<HTMLDivElement>(null);
  const rawId = useId();
  const aspect = MERMAID_ASPECTS[hashChart(chart)] ?? null;

  useEffect(() => {
    if (!mounted) return;
    const syncClass = () => {
      setDomDark(document.documentElement.classList.contains('dark'));
    };
    syncClass();
    const observer = new MutationObserver(syncClass);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [mounted]);

  useEffect(() => {
    if (bare || nearView) return;
    const el = frameRef.current;
    if (!el) return;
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
  }, [bare, nearView]);

  const effectiveTheme =
    domDark !== null ? (domDark ? 'dark' : 'light') : resolvedTheme === 'dark' ? 'dark' : 'light';
  const cacheKey = `${hashChart(chart)}:${effectiveTheme}:${track ?? 'shared'}`;
  const instanceId = `nr-mmd-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}-${effectiveTheme}`;

  const cachedSvg = mounted && nearView ? (svgCache.get(cacheKey) ?? null) : null;
  const activeSvgRaw = cachedSvg ?? (svgState?.key === cacheKey ? svgState.svg : null);
  const renderedSvg = activeSvgRaw ? applyInstanceId(activeSvgRaw, instanceId) : null;
  const activeError =
    cachedSvg || (svgState?.key === cacheKey)
      ? null
      : errorState?.key === cacheKey
        ? errorState.message
        : null;

  useEffect(() => {
    if (!mounted || !nearView) return;
    if (svgCache.has(cacheKey)) {
      onError?.(null);
      return;
    }

    let cancelled = false;
    const safeRenderId = `${instanceId}-${hashChart(chart)}`;

    const job = renderQueue.then(async () => {
      if (cancelled) return;
      try {
        const { default: mermaid } = await loadMermaid();
        const rootStyle = getComputedStyle(document.documentElement);
        const isDark = effectiveTheme === 'dark';

        const cardBg = resolveDsColorToHex(
          rootStyle,
          '--ds-card',
          isDark ? [24, 24, 29] : [255, 255, 255],
        );
        const elevatedBg = resolveDsColorToHex(
          rootStyle,
          '--ds-elevated',
          isDark ? [34, 34, 41] : [245, 245, 248],
          cardBg,
        );
        const fgText = resolveDsColorToHex(
          rootStyle,
          '--ds-fg',
          isDark ? [242, 242, 246] : [22, 22, 28],
          cardBg,
        );
        const lineStroke = resolveDsColorToHex(
          rootStyle,
          '--ds-fg-muted',
          isDark ? [168, 168, 182] : [96, 96, 112],
          cardBg,
        );
        const borderVar =
          track === 'fn'
            ? '--ds-fn'
            : track === 'cls'
              ? '--ds-cls'
              : '--ds-line-strong';
        const nodeBorder = resolveDsColorToHex(
          rootStyle,
          borderVar,
          isDark ? [115, 115, 130] : [132, 132, 148],
          cardBg,
        );
        const accentFill =
          track === 'fn'
            ? resolveDsColorToHex(
                rootStyle,
                '--ds-fn-wash',
                isDark ? [45, 31, 22] : [254, 242, 234],
                cardBg,
              )
            : track === 'cls'
              ? resolveDsColorToHex(
                  rootStyle,
                  '--ds-cls-wash',
                  isDark ? [38, 32, 52] : [242, 239, 250],
                  cardBg,
                )
              : cardBg;

        const computedSans =
          getComputedStyle(document.body).fontFamily.trim() || 'Inter, system-ui, sans-serif';

        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          fontFamily: computedSans,
          theme: 'base',
          themeVariables: {
            darkMode: isDark,
            background: cardBg,
            primaryColor: accentFill,
            primaryBorderColor: nodeBorder,
            primaryTextColor: fgText,
            secondaryColor: elevatedBg,
            secondaryBorderColor: nodeBorder,
            secondaryTextColor: fgText,
            tertiaryColor: elevatedBg,
            tertiaryBorderColor: nodeBorder,
            tertiaryTextColor: fgText,
            lineColor: lineStroke,
            textColor: fgText,
            nodeTextColor: fgText,
            titleColor: fgText,
            mainBkg: accentFill,
            nodeBorder,
            clusterBkg: elevatedBg,
            clusterBorder: nodeBorder,
            edgeLabelBackground: cardBg,
            noteBkgColor: elevatedBg,
            noteTextColor: fgText,
            noteBorderColor: nodeBorder,
            actorLineColor: lineStroke,
            activationBkgColor: accentFill,
            activationBorderColor: nodeBorder,
            actorBkg: cardBg,
            actorBorder: nodeBorder,
            actorTextColor: fgText,
            signalColor: lineStroke,
            signalTextColor: fgText,
          },
        });

        const inputFill = resolveDsColorToHex(rootStyle, '--ds-elevated', isDark ? [36, 36, 42] : [241, 238, 235], cardBg);
        const inputStroke = resolveDsColorToHex(rootStyle, '--ds-line-strong', isDark ? [92, 92, 102] : [180, 174, 168], cardBg);
        const gateFill = resolveDsColorToHex(rootStyle, '--ds-fn-wash', isDark ? [48, 32, 22] : [254, 241, 232], cardBg);
        const gateStroke = resolveDsColorToHex(rootStyle, '--ds-fn', isDark ? [244, 122, 47] : [241, 105, 19], cardBg);
        const gateText = resolveDsColorToHex(rootStyle, '--ds-fn-text', isDark ? [255, 184, 138] : [140, 52, 8], cardBg);
        const okFill = resolveDsColorToHex(rootStyle, '--ds-ok-wash', isDark ? [22, 44, 28] : [234, 247, 238], cardBg);
        const okStroke = resolveDsColorToHex(rootStyle, '--ds-ok', isDark ? [76, 201, 108] : [27, 128, 54], cardBg);
        const okText = resolveDsColorToHex(rootStyle, '--ds-ok-text', isDark ? [127, 224, 151] : [18, 92, 38], cardBg);
        const errFill = resolveDsColorToHex(rootStyle, '--ds-err-wash', isDark ? [50, 26, 24] : [253, 236, 236], cardBg);
        const errStroke = resolveDsColorToHex(rootStyle, '--ds-err', isDark ? [240, 106, 90] : [201, 42, 42], cardBg);
        const errText = resolveDsColorToHex(rootStyle, '--ds-err-text', isDark ? [251, 162, 151] : [155, 28, 28], cardBg);

        const rawChart = chart.replaceAll('\\n', '\n');
        const semanticClasses = [
          /:::input\b/.test(rawChart) && !/classDef\s+input\b/.test(rawChart)
            ? `classDef input fill:${inputFill},stroke:${inputStroke},color:${fgText}`
            : '',
          /:::gate\b/.test(rawChart) && !/classDef\s+gate\b/.test(rawChart)
            ? `classDef gate fill:${gateFill},stroke:${gateStroke},color:${gateText}`
            : '',
          /:::ok\b/.test(rawChart) && !/classDef\s+ok\b/.test(rawChart)
            ? `classDef ok fill:${okFill},stroke:${okStroke},color:${okText}`
            : '',
          /:::err\b/.test(rawChart) && !/classDef\s+err\b/.test(rawChart)
            ? `classDef err fill:${errFill},stroke:${errStroke},color:${errText}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');
        const finalChart = semanticClasses ? `${rawChart}\n${semanticClasses}` : rawChart;

        const { svg } = await mermaid.render(safeRenderId, finalChart);
        if (cancelled) return;
        const normalizedSvg = svg.replace(/max-width:\s*[^;"]+;?/g, '');
        svgCache.set(cacheKey, normalizedSvg);
        setSvgState({ key: cacheKey, svg: normalizedSvg });
        setErrorState(null);
        onError?.(null);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : 'Syntax error in Mermaid graph';
        setErrorState({ key: cacheKey, message });
        onError?.(message);
      }
    });

    renderQueue = job.catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [mounted, nearView, cacheKey, chart, effectiveTheme, instanceId, track, onError]);

  const loading = (
    <div
      className="flex items-center justify-center rounded-lg bg-[var(--ds-elevated)] p-6 text-xs text-[var(--ds-fg-muted)]"
      style={aspect ? { aspectRatio: aspect } : { minHeight: 160 }}
    >
      Rendering diagram...
    </div>
  );

  if (activeError && !bare) {
    return (
      <div className="my-4 rounded-xl border border-[var(--ds-err)] bg-[var(--ds-err-wash)] p-3.5 text-xs text-[var(--ds-err-text)]">
        Diagram render error: {activeError}
      </div>
    );
  }

  const svgScaleClass =
    bare && zoom === '100'
      ? '[&>svg]:mx-auto [&>svg]:h-auto [&>svg]:w-auto [&>svg]:max-w-none'
      : bare && zoom === '125'
        ? '[&>svg]:mx-auto [&>svg]:h-auto [&>svg]:w-[125%] [&>svg]:min-w-[1000px] [&>svg]:max-w-none'
        : '[&>svg]:mx-auto [&>svg]:h-auto [&>svg]:w-full [&>svg]:max-w-full';

  return (
    <div
      ref={frameRef}
      className={bare ? 'mermaid-diagram text-center' : 'mermaid-diagram my-6 overflow-x-auto text-center'}
      aria-label={label ?? 'Architecture diagram'}
    >
      {!mounted || !nearView || !renderedSvg ? (
        loading
      ) : (
        <div
          className={svgScaleClass}
          dangerouslySetInnerHTML={{ __html: renderedSvg }}
        />
      )}
    </div>
  );
}

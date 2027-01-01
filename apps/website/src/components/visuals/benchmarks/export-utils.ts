'use client';

export interface ExportTheme {
  readonly isDark: boolean;
  readonly page: string;
  readonly card: string;
  readonly elevated: string;
  readonly code: string;
  readonly line: string;
  readonly lineSubtle: string;
  readonly lineStrong: string;
  readonly winnerNeutralWash: string;
  readonly fg: string;
  readonly fgSecondary: string;
  readonly fgMuted: string;
  readonly fgSubtle: string;
  readonly fn: string;
  readonly fnText: string;
  readonly fnWash: string;
  readonly fnBorder: string;
  readonly cls: string;
  readonly clsText: string;
  readonly clsWash: string;
  readonly bun: string;
  readonly bunText: string;
  readonly bunWash: string;
  readonly ok: string;
  readonly okText: string;
  readonly okWash: string;
  readonly warn: string;
  readonly warnText: string;
  readonly info: string;
  readonly err: string;
}

export interface ExportMeta {
  readonly eyebrow: string;
  readonly title: string;
  readonly badges: readonly string[];
  readonly footerLeft: string;
  readonly footerRight?: string;
}

const CSS_COLOR_CACHE = new Map<string, string>();

function resolveCssColor(cssExpr: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const themeKey = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  const cacheKey = `${themeKey}:${cssExpr}`;
  const cached = CSS_COLOR_CACHE.get(cacheKey);
  if (cached) return cached;

  const probe = document.createElement('span');
  probe.style.position = 'fixed';
  probe.style.left = '-9999px';
  probe.style.top = '-9999px';
  probe.style.color = cssExpr;
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();

  if (!computed || computed === '') return fallback;

  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    CSS_COLOR_CACHE.set(cacheKey, computed);
    return computed;
  }
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  const alpha = Math.round((data[3] / 255) * 1000) / 1000;
  const resolved =
    alpha >= 0.999
      ? `rgb(${data[0]}, ${data[1]}, ${data[2]})`
      : `rgba(${data[0]}, ${data[1]}, ${data[2]}, ${alpha})`;

  CSS_COLOR_CACHE.set(cacheKey, resolved);
  return resolved;
}

export function getExportTheme(): ExportTheme {
  const isDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  const c = (token: string, fallbackDark: string, fallbackLight: string) =>
    resolveCssColor(`var(${token})`, isDark ? fallbackDark : fallbackLight);

  return {
    isDark,
    page: c('--ds-page', 'rgb(10, 12, 15)', 'rgb(252, 252, 253)'),
    card: c('--ds-card', 'rgb(21, 26, 33)', 'rgb(255, 255, 255)'),
    elevated: c('--ds-elevated', 'rgb(27, 34, 44)', 'rgb(245, 247, 250)'),
    code: c('--ds-code', 'rgb(16, 20, 27)', 'rgb(241, 244, 248)'),
    line: c('--ds-line', 'rgb(48, 57, 72)', 'rgb(217, 222, 230)'),
    lineSubtle: c('--ds-line-subtle', 'rgb(35, 43, 54)', 'rgb(231, 234, 240)'),
    lineStrong: c('--ds-line-strong', 'rgb(64, 77, 97)', 'rgb(198, 205, 216)'),
    winnerNeutralWash: resolveCssColor(
      isDark
        ? 'color-mix(in srgb, var(--ds-fg) 12%, var(--ds-card))'
        : 'color-mix(in srgb, var(--ds-fg) 9%, var(--ds-card))',
      isDark ? 'rgb(44, 52, 64)' : 'rgb(232, 235, 240)',
    ),
    fg: c('--ds-fg', 'rgb(244, 246, 248)', 'rgb(20, 22, 26)'),
    fgSecondary: c('--ds-fg-secondary', 'rgb(198, 203, 211)', 'rgb(61, 66, 74)'),
    fgMuted: c('--ds-fg-muted', 'rgb(154, 162, 174)', 'rgb(95, 102, 112)'),
    fgSubtle: c('--ds-fg-subtle', 'rgb(114, 122, 134)', 'rgb(142, 149, 159)'),
    fn: c('--ds-fn', 'rgb(241, 105, 19)', 'rgb(241, 105, 19)'),
    fnText: c('--ds-fn-text', 'rgb(255, 148, 64)', 'rgb(194, 65, 12)'),
    fnWash: c('--ds-fn-wash', 'rgba(241, 105, 19, 0.14)', 'rgba(241, 105, 19, 0.10)'),
    fnBorder: c('--ds-fn-border', 'rgba(241, 105, 19, 0.45)', 'rgba(241, 105, 19, 0.35)'),
    cls: c('--ds-cls', 'rgb(167, 139, 250)', 'rgb(124, 58, 237)'),
    clsText: c('--ds-cls-text', 'rgb(196, 181, 253)', 'rgb(109, 40, 217)'),
    clsWash: c('--ds-cls-wash', 'rgba(167, 139, 250, 0.14)', 'rgba(124, 58, 237, 0.09)'),
    bun: c('--ds-bun', 'rgb(52, 211, 153)', 'rgb(5, 150, 105)'),
    bunText: c('--ds-bun-text', 'rgb(110, 231, 183)', 'rgb(4, 120, 87)'),
    bunWash: c('--ds-bun-wash', 'rgba(52, 211, 153, 0.14)', 'rgba(5, 150, 105, 0.09)'),
    ok: c('--ds-ok', 'rgb(34, 197, 94)', 'rgb(22, 163, 74)'),
    okText: c('--ds-ok-text', 'rgb(74, 222, 128)', 'rgb(22, 101, 52)'),
    okWash: c('--ds-ok-wash', 'rgba(34, 197, 94, 0.14)', 'rgba(22, 163, 74, 0.09)'),
    warn: c('--ds-warn', 'rgb(251, 191, 36)', 'rgb(217, 119, 6)'),
    warnText: c('--ds-warn-text', 'rgb(252, 211, 77)', 'rgb(146, 64, 14)'),
    info: c('--ds-info', 'rgb(56, 189, 248)', 'rgb(2, 132, 199)'),
    err: c('--ds-err', 'rgb(248, 113, 113)', 'rgb(220, 38, 38)'),
  };
}

export function resolveFrameworkExportTone(
  id: string,
  t: ExportTheme,
): { bar: string; text: string; wash: string } {
  if (id === 'nextrush-bun' || id === 'nextrush-node' || id === 'nextrush') {
    return { bar: t.fn, text: t.fnText, wash: t.fnWash };
  }
  if (id === 'nextrush-bun-class' || id === 'nextrush-node-class' || id === 'nextrush-class') {
    return { bar: t.cls, text: t.clsText, wash: t.clsWash };
  }
  if (id === 'fastify') {
    return { bar: t.bun, text: t.bunText, wash: t.bunWash };
  }
  if (id === 'elysia-bun' || id === 'elysia' || id === 'elysia-aot') {
    return { bar: t.warn, text: t.warnText, wash: t.elevated };
  }
  if (id === 'hono-bun' || id === 'hono') {
    return { bar: t.info, text: t.info, wash: t.elevated };
  }
  if (id === 'nestjs-node' || id === 'nest') {
    return { bar: t.err, text: t.err, wash: t.elevated };
  }
  if (id === 'raw-bun' || id === 'raw-node' || id === 'node-http' || id === 'bun') {
    return { bar: t.fgMuted, text: t.fgSecondary, wash: t.elevated };
  }
  return { bar: t.fgSubtle, text: t.fgMuted, wash: t.elevated };
}

export function escXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const EXPORT_FONT_SANS =
  "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
export const EXPORT_FONT_MONO =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

export function wrapExportCardSvg(params: {
  readonly width: number;
  readonly bodyHeight: number;
  readonly meta: ExportMeta;
  readonly theme: ExportTheme;
  readonly bodySvg: string;
}): string {
  const { width, bodyHeight, meta, theme, bodySvg } = params;
  const padX = 36;
  const headerH = 112;
  const footerH = 48;
  const totalH = headerH + bodyHeight + footerH;

  let badgeX = padX;
  const badgeY = 72;
  const badgeParts: string[] = [];
  for (let i = 0; i < meta.badges.length; i++) {
    const label = meta.badges[i];
    const w = Math.max(54, Math.round(label.length * 7.2 + 22));
    const isFirst = i === 0;
    badgeParts.push(
      `<g transform="translate(${badgeX}, ${badgeY})">`,
      `<rect x="0" y="0" width="${w}" height="24" rx="6" fill="${isFirst ? theme.fnWash : theme.elevated}" stroke="${isFirst ? theme.fnBorder : theme.line}" stroke-width="1"/>`,
      `<text x="${w / 2}" y="15.5" text-anchor="middle" font-family="${EXPORT_FONT_MONO}" font-size="11.5" font-weight="600" fill="${isFirst ? theme.fnText : theme.fgSecondary}">${escXml(label)}</text>`,
      `</g>`,
    );
    badgeX += w + 8;
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalH}" viewBox="0 0 ${width} ${totalH}">`,
    `<rect x="0" y="0" width="${width}" height="${totalH}" rx="16" fill="${theme.card}"/>`,
    `<rect x="0.75" y="0.75" width="${width - 1.5}" height="${totalH - 1.5}" rx="15.5" fill="none" stroke="${theme.line}" stroke-width="1.5"/>`,
    `<rect x="0" y="0" width="${width}" height="4" rx="2" fill="${theme.fn}"/>`,
    `<rect x="0" y="4" width="${width}" height="${headerH - 4}" fill="${theme.page}"/>`,
    `<line x1="0" y1="${headerH}" x2="${width}" y2="${headerH}" stroke="${theme.line}" stroke-width="1"/>`,
    `<text x="${padX}" y="30" font-family="${EXPORT_FONT_MONO}" font-size="11" font-weight="700" letter-spacing="1.2" fill="${theme.fnText}">${escXml(meta.eyebrow.toUpperCase())}</text>`,
    `<text x="${width - padX}" y="30" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="11" font-weight="600" fill="${theme.fgSubtle}">NEXTRUSH v5</text>`,
    `<text x="${padX}" y="57" font-family="${EXPORT_FONT_SANS}" font-size="22" font-weight="700" fill="${theme.fg}">${escXml(meta.title)}</text>`,
    ...badgeParts,
    `<g transform="translate(0, ${headerH})">${bodySvg}</g>`,
    `<line x1="0" y1="${headerH + bodyHeight}" x2="${width}" y2="${headerH + bodyHeight}" stroke="${theme.lineSubtle}" stroke-width="1"/>`,
    `<rect x="0" y="${headerH + bodyHeight}" width="${width}" height="${footerH}" fill="${theme.page}"/>`,
    `<text x="${padX}" y="${headerH + bodyHeight + 29}" font-family="${EXPORT_FONT_MONO}" font-size="11" fill="${theme.fgSubtle}">${escXml(meta.footerLeft)}</text>`,
    `<text x="${width - padX}" y="${headerH + bodyHeight + 29}" text-anchor="end" font-family="${EXPORT_FONT_MONO}" font-size="11" font-weight="600" fill="${theme.fgMuted}">${escXml(meta.footerRight ?? 'nextrush.dev/docs/benchmarks')}</text>`,
    `</svg>`,
  ].join('');
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSvgString(svgString: string, filenameBase: string): void {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  triggerBlobDownload(blob, `${filenameBase}.svg`);
}

export async function downloadPngFromSvgString(
  svgString: string,
  filenameBase: string,
  scale = 2,
): Promise<void> {
  const widthMatch = svgString.match(/width="(\d+(?:\.\d+)?)"/);
  const heightMatch = svgString.match(/height="(\d+(?:\.\d+)?)"/);
  const width = widthMatch ? Number(widthMatch[1]) : 1100;
  const height = heightMatch ? Number(heightMatch[1]) : 640;

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      downloadSvgString(svgString, filenameBase);
      return;
    }
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (pngBlob) {
      triggerBlobDownload(pngBlob, `${filenameBase}.png`);
    } else {
      downloadSvgString(svgString, filenameBase);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function slugifyFilename(parts: readonly string[]): string {
  return parts
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

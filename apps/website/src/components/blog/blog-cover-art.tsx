import { Clock } from 'lucide-react';

export type CoverVariant = 'compiler' | 'release' | 'benchmarks' | 'security' | 'architecture';

export function resolveCoverVariant(tags: readonly string[], slug: string): CoverVariant {
  if (tags.includes('compiler') || slug.includes('ir-architecture')) return 'compiler';
  if (tags.includes('benchmarks') || slug.includes('5-0-release')) return 'release';
  if (tags.includes('security') || slug.includes('security') || slug.includes('auth')) return 'security';
  if (tags.includes('performance') || slug.includes('faster')) return 'benchmarks';
  return 'architecture';
}

export function primaryCategoryLabel(tags: readonly string[], slug: string): string {
  const variant = resolveCoverVariant(tags, slug);
  switch (variant) {
    case 'compiler':
      return 'Compiler';
    case 'release':
      return 'Release';
    case 'benchmarks':
      return 'Performance';
    case 'security':
      return 'Security';
    default:
      return 'Architecture';
  }
}

export function BlogCoverArt({
  variant,
  compact = false,
  flush = false,
}: {
  readonly variant: CoverVariant;
  readonly compact?: boolean;
  readonly flush?: boolean;
}) {
  const aspect = compact ? 'aspect-[16/10]' : 'aspect-[21/9]';
  const frameClass = flush
    ? 'border-b border-fd-border/70'
    : 'rounded-2xl border border-fd-border/70 shadow-sm';

  return (
    <div
      aria-hidden
      className={`relative w-full overflow-hidden bg-gradient-to-br from-zinc-950 via-zinc-900 to-stone-900 ${aspect} ${frameClass}`}
    >
      {/* Ambient editorial glow */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_70%_at_75%_20%,rgba(249,115,22,0.28),transparent_65%),radial-gradient(ellipse_65%_65%_at_18%_85%,rgba(251,146,60,0.16),transparent_70%)] transition-transform duration-500 ease-out group-hover:scale-105" />

      {/* Luminous architectural illustration */}
      <svg
        className="absolute inset-0 h-full w-full transition-transform duration-500 ease-out group-hover:scale-[1.03]"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 800 400"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <pattern id={`grid-${variant}-${compact ? 'sm' : 'lg'}`} width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="0.8" />
          </pattern>
        </defs>
        <rect width="800" height="400" fill={`url(#grid-${variant}-${compact ? 'sm' : 'lg'})`} />

        {variant === 'compiler' ? (
          <g fill="none" strokeWidth="2">
            <rect x="85" y="155" width="145" height="90" rx="14" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.28)" />
            <rect x="295" y="138" width="190" height="124" rx="16" fill="rgba(249,115,22,0.16)" stroke="#fb923c" strokeWidth="2.4" />
            <rect x="550" y="155" width="165" height="90" rx="14" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.28)" />
            <line x1="230" y1="200" x2="295" y2="200" stroke="#fb923c" strokeDasharray="5 5" />
            <line x1="485" y1="200" x2="550" y2="200" stroke="#fb923c" />
            <circle cx="390" cy="200" r="26" fill="rgba(249,115,22,0.24)" stroke="#fb923c" />
            <circle cx="390" cy="200" r="7" fill="#fed7aa" />
            <rect x="112" y="188" width="90" height="8" rx="4" fill="rgba(255,255,255,0.3)" />
            <rect x="112" y="206" width="60" height="8" rx="4" fill="rgba(255,255,255,0.16)" />
            <rect x="576" y="188" width="112" height="8" rx="4" fill="rgba(255,255,255,0.3)" />
            <rect x="576" y="206" width="76" height="8" rx="4" fill="rgba(249,115,22,0.45)" />
          </g>
        ) : null}

        {variant === 'release' ? (
          <g fill="none">
            <circle cx="570" cy="200" r="145" stroke="rgba(251,146,60,0.28)" strokeWidth="1.4" />
            <circle cx="570" cy="200" r="96" stroke="rgba(251,146,60,0.52)" strokeWidth="1.8" />
            <circle cx="570" cy="200" r="48" fill="rgba(249,115,22,0.22)" stroke="#fb923c" strokeWidth="2.4" />
            <path d="M 95 288 C 205 268, 285 118, 425 142 C 495 154, 535 192, 570 200" stroke="#fb923c" strokeWidth="3" />
            <circle cx="425" cy="142" r="7" fill="#fb923c" />
            <circle cx="570" cy="200" r="8" fill="#ffffff" />
          </g>
        ) : null}

        {variant === 'security' ? (
          <g fill="none">
            <path d="M 400 72 L 505 116 L 505 215 C 505 280, 450 322, 400 338 C 350 322, 295 280, 295 215 L 295 116 Z" fill="rgba(249,115,22,0.14)" stroke="#fb923c" strokeWidth="2.4" />
            <path d="M 400 108 L 472 138 L 472 210 C 472 256, 434 286, 400 298 C 366 286, 328 256, 328 210 L 328 138 Z" stroke="rgba(255,255,255,0.28)" strokeWidth="1.4" />
            <path d="M 370 204 L 392 226 L 434 180" stroke="#fed7aa" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ) : null}

        {variant === 'benchmarks' ? (
          <g>
            <rect x="135" y="248" width="94" height="76" rx="10" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
            <rect x="255" y="202" width="94" height="122" rx="10" fill="rgba(255,255,255,0.1)" stroke="rgba(255,255,255,0.26)" strokeWidth="1.5" />
            <rect x="375" y="152" width="94" height="172" rx="10" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.3)" strokeWidth="1.5" />
            <rect x="495" y="88" width="118" height="236" rx="12" fill="rgba(249,115,22,0.26)" stroke="#fb923c" strokeWidth="2.4" />
          </g>
        ) : null}

        {variant === 'architecture' ? (
          <g fill="none">
            <rect x="145" y="104" width="510" height="48" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.28)" strokeWidth="1.6" />
            <rect x="185" y="176" width="430" height="48" rx="12" fill="rgba(249,115,22,0.18)" stroke="#fb923c" strokeWidth="2.4" />
            <rect x="225" y="248" width="350" height="48" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.28)" strokeWidth="1.6" />
          </g>
        ) : null}
      </svg>

      {/* Subtle corner emblem */}
      <div className="absolute right-4 bottom-3 flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-200 backdrop-blur-sm">
        <span className="h-1.5 w-1.5 rounded-full bg-fd-primary" />
        NextRush Engineering
      </div>
    </div>
  );
}

export function BlogAuthorByline({
  author,
  date,
  formattedDate,
  readingMinutes,
  compact = false,
}: {
  readonly author: string;
  readonly date: string;
  readonly formattedDate: string;
  readonly readingMinutes: number;
  readonly compact?: boolean;
}) {
  const initials = author
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="flex items-center gap-3">
      <div
        aria-hidden
        className={`flex shrink-0 items-center justify-center rounded-full border border-fd-primary/35 bg-fd-primary/15 font-mono font-bold text-fd-primary ${
          compact ? 'h-8 w-8 text-[11px]' : 'h-10 w-10 text-xs'
        }`}
      >
        {initials || 'NR'}
      </div>
      <div className="min-w-0">
        <p className={`truncate font-semibold text-fd-foreground ${compact ? 'text-xs' : 'text-sm'}`}>
          {author}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-fd-muted-foreground">
          <time dateTime={date}>{formattedDate}</time>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3 opacity-75" aria-hidden />
            {readingMinutes} min read
          </span>
        </div>
      </div>
    </div>
  );
}

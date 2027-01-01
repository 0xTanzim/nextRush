import { type InferPageType, loader } from 'fumadocs-core/source';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineCollections, defineDocs } from 'fumadocs-mdx/macro';
import { i18n } from '@/lib/i18n';
import { createElement } from 'react';
import { z } from 'zod';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BadgeCheck,
  Blocks,
  BookOpen,
  Boxes,
  Building2,
  Code2,
  Compass,
  Gauge,
  Home,
  Inbox,
  KeyRound,
  Layers,
  LayoutTemplate,
  LifeBuoy,
  Network,
  Radio,
  Rocket,
  Server,
  ShieldCheck,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    async: true,
    schema: pageSchema.extend({
      package: z.string().optional(),
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
      readingTime: z.string().optional(),
      prerequisites: z.union([z.string(), z.array(z.string())]).optional(),
      keywords: z.array(z.string()).default([]),
      seeAlso: z.array(z.string()).default([]),
      status: z.enum(['draft', 'review', 'stable', 'deprecated']).optional(),
    }),
    postprocess: {
      includeProcessedMarkdown: {
        headingIds: true,
        filterElement: (node) => {
          if (node.type === 'mdxjsEsm') {
            return false;
          }

          if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
            return 'children-only';
          }

          return true;
        },
      },
    },
  },
  meta: {
    schema: metaSchema.extend({
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
      learningPath: z.array(z.string()).optional(),
      seeAlso: z.array(z.string()).optional(),
      references: z.array(z.string()).optional(),
    }),
  },
});

const skillsCollection = defineCollections({
  type: 'doc',
  dir: 'content/skills',
  schema: pageSchema.extend({
    skillName: z.string(),
    package: z.string().optional(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
    tags: z.array(z.string()).default([]),
  }),
});

const blogCollection = defineCollections({
  type: 'doc',
  dir: 'content/blog',
  schema: pageSchema.extend({
    author: z.string(),
    date: z.string(),
    tags: z.array(z.string()).default([]),
  }),
});

const REFERENCE_ICONS: Record<string, LucideIcon> = {
  Boxes,
  Building2,
  Gauge,
  Home,
  Inbox,
  KeyRound,
  ShieldCheck,
  BadgeCheck,
  LayoutTemplate,
  Activity,
  Radio,
  BookOpen,
  Blocks,
  Server,
  Wrench,
  Rocket,
  Layers,
  Compass,
  Code2,
  LifeBuoy,
  ArrowLeftRight,
  Users,
  Network,
  AlertTriangle,
};

export const source = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
  i18n,
  icon(name) {
    if (name && name in REFERENCE_ICONS) return createElement(REFERENCE_ICONS[name]);
  },
  plugins: [],
});

export const skillsSource = loader({
  baseUrl: '/skills',
  source: skillsCollection.toFumadocsSource(),
});

export const blogSource = loader({
  baseUrl: '/blog',
  source: blogCollection.toFumadocsSource(),
});

const VISUAL_LLM_SPECS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /<(RequestFlightVisualizer|MotionStage)\b[^>]*\/>/g,
    '> **Visual Contract (Request Flight):** Incoming Request flows through Runtime Ingress (Bun #1 -> Node #2 -> Edge #3 -> Lambda #4 -> Deno #5) -> Middleware Onion (in) -> Segment Trie Router O(depth) -> Handler & Validation -> Middleware Onion (out). Early 401/403 short-circuits bypass Trie and Handler.',
  ],
  [
    /<SegmentTrieVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Segment Trie Router):** Splits URL into slash-separated segments and walks a branching trie in O(depth). Priority order is always Static (#1) > Parameter with optional `<int>`/`<uuid>` constraint (#2) > Wildcard `*` (#3). Constraint rejections return 404 before any handler executes.',
  ],
  [
    /<MiddlewareOnionVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Middleware Onion):** Each middleware executes code before `await next()` on the way IN and after `await next()` on the way OUT in reverse order. Mount logging outermost so 401/403 short-circuits still unwind through it. Omitting `await next()` and returning nothing halts the pipeline.',
  ],
  [
    /<DiScopeVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Class-Based DI Scopes):** Controllers declare `static readonly inject = [Service] as const` (zero `reflect-metadata`). Singleton services share one warm instance across requests; Request-scoped services allocate one isolated instance per request and invoke `onDispose()` on response completion.',
  ],
  [
    /<SseStreamVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (SSE & AbortSignal):** `ctx.sse()` streams chunked `text/event-stream` frames. Client disconnects abort `ctx.request.signal` immediately to stop upstream work with zero timer leaks; clients reconnect using `Last-Event-ID`.',
  ],
  [
    /<ContextAnatomyVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Context Anatomy):** Raw HTTP Request maps to `ctx.params`, lazy `ctx.query`, case-insensitive `ctx.get(header)` (never `ctx.headers.get()`), bounded `await ctx.jsonBody()`, and standard Web `Response` helpers such as `ctx.status(201).json(data)`.',
  ],
  [
    /<ErrorShieldVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Error Envelope `nextrush.error.v1`):** Unified error boundary catches middleware and handler throws. Development includes actionable `fix` hints; Production strips `fix`, stack traces, and internal hostnames while preserving `schema`, `code`, `status`, and `traceId`.',
  ],
  [
    /<ValidationGateVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Standard Schema Validation):** Untrusted JSON is validated before the handler runs using Zod/Valibot Standard Schema. Invalid payloads return HTTP 400 `VALIDATION_ERROR` with exact field pointers; valid payloads pass narrowed TypeScript types to the handler.',
  ],
  [
    /<ClassPipelineVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Class-Based Execution Order):** Exact pipeline order is Middleware -> `@UseGuards` -> `@UseInterceptors` (before) -> Controller Handler -> `@UseInterceptors` (after) -> `@UseFilters` (`@Catch`). Guard 403 rejections skip Interceptors and jump directly to Exception Filters.',
  ],
  [
    /<RuntimeAdapterVisualizer\b[^>]*\/>/g,
    '> **Visual Contract (Multi-Runtime Adapters):** One portable `toFetchHandler(app)` core (`nextrush/fetch`) runs across Bun (#1 native `Bun.serve`), Node >= 24 (`serve(app)`), Edge Workers (`export default { fetch: toFetchHandler(app) }`), AWS Lambda (`createLambdaHandler(app)`), and Deno (#5 `Deno.serve`). L1 core packages contain zero `node:*` imports.',
  ],
  [
    /<InstallPill\b[^>]*\/>/g,
    '```bash\nbun add nextrush   # or: pnpm add nextrush | npm install nextrush | yarn add nextrush\n```',
  ],
  [
    /<TerminalPreview\b[^>]*\/>/g,
    '> **CLI Contract:** NextRush CLI supports human-readable `--plain` tables and deterministic JSON output (`nextrush.dev.v1`, `nextrush.routes.v1`, `nextrush.error.v1`, `nextrush.diff.v1`) with real non-zero exit codes on errors.',
  ],
  [
    /<TerminalRun\b[\s\S]*?\/>/g,
    '> **Run Command:** Execute the example with Bun and inspect the expected JSON output and status codes.',
  ],
  [
    /<CodeWorkbench\b[^>]*\/>/g,
    '> **Pure Track Contract:** Choose either `ƒ Functional` (`createApp`, `createRouter`, `(ctx, next)`) or `@ Class-Based` (`nextrush/class`, `@Controller`, `static readonly inject`). Keep each project on one pure track.',
  ],
  [
    /<DiagramFrame\b[\s\S]*?\/>/g,
    '> **Diagram Contract:** Architecture diagram framed with strict Mermaid rendering, explicit zoom controls, and plain-text AX fallback.',
  ],
  [
    /<PipelineStepper\b[\s\S]*?\/>/g,
    '> **Pipeline Stepper Contract:** Ordered execution stages with non-color state indicators (`pending`, `active`, `done`, `bypassed`, `error`) and short-circuit detour routing.',
  ],
  [
    /<PatternCompare\b[\s\S]*?\/>/g,
    '> **Pattern Comparison Contract:** Side-by-side Avoid vs Use guidance detailing exact failure modes and recommended NextRush API usage.',
  ],
  [
    /<ApiTable\b[\s\S]*?\/>/g,
    '> **API Reference Table Contract:** Structured Member, Type, Default, and Behavior signatures for the documented NextRush surface.',
  ],
  [
    /<AnatomyCanvas\b[\s\S]*?\/>/g,
    '> **Code Anatomy Contract:** Numbered callouts linking each handler line to its runtime, security, or routing responsibility.',
  ],
  [
    /<ProjectExplorer\b[\s\S]*?\/>/g,
    '> **Project Structure Contract:** Track-pure file layout showing module ownership and import direction for Functional (`nextrush`) vs Class-Based (`nextrush/class`).',
  ],
  [
    /<SearchPreview\b[\s\S]*?\/>/g,
    '> **Documentation Search Contract:** Scoped Cmd+K search across Functional, Class-Based, Reference, and `NR_*` error codes.',
  ],
  [
    /<ProseSpecimen\b[\s\S]*?\/>/g,
    '> **Editorial Copy Contract:** 64ch reading measure, sentence-case headings, two-tier inline code, and zero filler prose.',
  ],
  [
    /<ContractStrip\b[\s\S]*?\/>/g,
    '> **HTTP Wire Contract:** Synchronized Wire Request -> NextRush Handler -> Wire Response mapping for path params, headers, status, and JSON payloads.',
  ],
  [
    /<RuntimeDiffStrip\b[\s\S]*?\/>/g,
    '> **Runtime Boot Delta Contract:** Single-line entrypoint switching across Bun (#1), Node >= 24 (#2), Edge (#3), Lambda (#4), and Deno (#5) with identical handlers.',
  ],
  [
    /<LookupTraceCompare\b[\s\S]*?\/>/g,
    '> **Route Lookup Comparison Contract:** Compares O(depth) Segment Trie hops against linear flat-scan checks across mounted routes.',
  ],
];

function extractDiagramFallbacks(rawMarkdown: string): string[] {
  const results: string[] = [];
  const tagRe = /<DiagramFrame\b([\s\S]*?)(?:\/>|<\/DiagramFrame>)/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(rawMarkdown)) !== null) {
    const attrs = match[1] ?? '';
    const title = attrs.match(/\btitle="([^"]+)"/)?.[1];
    const fallback = attrs.match(/\baxFallback=(?:"([^"]+)"|\{`([\s\S]*?)`\})/)?.[1]
      ?? attrs.match(/\baxFallback=\{`([\s\S]*?)`\}/)?.[1];
    if (fallback) {
      results.push(
        `> **Diagram Fallback${title ? ` (${title})` : ''}:** ${fallback.replace(/\s+/g, ' ').trim()}`,
      );
    }
  }
  return results;
}

const VERDICT_LLM_LABELS: Readonly<Record<string, string>> = {
  use: 'Use when',
  avoid: 'Avoid when',
  alt: 'Alternative',
};

function readJsxAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\`([\\s\\S]*?)\`\\})`);
  const match = attrs.match(re);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value?.replace(/\s+/g, ' ').trim() || undefined;
}

function normalizeInlineBlockBody(body: string): string {
  return body.replace(/\s+/g, ' ').trim();
}

function convertVisualBlocksToMarkdown(input: string): string {
  let next = input;

  next = next.replace(
    /^[ \t]*<ConceptCard\b([^>]*?)(?:\/>|>([\s\S]*?)<\/ConceptCard>)[ \t]*$/gm,
    (_m, attrs: string, body = '') => {
      const title = readJsxAttr(attrs, 'title') ?? 'Concept';
      const badge = readJsxAttr(attrs, 'badge');
      const code = readJsxAttr(attrs, 'code');
      const cleanBody = normalizeInlineBlockBody(body);
      const badgePrefix = badge ? `[${badge}] ` : '';
      const codeSuffix = code ? ` (\`${code}\`)` : '';
      return `- **${badgePrefix}${title}**${codeSuffix}${cleanBody ? `: ${cleanBody}` : ''}`;
    },
  );

  next = next.replace(
    /^[ \t]*<StepFlowItem\b([^>]*?)(?:\/>|>([\s\S]*?)<\/StepFlowItem>)[ \t]*$/gm,
    (_m, attrs: string, body = '') => {
      const step = readJsxAttr(attrs, 'step');
      const title = readJsxAttr(attrs, 'title') ?? 'Step';
      const cleanBody = normalizeInlineBlockBody(body);
      const prefix = step ? `${step}. ` : '- ';
      return `${prefix}**${title}**${cleanBody ? `: ${cleanBody}` : ''}`;
    },
  );

  next = next.replace(
    /^[ \t]*<CheckItem\b([^>]*?)(?:\/>|>([\s\S]*?)<\/CheckItem>)[ \t]*$/gm,
    (_m, _attrs: string, body = '') => {
      const cleanBody = normalizeInlineBlockBody(body);
      return cleanBody ? `- ${cleanBody}` : '';
    },
  );

  next = next.replace(
    /^[ \t]*<TradeoffCard\b([^>]*?)(?:\/>|>([\s\S]*?)<\/TradeoffCard>)[ \t]*$/gm,
    (_m, attrs: string, body = '') => {
      const kind = readJsxAttr(attrs, 'kind') ?? 'benefits';
      const label =
        readJsxAttr(attrs, 'label') ??
        (kind === 'costs'
          ? 'Costs'
          : kind === 'alternatives'
            ? 'Alternatives'
            : kind === 'chosen'
              ? 'Why NextRush chose this'
              : 'Benefits');
      const cleanBody = normalizeInlineBlockBody(body);
      return `**${label}:**\n${cleanBody}`;
    },
  );

  next = next.replace(
    /^[ \t]*<DecisionCard\b([^>]*?)(?:\/>|>([\s\S]*?)<\/DecisionCard>)[ \t]*$/gm,
    (_m, attrs: string, body = '') => {
      const verdictKey = readJsxAttr(attrs, 'verdict') ?? 'use';
      const pillLabel = readJsxAttr(attrs, 'pillLabel');
      const verdictLabel = pillLabel ?? VERDICT_LLM_LABELS[verdictKey] ?? 'Use when';
      const title = readJsxAttr(attrs, 'title');
      const bestFor = readJsxAttr(attrs, 'bestFor');
      const cleanBody = normalizeInlineBlockBody(body);
      const heading = title ? ` ${title}` : '';
      const bestForSuffix = bestFor ? ` (best for: \`${bestFor}\`)` : '';
      return `- **[${verdictLabel}]${heading}**${bestForSuffix}${cleanBody ? `: ${cleanBody}` : ''}`;
    },
  );

  next = next.replace(
    /^[ \t]*<DisclosureItem\b([^>]*?)(?:\/>|>([\s\S]*?)<\/DisclosureItem>)[ \t]*$/gm,
    (_m, attrs: string, body = '') => {
      const title = readJsxAttr(attrs, 'title') ?? 'Note';
      const cleanBody = normalizeInlineBlockBody(body);
      return `- **${title}**${cleanBody ? `: ${cleanBody}` : ''}`;
    },
  );

  next = next.replace(
    /<div\b[^>]*\bclassName=[^>]*>\s*((?:<DocHeroPill\b[^>]*>[\s\S]*?<\/DocHeroPill>\s*)+)<\/div>/g,
    (_m, inner: string) => {
      const pills = Array.from(
        inner.matchAll(/<DocHeroPill\b[^>]*>([\s\S]*?)<\/DocHeroPill>/g),
        (match) => normalizeInlineBlockBody(match[1] ?? ''),
      )
        .filter(Boolean)
        .map((label) => `\`${label}\``);
      return pills.length > 0 ? pills.join(', ') : '';
    },
  );

  next = next.replace(
    /<DocHeroPill\b[^>]*>([\s\S]*?)<\/DocHeroPill>/g,
    (_m, body: string) => {
      const label = normalizeInlineBlockBody(body);
      return label ? `\`${label}\`` : '';
    },
  );

  next = next.replace(
    /^[ \t]*<\/?(?:DocHero|CheckListCard|TradeoffGrid|ConceptCards|StepFlow|DecisionCards|DisclosureList)\b[^>]*>[ \t]*$/gm,
    '',
  );

  return next;
}

export type LLMTrackFilter = 'fn' | 'cls';

const TRACK_PANEL_LABELS: Readonly<Record<LLMTrackFilter, string>> = {
  fn: '### Functional (nextrush)',
  cls: '### Class-Based (nextrush/class)',
};

function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '');
}

export function estimateReadingMinutes(rawMarkdown: string): number {
  const withoutFrontmatter = stripFrontmatter(rawMarkdown);
  const cleaned = withoutFrontmatter
    .replace(/^\s*(?:import|export)\s.+$/gm, ' ')
    .replace(/```[^\n]*\n([\s\S]*?)```/g, ' $1 ')
    .replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?\/?>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`|~=-]+/g, ' ');
  const words = cleaned.match(/\S+/g)?.length ?? 0;
  return Math.max(2, Math.ceil(words / 220));
}

function stripIndentPrefix(line: string, indent: string): string {
  if (!indent || !line.startsWith(indent)) return line;
  return line.slice(indent.length);
}

function processTrackTags(markdown: string, trackFilter?: LLMTrackFilter): string {
  if (!markdown.includes('<TrackCodeTabs') && !markdown.includes('<TrackPanel')) {
    return markdown;
  }

  const lines = markdown.split(/\r?\n/);
  const output: string[] = [];
  let inFence: { readonly char: '`' | '~'; readonly length: number } | null = null;
  let activePanel: {
    readonly track: LLMTrackFilter;
    readonly drop: boolean;
    readonly indent: string;
  } | null = null;

  for (const line of lines) {
    if (inFence) {
      const candidate = activePanel ? stripIndentPrefix(line, activePanel.indent) : line;
      if (!activePanel?.drop) {
        output.push(candidate);
      }
      const closeMatch = candidate.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === inFence.char &&
        closeMatch[1].length >= inFence.length
      ) {
        inFence = null;
      }
      continue;
    }

    const strippedForCheck = activePanel ? stripIndentPrefix(line, activePanel.indent) : line;

    const singleLinePanel = strippedForCheck.match(
      /^\s*<TrackPanel\b([^>]*)>([\s\S]*?)<\/TrackPanel\s*>\s*$/,
    );
    if (singleLinePanel) {
      const rawTrack = readJsxAttr(singleLinePanel[1] ?? '', 'track');
      if (rawTrack === 'fn' || rawTrack === 'cls') {
        if (trackFilter === undefined || trackFilter === rawTrack) {
          if (trackFilter === undefined) {
            output.push('', TRACK_PANEL_LABELS[rawTrack], '');
          }
          const body = (singleLinePanel[2] ?? '').trim();
          if (body) output.push(body);
          output.push('');
        }
        continue;
      }
    }

    if (/^\s*<\/?TrackCodeTabs\b[^>]*\/?>\s*$/.test(line)) {
      continue;
    }

    if (/^\s*<TrackPanel\b[^>]*\/>\s*$/.test(line)) {
      continue;
    }

    const openPanelMatch = line.match(/^([ \t]*)<TrackPanel\b([^>]*)>\s*$/);
    if (openPanelMatch) {
      const rawTrack = readJsxAttr(openPanelMatch[2] ?? '', 'track');
      if (rawTrack === 'fn' || rawTrack === 'cls') {
        const drop = trackFilter !== undefined && trackFilter !== rawTrack;
        activePanel = { track: rawTrack, drop, indent: openPanelMatch[1] ?? '' };
        if (!drop && trackFilter === undefined) {
          output.push('', TRACK_PANEL_LABELS[rawTrack], '');
        }
        continue;
      }
    }

    if (/^\s*<\/TrackPanel\s*>\s*$/.test(line)) {
      if (activePanel !== null) {
        const wasDropped = activePanel.drop;
        activePanel = null;
        if (!wasDropped) {
          output.push('');
        }
        continue;
      }
      continue;
    }

    const fenceMatch = strippedForCheck.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      inFence = {
        char: fenceMatch[1][0] as '`' | '~',
        length: fenceMatch[1].length,
      };
      if (!activePanel?.drop) {
        output.push(strippedForCheck);
      }
      continue;
    }

    if (!activePanel?.drop) {
      output.push(strippedForCheck);
    }
  }

  return output.join('\n');
}

export function sanitizeLLMMarkdown(markdown: string, trackFilter?: LLMTrackFilter): string {
  const withTracksProcessed = processTrackTags(markdown, trackFilter);
  const segments = withTracksProcessed.split(/(```[\s\S]*?```)/g);

  const sanitized = segments.map((segment, index) => {
    if (index % 2 === 1 && segment.startsWith('```')) {
      return segment;
    }

    let next = convertVisualBlocksToMarkdown(segment);
    for (const [pattern, replacement] of VISUAL_LLM_SPECS) {
      next = next.replace(pattern, `\n\n${replacement}\n\n`);
    }

    return next
      .replace(/<Mermaid[\s\S]*?\/>/g, '')
      .replace(/^\s*<[A-Z][A-Za-z0-9]*(?:\s[\s\S]*?)?\/?>\s*$/gm, '')
      .replace(/^\s*<\/[A-Z][A-Za-z0-9]*>\s*$/gm, '')
      .replace(/^\s*(import|export)\s.+$/gm, '');
  });

  return sanitized
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractVisualContracts(rawMarkdown: string): string {
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const fallback of extractDiagramFallbacks(rawMarkdown)) {
    if (!seen.has(fallback)) {
      seen.add(fallback);
      matched.push(fallback);
    }
  }
  for (const [pattern, replacement] of VISUAL_LLM_SPECS) {
    pattern.lastIndex = 0;
    if (pattern.test(rawMarkdown) && !seen.has(replacement)) {
      seen.add(replacement);
      matched.push(replacement);
    }
  }
  return matched.join('\n\n');
}

export async function getLLMText(
  page: InferPageType<typeof source>,
  trackFilter?: LLMTrackFilter,
) {
  const raw = await page.data.getText('raw');
  const hasTrackPanels = raw.includes('<TrackPanel') || raw.includes('<TrackCodeTabs');

  let base: string;
  if (hasTrackPanels) {
    base = stripFrontmatter(raw);
  } else {
    const processed = await page.data.getText('processed');
    base = processed.trim() ? processed : stripFrontmatter(raw);
  }

  const cleaned = sanitizeLLMMarkdown(base, trackFilter);
  const contracts = extractVisualContracts(raw);
  const diagramFallbacks = extractDiagramFallbacks(raw);
  const sections: string[] = [];

  if (contracts && !cleaned.includes('Visual Contract (')) {
    sections.push(`## Interactive Visual Contracts\n\n${contracts}`);
  } else if (diagramFallbacks.length > 0 && !cleaned.includes('Diagram Fallback')) {
    const uniqueFallbacks = [...new Set(diagramFallbacks)];
    sections.push(`## Diagram Fallbacks\n\n${uniqueFallbacks.join('\n\n')}`);
  }

  const contractSection = sections.length > 0 ? `\n\n${sections.join('\n\n')}` : '';

  return `# ${page.data.title}

${cleaned}${contractSection}`;
}

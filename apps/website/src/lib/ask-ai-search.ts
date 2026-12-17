import { create, insertMultiple, search } from '@orama/orama';

export interface AskAiIndexEntry {
  url: string;
  title: string;
  description: string;
  content: string;
}

export interface AskAiResult {
  url: string;
  title: string;
  description: string;

  excerpt: string;
  score: number;
}

let indexPromise: Promise<AskAiIndexEntry[]> | null = null;

function loadIndex(basePath: string): Promise<AskAiIndexEntry[]> {
  indexPromise ??= fetch(`${basePath}/ask-ai-index.json`).then(async (res) => {
    if (!res.ok) {
      throw new Error(`Failed to load Ask AI index: ${res.status}`);
    }
    return (await res.json()) as AskAiIndexEntry[];
  });

  return indexPromise;
}

function cleanMarkdown(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/[*_~>]/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildExcerpt(rawContent: string, query: string, radius = 220): string {
  const content = cleanMarkdown(rawContent);
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 2);

  const lower = content.toLowerCase();
  let matchIndex = -1;

  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (matchIndex === -1 || found < matchIndex)) {
      matchIndex = found;
    }
  }

  const center = matchIndex === -1 ? 0 : matchIndex;
  let start = Math.max(0, Math.floor(center - radius / 2));
  let end = Math.min(content.length, start + radius);

  if (start > 0) {
    const nextSpace = content.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < center) start = nextSpace + 1;
  }
  if (end < content.length) {
    const prevSpace = content.lastIndexOf(' ', end);
    if (prevSpace > start) end = prevSpace;
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < content.length ? '…' : '';

  return `${prefix}${content.slice(start, end).trim()}${suffix}`;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'how', 'what', 'when',
  'where', 'why', 'who', 'which', 'i', 'you', 'to', 'of', 'in', 'on', 'for', 'with', 'and',
  'or', 'can', 'could', 'should', 'would', 'my', 'me', 'it', 'this', 'that', 'add', 'use',
  'get', 'set',
]);

function toSearchTerm(query: string): string {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 1 && !STOPWORDS.has(term));

  return terms.length > 0 ? terms.join(' ') : query;
}

export async function askAi(query: string, basePath: string): Promise<AskAiResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const entries = await loadIndex(basePath);
  const term = toSearchTerm(trimmed);

  const db = create({
    schema: {
      url: 'string',
      title: 'string',
      description: 'string',
      content: 'string',
    } as const,
  });

  await insertMultiple(db, entries);

  const results = await search(db, {
    term,
    properties: ['title', 'description', 'content'],
    limit: 5,
    boost: { title: 3, description: 2, content: 1 },
  });

  return results.hits.map((hit) => ({
    url: hit.document.url,
    title: hit.document.title,
    description: hit.document.description,
    excerpt: buildExcerpt(hit.document.content, term),
    score: hit.score,
  }));
}

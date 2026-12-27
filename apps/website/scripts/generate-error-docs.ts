import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_CATALOG, type ErrorCatalogEntry } from '../../../packages/errors/src/catalog';

type ErrorCategory = '4xx' | '5xx';

interface ErrorEnvelopeExample {
  readonly schema: 'nextrush.error.v1';
  readonly error: string;
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly traceId: string;
  readonly fix?: string;
  readonly docs?: string;
  readonly details?: {
    readonly issues: readonly {
      readonly path: readonly string[];
      readonly code: string;
      readonly message: string;
    }[];
  };
}

interface GeneratedErrorEntry {
  readonly code: string;
  readonly status: number;
  readonly title: string;
  readonly category: ErrorCategory;
  readonly fix: string;
  readonly docs: string;
  readonly examples: {
    readonly dev: ErrorEnvelopeExample;
    readonly prod: ErrorEnvelopeExample;
  };
}

interface GeneratedErrorCatalog {
  readonly schema: 'nextrush.error-catalog.v1';
  readonly errorEnvelopeSchema: 'nextrush.error.v1';
  readonly generatedFrom: 'packages/errors/src/catalog.ts';
  readonly count: number;
  readonly counts: {
    readonly client4xx: number;
    readonly server5xx: number;
  };
  readonly errors: readonly GeneratedErrorEntry[];
}

const TRACE_ID = 'tr_01j9x7k4m2n8p3q5';

function toErrorClassName(entry: ErrorCatalogEntry): string {
  const words = entry.title
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase());
  const base = words.join('');
  return base.endsWith('Error') ? base : `${base}Error`;
}

function buildEntry(entry: ErrorCatalogEntry): GeneratedErrorEntry {
  const category: ErrorCategory = entry.status >= 500 ? '5xx' : '4xx';
  const errorName = entry.code === 'VALIDATION_ERROR' ? 'ValidationError' : toErrorClassName(entry);
  const validationDetails =
    entry.code === 'VALIDATION_ERROR'
      ? {
          issues: [
            {
              path: ['email'],
              code: 'invalid_string',
              message: 'Invalid email address',
            },
          ],
        }
      : undefined;

  const dev: ErrorEnvelopeExample = {
    schema: 'nextrush.error.v1',
    error: errorName,
    code: entry.code,
    message:
      entry.code === 'INTERNAL_ERROR' || entry.code === 'INTERNAL_SERVER_ERROR'
        ? 'ECONNREFUSED 10.0.1.42:5432'
        : entry.title,
    status: entry.status,
    traceId: TRACE_ID,
    fix: entry.fix,
    docs: entry.docs,
    ...(validationDetails ? { details: validationDetails } : {}),
  };

  const prod: ErrorEnvelopeExample =
    category === '5xx'
      ? {
          schema: 'nextrush.error.v1',
          error: errorName,
          code: entry.code,
          message: 'Internal Server Error',
          status: entry.status,
          traceId: TRACE_ID,
        }
      : {
          schema: 'nextrush.error.v1',
          error: errorName,
          code: entry.code,
          message: entry.title,
          status: entry.status,
          traceId: TRACE_ID,
          fix: entry.fix,
          docs: entry.docs,
          ...(validationDetails ? { details: validationDetails } : {}),
        };

  return {
    code: entry.code,
    status: entry.status,
    title: entry.title,
    category,
    fix: entry.fix,
    docs: entry.docs,
    examples: { dev, prod },
  };
}

function generateCatalog(): GeneratedErrorCatalog {
  const entries = Object.values(ERROR_CATALOG).toSorted((a, b) =>
    a.status === b.status ? a.code.localeCompare(b.code) : a.status - b.status,
  );
  const errors = entries.map(buildEntry);
  const client4xx = errors.filter((item) => item.category === '4xx').length;
  const server5xx = errors.filter((item) => item.category === '5xx').length;

  return {
    schema: 'nextrush.error-catalog.v1',
    errorEnvelopeSchema: 'nextrush.error.v1',
    generatedFrom: 'packages/errors/src/catalog.ts',
    count: errors.length,
    counts: { client4xx, server5xx },
    errors,
  };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../public/errors.json');
const checkOnly = process.argv.includes('--check');

const catalog = generateCatalog();
const rendered = `${JSON.stringify(catalog, null, 2)}\n`;

if (checkOnly) {
  if (!existsSync(OUT)) {
    console.error(`[errors-catalog] missing ${OUT}; run bun apps/website/scripts/generate-error-docs.ts`);
    process.exit(1);
  }
  const existing = readFileSync(OUT, 'utf8');
  if (existing !== rendered) {
    console.error(
      `[errors-catalog] stale ${OUT}; run bun apps/website/scripts/generate-error-docs.ts to regenerate`,
    );
    process.exit(1);
  }
  console.log(
    `[errors-catalog] ok ${OUT} (${catalog.count} codes: ${catalog.counts.client4xx} 4xx, ${catalog.counts.server5xx} 5xx)`,
  );
  process.exit(0);
}

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, rendered);
console.log(
  `[errors-catalog] wrote ${OUT} (${catalog.count} codes: ${catalog.counts.client4xx} 4xx, ${catalog.counts.server5xx} 5xx)`,
);

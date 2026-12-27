import { type InferPageType, loader } from 'fumadocs-core/source';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineCollections, defineDocs } from 'fumadocs-mdx/macro';
import { i18n } from '@/lib/i18n';
import { createElement } from 'react';
import { z } from 'zod';
import {
  Activity,
  BadgeCheck,
  Blocks,
  BookOpen,
  Boxes,
  Inbox,
  LayoutTemplate,
  Radio,
  Server,
  ShieldCheck,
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
  Inbox,
  ShieldCheck,
  BadgeCheck,
  LayoutTemplate,
  Activity,
  Radio,
  BookOpen,
  Blocks,
  Server,
  Wrench,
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

function sanitizeLLMMarkdown(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```)/g);

  const sanitized = segments.map((segment, index) => {
    if (index % 2 === 1 && segment.startsWith('```')) {
      return segment;
    }

    return segment
      .replace(/<Mermaid[\s\S]*?\/>/g, '')
      .replace(/^\s*<\/?[A-Z][A-Za-z0-9]*(?:\s+[^>]*)?>\s*$/gm, '')
      .replace(/^\s*(import|export)\s.+$/gm, '');
  });

  return sanitized
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function getLLMText(page: InferPageType<typeof source>) {
  let processed = await page.data.getText('processed');

  if (!processed.trim()) {
    processed = await page.data.getText('raw');
  }

  const cleaned = sanitizeLLMMarkdown(processed);

  return `# ${page.data.title}

${cleaned}`;
}

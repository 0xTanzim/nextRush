import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins';
import {
  defineCollections,
  defineConfig,
  defineDocs,
} from 'fumadocs-mdx/config';
import { z } from 'zod';

export const docs = defineDocs({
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

export const skills = defineCollections({
  type: 'doc',
  dir: 'content/skills',
  schema: pageSchema.extend({
    skillName: z.string(),
    package: z.string().optional(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
    tags: z.array(z.string()).default([]),
  }),
});

export const blog = defineCollections({
  type: 'doc',
  dir: 'content/blog',
  schema: pageSchema.extend({
    author: z.string(),
    date: z.string(),
    tags: z.array(z.string()).default([]),
  }),
});

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [remarkMdxMermaid],
    rehypeCodeOptions: {
      themes: { light: 'github-light', dark: 'github-dark' },
      transformers: [
        {
          name: 'a11y-comment-contrast',
          tokens(tokens) {
            for (const line of tokens) {
              for (const token of line) {
                const isComment =
                  typeof token.htmlStyle === 'object' &&
                  (token.htmlStyle?.['--shiki-light'] === '#6A737D' ||
                    token.htmlStyle?.['--shiki-dark'] === '#6A737D');
                if (!isComment) continue;
                token.htmlStyle = {
                  ...token.htmlStyle,
                  '--shiki-light': '#57606A',
                  '--shiki-dark': '#8B949E',
                };
              }
            }
            return tokens;
          },
        },
      ],
    },
  },
});

import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins';
import { defineConfig } from 'fumadocs-mdx/config';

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

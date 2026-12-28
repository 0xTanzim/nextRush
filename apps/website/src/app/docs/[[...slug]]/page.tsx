import { AlertTriangle } from 'lucide-react';
import { FeedbackWidget } from '@/components/feedback-widget';
import { docsTocSlots } from '@/components/toc-with-landmark';
import { LLMCopyButton, ViewOptions } from '@/components/page-actions';
import { ReadingProgress } from '@/components/visuals';
import { appConfig, toAbsoluteUrl } from '@/config/appConfig';
import { estimateReadingMinutes, source } from '@/lib/source';
import { getMDXComponents } from '@/mdx-components';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

const GITHUB_REPO_URL = 'https://github.com/0xTanzim/nextRush';
const GITHUB_BRANCH = process.env.NEXTRUSH_REPO_BRANCH ?? 'main';
const CONTENT_BASE = 'apps/website/content/docs';
const DOCS_BASE_PATH = (() => {
  const basePath = process.env.NEXTRUSH_DOCS_BASE_PATH ?? '';

  if (!basePath || basePath === '/') return '';

  return basePath.startsWith('/') ? basePath : `/${basePath}`;
})();

const SECTION_LABELS: Readonly<Record<string, string>> = {
  'getting-started': 'Getting Started',
  concepts: 'Fundamentals',
  guides: 'Capabilities',
  recipes: 'Examples',
  architecture: 'Architecture',
  production: 'Production',
  reference: 'Reference',
  errors: 'Error Explorer',
  help: 'Help',
  community: 'Community',
};

const BUN_SECTIONS = new Set(['architecture', 'production', 'reference', 'errors']);

function formatSectionEyebrow(slug?: string): { readonly label: string; readonly tone: 'fn' | 'bun' } {
  if (!slug) {
    return { label: 'Documentation', tone: 'fn' };
  }

  const label =
    SECTION_LABELS[slug] ??
    slug
      .split('-')
      .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
      .join(' ');

  return { label, tone: BUN_SECTIONS.has(slug) ? 'bun' : 'fn' };
}

export default async function Page(props: PageProps<'/docs/[[...slug]]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const { body: MDX, toc } = await page.data.load();
  const rawMarkdown = await page.data.getText('raw');
  const readingMinutes = estimateReadingMinutes(rawMarkdown);
  const slugPath = page.slugs.join('/');
  const markdownPath = slugPath.length > 0 ? slugPath : 'index';
  const markdownUrl = `${DOCS_BASE_PATH}/api/mdx/${markdownPath}.md`;
  const llmsUrl = `${DOCS_BASE_PATH}/llms.txt`;
  const githubUrl = `${GITHUB_REPO_URL}/blob/${GITHUB_BRANCH}/${CONTENT_BASE}/${page.path}`;
  const eyebrow = formatSectionEyebrow(page.slugs[0]);
  const eyebrowStyle =
    eyebrow.tone === 'bun'
      ? {
          backgroundColor: 'var(--ds-bun-wash)',
          color: 'var(--ds-bun-text)',
          borderColor: 'var(--ds-bun-border)',
        }
      : {
          backgroundColor: 'var(--ds-fn-wash)',
          color: 'var(--ds-fn-text)',
          borderColor: 'var(--ds-fn-border)',
        };

  return (
    <DocsPage toc={toc} full={page.data.full} slots={{ toc: docsTocSlots }}>
      <header className="not-prose mb-6 border-b border-[var(--ds-line-subtle)] pb-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold leading-tight tracking-wide"
            style={eyebrowStyle}
          >
            {eyebrow.label}
          </span>
          {page.data.package ? (
            <code className="inline-flex items-center rounded-md border border-[var(--ds-line)] bg-[var(--ds-code)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)]">
              {page.data.package}
            </code>
          ) : null}
          <ReadingProgress readingMinutes={readingMinutes} />
        </div>

        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <DocsTitle className="m-0 min-w-0 text-[var(--ds-fg)] tracking-[-0.025em]">
            {page.data.title}
          </DocsTitle>
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-elevated)] p-0.5">
            <LLMCopyButton markdownUrl={markdownUrl} />
            <ViewOptions markdownUrl={markdownUrl} githubUrl={githubUrl} llmsUrl={llmsUrl} />
          </div>
        </div>

        {page.data.description ? (
          <DocsDescription className="mt-2.5 mb-0 max-w-[72ch] text-[15px] leading-relaxed text-[var(--ds-fg-secondary)]">
            {page.data.description}
          </DocsDescription>
        ) : null}
      </header>

      {page.data.status === 'deprecated' ? (
        <div
          className="not-prose mb-6 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--ds-warn-wash)',
            borderColor: 'var(--ds-warn-border)',
            color: 'var(--ds-warn-text)',
          }}
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <strong className="font-semibold">Deprecated</strong> — This page documents a deprecated feature. It may be removed in a future major version.
          </div>
        </div>
      ) : null}

      <DocsBody>
        <MDX
          components={getMDXComponents({
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
      <FeedbackWidget />
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<'/docs/[[...slug]]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const canonicalPath = `/docs/${page.slugs.join('/')}`.replace(/\/$/, '') || '/docs';

  return {
    title: page.data.title,
    description: page.data.description,
    alternates: {

      canonical: toAbsoluteUrl(canonicalPath),
      languages: {
        en: toAbsoluteUrl(canonicalPath),
        'x-default': toAbsoluteUrl(canonicalPath),
      },
    },
    openGraph: {
      images: appConfig.og.defaultImage,
    },
  };
}

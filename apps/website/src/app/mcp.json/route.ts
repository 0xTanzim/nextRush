import { appConfig, appEndpoints, toAbsoluteUrl } from '@/config/appConfig';
import { NextResponse } from 'next/server';

export const dynamic = 'force-static';
export const revalidate = false;

const MCP_DISCOVERY = {
  name: 'nextrush-docs',
  version: appConfig.version,
  description: 'NextRush documentation and AX discovery endpoint',
  endpoints: {
    llm_txt: appEndpoints.llmTxt,
    docs: appEndpoints.docs,
    llms_txt: appEndpoints.llmsTxt,
    llms_full: appEndpoints.llmsFullTxt,
    llms_functional: appEndpoints.llmsFunctionalTxt,
    llms_class: appEndpoints.llmsClassTxt,
    ax_manifest: appEndpoints.axJson,
    errors_catalog: appEndpoints.errorsJson,
    skills: appEndpoints.skillsJson,
    agent_spec: appEndpoints.agentSpecJson,
  },
  tools: [
    {
      name: 'get_ax_manifest',
      description: 'Fetch the NextRush AX manifest with runtime priority, tracks, adapters, CLI commands, and negative constraints',
      endpoint: appEndpoints.axJson,
      status: 'available',
    },
    {
      name: 'search_docs',
      description: 'Fetch the structured JSON docs index for keyword or semantic search across all NextRush docs pages',
      endpoint: toAbsoluteUrl('/ask-ai-index.json'),
      orama_index: toAbsoluteUrl('/api/search'),
      status: 'available',
    },
    {
      name: 'get_page',
      description: 'Get a documentation page as Markdown by slug (also available directly at /docs/{slug}.md)',
      endpoint: toAbsoluteUrl(`${appConfig.paths.markdownApiPrefix}/{slug}.md`),
      direct_url: toAbsoluteUrl('/docs/{slug}.md'),
      status: 'available',
    },
    {
      name: 'list_skills',
      description: 'List available agent skills for NextRush',
      endpoint: appEndpoints.skillsJson,
      status: 'available',
    },
  ],
};

export function GET() {
  return NextResponse.json(MCP_DISCOVERY, {
    headers: {
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}

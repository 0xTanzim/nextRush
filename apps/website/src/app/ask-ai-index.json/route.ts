import { getLLMText, source } from '@/lib/source';
import { NextResponse } from 'next/server';

export const dynamic = 'force-static';
export const revalidate = false;

export async function GET() {
  const pages = source.getPages();

  const entries = [];

  for (const page of pages) {
    const text = await getLLMText(page);

    const content = text.replace(/^#\s+.+\n+/, '');

    entries.push({
      url: page.url,
      title: page.data.title,
      description: page.data.description ?? '',
      content,
    });
  }

  return NextResponse.json(entries, {
    headers: {
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}

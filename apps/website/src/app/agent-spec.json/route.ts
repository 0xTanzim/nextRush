import agentSpec from '@/generated/agent-spec.json';
import { NextResponse } from 'next/server';

export const dynamic = 'force-static';
export const revalidate = false;

export function GET() {
  return NextResponse.json(agentSpec, {
    headers: {
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}

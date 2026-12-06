import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    page?: string;
    helpful?: boolean;
    comment?: string;
  } | null;

  if (!body || typeof body.helpful !== 'boolean' || typeof body.page !== 'string') {
    return NextResponse.json({ error: 'Invalid feedback payload' }, { status: 400 });
  }

  const comment = typeof body.comment === 'string' ? body.comment.slice(0, 2000) : undefined;

  console.log('[feedback]', {
    page: body.page,
    helpful: body.helpful,
    comment,
    at: new Date().toISOString(),
  });

  return NextResponse.json({ ok: true });
}

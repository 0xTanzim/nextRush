import { TUTORIAL_CHAPTERS } from '@/lib/tutorial/chapters';

export const dynamic = 'force-static';

export function GET(): Response {
  const payload = {
    schema: 'nextrush.tutorials.v1',
    count: TUTORIAL_CHAPTERS.length,
    chapters: TUTORIAL_CHAPTERS.map((ch) => ({
      slug: ch.slug,
      number: ch.number,
      title: ch.title,
      summary: ch.summary,
      duration: ch.duration,
      difficulty: ch.difficulty,
      track: ch.track,
      docsHref: ch.docsHref,
      request: ch.request,
      filename: ch.filename,
      starterCode: ch.starterCode,
      solutionCode: ch.solutionCode,
      checkpoints: ch.checkpoints.map((cp) => ({
        id: cp.id,
        label: cp.label,
        hint: cp.hint,
      })),
    })),
  };

  return new Response(JSON.stringify(payload, null, 2) + '\n', {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}

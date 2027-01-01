import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TutorialStudio } from '@/components/tutorial/tutorial-studio';
import { getTutorialChapter, TUTORIAL_CHAPTERS } from '@/lib/tutorial/chapters';

export function generateStaticParams() {
  return TUTORIAL_CHAPTERS.map((chapter) => ({ slug: chapter.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const chapter = getTutorialChapter(slug);
  if (!chapter) return { title: 'Tutorial · NextRush' };
  return {
    title: `${chapter.number} ${chapter.title} · Tutorial · NextRush`,
    description: chapter.summary,
  };
}

export default async function TutorialChapterPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const chapter = getTutorialChapter(slug);
  if (!chapter) notFound();
  return <TutorialStudio key={chapter.slug} slug={chapter.slug} />;
}

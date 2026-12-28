import { appConfig, toAbsoluteUrl } from '@/config/appConfig';
import { skillsSource } from '@/lib/source';
import { NextResponse } from 'next/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const dynamic = 'force-static';
export const revalidate = false;

interface DiscoverySkillEntry {
  readonly name: string;
  readonly digest?: string;
}

function loadSkillDigests(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const indexPath = join(process.cwd(), 'public', '.well-known', 'agent-skills', 'index.json');
    const parsed = JSON.parse(readFileSync(indexPath, 'utf8')) as {
      skills?: DiscoverySkillEntry[];
    };
    for (const entry of parsed.skills ?? []) {
      if (typeof entry.name === 'string' && typeof entry.digest === 'string') {
        map.set(entry.name, entry.digest);
      }
    }
  } catch {
    return map;
  }
  return map;
}

export function GET() {
  const pages = skillsSource.getPages();
  const digests = loadSkillDigests();

  const skills = pages.map((page) => {
    const skillName = page.data.skillName as string;
    const digest = digests.get(skillName);
    return {
      name: skillName,
      title: page.data.title,
      description: page.data.description,
      url: toAbsoluteUrl(page.url),
      rawUrl: toAbsoluteUrl(`/.well-known/agent-skills/${skillName}/SKILL.md`),
      markdownUrl: toAbsoluteUrl(`/api/skills/${skillName}.md`),
      githubRawUrl: `https://raw.githubusercontent.com/0xTanzim/nextRush/main/skills/${skillName}/SKILL.md`,
      ...(digest ? { digest } : {}),
      package: (page.data.package as string) ?? null,
      difficulty: (page.data.difficulty as string) ?? 'intermediate',
      tags: (page.data.tags as string[]) ?? [],
      skillMd: `${appConfig.repositoryUrl}/blob/main/skills/${skillName}/SKILL.md`,
    };
  });

  return NextResponse.json(
    {
      name: appConfig.id,
      version: appConfig.version,
      standard: 'agentskills.io',
      skills,
    },
    {
      headers: {
        'Cache-Control': 'public, max-age=86400, s-maxage=86400',
        'Access-Control-Allow-Origin': '*',
      },
    },
  );
}

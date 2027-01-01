'use client';

import { useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';

export interface YouTubeEmbedProps {
  /** YouTube video ID (e.g. "hfjz7PKK6c8") or full watch/share URL. */
  id: string;
  /** Accessible title shown on the frame and footer bar. */
  title: string;
  /** Optional formatted duration label (e.g. "1:45"). */
  duration?: string;
  /** Optional start offset in seconds. */
  start?: number;
  /** Optional caption shown beneath the title in the footer bar. */
  caption?: string;
}

const YOUTUBE_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;

function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (YOUTUBE_ID_PATTERN.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    const host = url.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const candidate = url.pathname.slice(1).split('/')[0] ?? '';
      return YOUTUBE_ID_PATTERN.test(candidate) ? candidate : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'm.youtube.com') {
      const vParam = url.searchParams.get('v');
      if (vParam && YOUTUBE_ID_PATTERN.test(vParam)) return vParam;
      const parts = url.pathname.split('/').filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts' || p === 'live');
      const candidate = embedIdx >= 0 ? (parts[embedIdx + 1] ?? '') : '';
      return YOUTUBE_ID_PATTERN.test(candidate) ? candidate : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function YouTubeEmbed({ id, title, duration, start, caption }: YouTubeEmbedProps) {
  const [playing, setPlaying] = useState(false);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);

  const videoId = extractYouTubeId(id);
  if (!videoId) return null;

  const watchUrl = start && start > 0
    ? `https://youtu.be/${videoId}?t=${Math.floor(start)}`
    : `https://youtu.be/${videoId}`;

  const embedParams = new URLSearchParams({ autoplay: '1', rel: '0' });
  if (start && start > 0) embedParams.set('start', String(Math.floor(start)));
  const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?${embedParams.toString()}`;

  const defaultPoster = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  const fallbackPoster = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const currentPoster = posterUrl ?? defaultPoster;

  return (
    <figure className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card">
      <div className="relative aspect-video w-full overflow-hidden bg-neutral-950">
        {playing ? (
          <iframe
            className="h-full w-full border-0"
            src={embedUrl}
            title={title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            aria-label={`Play video: ${title}`}
            className="group relative block h-full w-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-fd-primary focus-visible:ring-inset"
          >
            <img
              src={currentPoster}
              alt={title}
              loading="lazy"
              decoding="async"
              onError={() => {
                if (currentPoster !== fallbackPoster) setPosterUrl(fallbackPoster);
              }}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
            <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-black/10 transition-opacity duration-200 group-hover:opacity-90" />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-full border border-white/25 bg-fd-primary text-fd-primary-foreground shadow-lg transition-transform duration-200 group-hover:scale-110">
                <Play className="ml-0.5 h-7 w-7 fill-current" aria-hidden="true" />
              </span>
            </span>
            {duration ? (
              <span className="pointer-events-none absolute right-3 bottom-3 rounded-md bg-black/75 px-2 py-0.5 font-mono text-xs font-medium text-white">
                {duration}
              </span>
            ) : null}
          </button>
        )}
      </div>

      <figcaption className="flex flex-wrap items-center justify-between gap-3 border-t border-fd-border px-4 py-3 text-sm">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-fd-foreground">{title}</p>
          {caption ? (
            <p className="truncate text-xs text-fd-muted-foreground">{caption}</p>
          ) : null}
        </div>
        <a
          href={watchUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-fd-border px-2.5 py-1 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground"
        >
          Watch on YouTube
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </figcaption>
    </figure>
  );
}

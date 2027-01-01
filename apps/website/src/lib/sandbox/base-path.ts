export function getSandboxWorkerUrl(): string {
  if (typeof window === 'undefined') return '/sandbox/worker.js';
  const configured = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
  const base = configured && configured !== '/' ? configured.replace(/\/$/, '') : '';
  return `${base}/sandbox/worker.js`;
}

export function getSandboxAssetUrl(file: string): string {
  if (typeof window === 'undefined') return `/sandbox/${file}`;
  const configured = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
  const base = configured && configured !== '/' ? configured.replace(/\/$/, '') : '';
  return `${base}/sandbox/${file}`;
}

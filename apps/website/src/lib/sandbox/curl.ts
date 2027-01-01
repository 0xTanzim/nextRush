import type { SandboxRequest } from './contracts';

function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildCurlCommand(
  request: SandboxRequest,
  baseUrl = 'http://localhost:3000',
): string {
  const normalizedPath = request.path.startsWith('/') ? request.path : `/${request.path}`;
  const parts: string[] = ['curl'];

  if (request.method !== 'GET') {
    parts.push('-X', request.method);
  }

  parts.push(shellEscape(`${baseUrl}${normalizedPath}`));

  for (const [key, value] of Object.entries(request.headers)) {
    const trimmedKey = key.trim();
    if (!trimmedKey) continue;
    parts.push('-H', shellEscape(`${trimmedKey}: ${value}`));
  }

  if (
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    request.body !== undefined &&
    request.body.trim().length > 0
  ) {
    parts.push('-d', shellEscape(request.body.trim()));
  }

  return parts.join(' \\\n  ');
}

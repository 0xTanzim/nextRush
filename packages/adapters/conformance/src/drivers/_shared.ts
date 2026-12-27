import type { DispatchInit, DispatchResult } from './types';

export function toHeaders(headers: DispatchInit['headers']): Headers | undefined {
  if (headers === undefined) return undefined;
  const built = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const entry of value) built.append(name, entry);
    } else {
      built.append(name, value);
    }
  }
  return built;
}

export function toResult(response: Response, bodyText: string): DispatchResult {
  return {
    status: response.status,
    header: (name) => response.headers.get(name) ?? undefined,
    setCookies: () => response.headers.getSetCookie(),
    text: () => bodyText,
  };
}

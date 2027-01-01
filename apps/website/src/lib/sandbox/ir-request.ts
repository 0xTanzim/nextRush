import type { SandboxHttpMethod, SandboxXRayRoute } from './contracts';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH']);

export function isWriteMethod(method: string): boolean {
  return WRITE_METHODS.has(method.toUpperCase());
}

export function materializeRoutePath(pattern: string): string {
  return pattern.replace(/:([a-zA-Z0-9_]+)(?:<([^>]+)>)?/g, (_match, name: string, constraint?: string) => {
    const type = (constraint ?? '').toLowerCase();
    const key = name.toLowerCase();
    if (type === 'uuid') return '550e8400-e29b-41d4-a716-446655440000';
    if (type === 'int' || type === 'number' || key === 'id' || key.endsWith('id')) return '42';
    if (key.includes('slug')) return 'hello-nextrush';
    if (key.includes('name') || key.includes('user')) return 'ada';
    return 'sample';
  });
}

export function suggestJsonBody(method: string, routePath: string): string | undefined {
  if (!isWriteMethod(method)) return undefined;
  const lower = routePath.toLowerCase();
  if (lower.includes('user') || lower.includes('auth') || lower.includes('login')) {
    return JSON.stringify({ name: 'Ada Lovelace', email: 'ada@nextrush.dev' }, null, 2);
  }
  if (lower.includes('order')) {
    return JSON.stringify({ itemId: 42, quantity: 1, currency: 'USD' }, null, 2);
  }
  if (lower.includes('item') || lower.includes('product')) {
    return JSON.stringify({ name: 'Widget', price: 29 }, null, 2);
  }
  if (lower.includes('todo') || lower.includes('task')) {
    return JSON.stringify({ title: 'Ship IR-driven studio', done: false }, null, 2);
  }
  return JSON.stringify({ name: 'example' }, null, 2);
}

export function normalizeSandboxMethod(method: string): SandboxHttpMethod {
  const upper = method.toUpperCase();
  if (
    upper === 'GET' ||
    upper === 'POST' ||
    upper === 'PUT' ||
    upper === 'PATCH' ||
    upper === 'DELETE' ||
    upper === 'HEAD' ||
    upper === 'OPTIONS'
  ) {
    return upper;
  }
  return 'GET';
}

export function formatJsonText(raw: string): string | null {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return null;
  }
}

export function isRoutePillActive(
  route: SandboxXRayRoute,
  currentMethod: string,
  currentPath: string,
): boolean {
  if (route.method.toUpperCase() !== currentMethod.toUpperCase()) return false;
  const cleanCurrent = currentPath.split('?')[0] ?? currentPath;
  return route.path === cleanCurrent || materializeRoutePath(route.path) === cleanCurrent;
}

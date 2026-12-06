import type { BodyParserContext } from '../types.js';

export function readHeader(ctx: BodyParserContext, name: string): string | undefined {
  if (ctx.get) {
    return ctx.get(name);
  }
  const value = ctx.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

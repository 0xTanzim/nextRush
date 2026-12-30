export type MountParams = Record<string, string | string[] | undefined>;

export interface MountMismatchInput {
  pathname: string;
  params: MountParams;
  routeExists: (path: string) => boolean;
  split?: MountSplit;
}

function findCatchAll(params: MountParams): string[] | undefined {
  for (const value of Object.values(params)) {
    if (Array.isArray(value)) return value;
  }
  return undefined;
}

export interface MountSplit {
  prefix: string;
  stripped: string;
}

export function resolveMountSplit(pathname: string, params: MountParams): MountSplit | undefined {
  const catchAll = findCatchAll(params);
  if (catchAll === undefined) return undefined;

  const rawSegments = pathname.split('/').filter((s) => s.length > 0);
  const drop = rawSegments.length - catchAll.length;
  if (drop < 0) return undefined;

  return {
    prefix: '/' + rawSegments.slice(0, drop).join('/'),
    stripped: '/' + rawSegments.slice(drop).join('/'),
  };
}

export function explainMountMismatch(input: MountMismatchInput): string | undefined {
  const split = input.split ?? resolveMountSplit(input.pathname, input.params);
  if (split === undefined) return undefined;

  const { prefix, stripped } = split;
  if (!input.routeExists(stripped)) return undefined;

  return (
    `[nextrush/nextjs] 404 for ${input.pathname}\n\n` +
    `  This route file is mounted at ${prefix}, but your app has no route for ` +
    `${input.pathname} — it does have ${stripped}.\n\n` +
    `  Mount your router with the prefix:\n` +
    `      app.route('${prefix}', router)\n\n` +
    `  (This message appears in development only.)`
  );
}

export interface TopLevelAwaitCheckResult {
  hasTopLevelAwait: boolean;
  lines: number[];
}

export function detectTopLevelAwait(content: string): TopLevelAwaitCheckResult {
  const lines = content.split('\n');
  const matchingLines: number[] = [];
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (rawLine === undefined) continue;
    const trimmed = rawLine.trim();

    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      continue;
    }

    if (braceDepth === 0 && /\bawait\s+/.test(trimmed)) {
      const isAsyncDeclaration = /async\s+(function|\([^)]*\)\s*=>|[a-zA-Z0-9_$]+\s*=>)/.test(trimmed);
      if (!isAsyncDeclaration) {
        matchingLines.push(i + 1);
      }
    }

    for (const char of rawLine) {
      if (char === '{') {
        braceDepth++;
      } else if (char === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }
  }

  return {
    hasTopLevelAwait: matchingLines.length > 0,
    lines: matchingLines,
  };
}

export function formatTopLevelAwaitWarning(entryFile: string, lines: number[]): string {
  return (
    `[nextrush/dev] Potential top-level await detected at line ${lines.join(', ')} in "${entryFile}".\n` +
    `AWS Lambda and Vercel Node runtimes load ESM synchronously using require(), which throws ` +
    `ERR_REQUIRE_ASYNC_MODULE at cold start when top-level await is present.\n\n` +
    `Remedy: Pass an async factory to your handler instead of using top-level await:\n` +
    `  export const handler = createLambdaHandler(async () => {\n` +
    `    const app = createApp();\n` +
    `    registerControllers(app, [MyController]);\n` +
    `    return app;\n` +
    `  });\n`
  );
}

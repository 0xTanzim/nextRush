export interface TopLevelAwaitCheckResult {
  hasTopLevelAwait: boolean;
  lines: number[];
}

const isIdentChar = (c: number): boolean =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36;

function hasAsyncArrowOrFunction(line: string): boolean {
  const len = line.length;
  const parenAsyncStack: boolean[] = [];
  let pendingAsyncParen = false;

  for (let i = 0; i < len; i++) {
    const ch = line.charCodeAt(i);
    if (ch === 40) {
      parenAsyncStack.push(pendingAsyncParen);
      pendingAsyncParen = false;
      continue;
    }
    if (ch === 41) {
      pendingAsyncParen = false;
      const wasAsync = parenAsyncStack.pop() ?? false;
      if (wasAsync) {
        let k = i + 1;
        while (k < len && (line.charCodeAt(k) === 32 || line.charCodeAt(k) === 9)) k++;
        if (line.startsWith('=>', k)) return true;
      }
      continue;
    }
    if (ch !== 32 && ch !== 9) {
      pendingAsyncParen = false;
    }
    if (
      line.startsWith('async', i) &&
      (i === 0 || !isIdentChar(line.charCodeAt(i - 1))) &&
      i + 5 < len &&
      (line.charCodeAt(i + 5) === 32 || line.charCodeAt(i + 5) === 9)
    ) {
      let cursor = i + 5;
      while (cursor < len && (line.charCodeAt(cursor) === 32 || line.charCodeAt(cursor) === 9)) {
        cursor++;
      }
      if (
        line.startsWith('function', cursor) &&
        (cursor + 8 >= len || !isIdentChar(line.charCodeAt(cursor + 8)))
      ) {
        return true;
      }
      if (cursor < len && line.charCodeAt(cursor) === 40) {
        pendingAsyncParen = true;
        i = cursor - 1;
        continue;
      }
      let idEnd = cursor;
      while (idEnd < len && isIdentChar(line.charCodeAt(idEnd))) idEnd++;
      if (idEnd > cursor) {
        let k = idEnd;
        while (k < len && (line.charCodeAt(k) === 32 || line.charCodeAt(k) === 9)) k++;
        if (line.startsWith('=>', k)) return true;
      }
    }
  }
  return false;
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
      if (!hasAsyncArrowOrFunction(trimmed)) {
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

import type { ValidationIssue } from '@nextrush/errors';
import type { StandardSchemaIssue } from '@nextrush/types';

export function joinPath(
  prefix: string,
  path: StandardSchemaIssue['path']
): string {
  if (!path || path.length === 0) return prefix;

  if (path.length === 1) {
    const seg = path[0]!;
    const key = typeof seg === 'object' ? seg.key : seg;
    return typeof key === 'number' ? `${prefix}[${String(key)}]` : `${prefix}.${String(key)}`;
  }

  let out = prefix;
  for (let i = 0; i < path.length; i++) {
    const segment = path[i]!;
    const key = typeof segment === 'object' ? segment.key : segment;
    const rendered = String(key);

    out += typeof key === 'number' ? `[${rendered}]` : `.${rendered}`;
  }
  return out;
}

export function mapIssues(
  issues: readonly StandardSchemaIssue[],
  prefix: string
): ValidationIssue[] {
  const len = issues.length;
  const mapped = new Array<ValidationIssue>(len);
  for (let i = 0; i < len; i++) {
    const issue = issues[i]!;
    mapped[i] = {
      path: joinPath(prefix, issue.path),
      message: issue.message,
    };
  }
  return mapped;
}

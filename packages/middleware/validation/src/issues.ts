import type { ValidationIssue } from '@nextrush/errors';
import type { StandardSchemaIssue } from '@nextrush/types';
import { formatStandardIssuePath, formatStandardIssues } from '@nextrush/shared/schema';

export function joinPath(
  prefix: string,
  path: StandardSchemaIssue['path']
): string {
  return formatStandardIssuePath(path, prefix);
}

export function mapIssues(
  issues: readonly StandardSchemaIssue[],
  prefix: string
): ValidationIssue[] {
  return formatStandardIssues(issues, prefix);
}

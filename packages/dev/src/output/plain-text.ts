const INDENT = '  ';

export function renderPlainText(value: unknown): string {
  return blockLines(value).join('\n');
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBlock(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\n');
  if (Array.isArray(value)) return value.length > 0;
  return isPlainObject(value) && Object.keys(value).length > 0;
}

function scalar(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '""' : value;
  return toJson(value) ?? String(value);
}

function toJson(value: unknown): string | undefined {
  return JSON.stringify(value);
}

function indent(lines: readonly string[]): string[] {
  return lines.map((line) => `${INDENT}${line}`);
}

function blockLines(value: unknown): string[] {
  if (typeof value === 'string' && value.includes('\n')) return value.split('\n');
  if (Array.isArray(value)) return arrayLines(value);
  if (isPlainObject(value) && Object.keys(value).length > 0) return objectLines(value);
  return [scalar(value)];
}

function arrayLines(items: readonly unknown[]): string[] {
  return items.flatMap((item) => {
    const [first = '', ...rest] = isBlock(item) ? blockLines(item) : [scalar(item)];
    return [`- ${first}`, ...indent(rest)];
  });
}

function objectLines(record: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(record).flatMap(([key, child]) => {
    if (child === undefined) return [];
    if (!isBlock(child)) return [`${key}: ${scalar(child)}`];
    return [`${key}:`, ...indent(blockLines(child))];
  });
}

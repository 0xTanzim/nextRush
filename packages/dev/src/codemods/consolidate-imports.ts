interface ImportSpec {
  type: 'value' | 'type';
  name: string;
  alias?: string;
}

interface ImportGroup {
  source: string;
  specs: ImportSpec[];
}

function parseImports(source: string): ImportGroup[] {
  const groups = new Map<string, ImportSpec[]>();

  const importRegex =
    /import\s+(type\s+)?{\s*([^}]+)\s*}\s+from\s+['"]([^'"]+)['"]\s*;/g;

  let match: RegExpExecArray | null;

  while ((match = importRegex.exec(source)) !== null) {
    const isType = !!match[1];
    const specStr = match[2] ?? '';
    const pkgSource = match[3] ?? '';

    if (!specStr || !pkgSource) continue;

    const specs = specStr
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((s) => {
        const parts = s.split(/\s+as\s+/);
        const name = parts[0]?.trim() ?? '';
        const alias = parts[1]?.trim();
        return { type: isType ? ('type' as const) : ('value' as const), name, alias };
      })
      .filter((spec) => spec.name.length > 0);

    const existing = groups.get(pkgSource) ?? [];
    groups.set(pkgSource, [...existing, ...specs]);
  }

  return Array.from(groups.entries()).map(([source, specs]) => ({ source, specs }));
}

function mergeImports(groups: ImportGroup[]): ImportGroup[] {
  const valueImports = new Map<string, ImportSpec>();
  const typeImports = new Map<string, ImportSpec>();
  let hasClassSource = false;

  for (const group of groups) {
    const source = group.source;

    if (source === '@nextrush/di') {
      continue;
    }

    const isTargetSource =
      source === '@nextrush/decorators' ||
      source === '@nextrush/controllers' ||
      source === 'nextrush/class';

    if (isTargetSource) {
      hasClassSource = true;
      for (const spec of group.specs) {
        const key = spec.alias ? `${spec.name}${spec.alias}` : spec.name;
        if (spec.type === 'type') {
          typeImports.set(key, spec);
        } else {
          valueImports.set(key, spec);
        }
      }
    }
  }

  if (!hasClassSource) {
    return groups;
  }

  const result: ImportGroup[] = [];

  for (const group of groups) {
    if (
      group.source !== '@nextrush/decorators' &&
      group.source !== '@nextrush/controllers' &&
      group.source !== 'nextrush/class'
    ) {
      result.push(group);
    }
  }

  if (valueImports.size > 0) {
    const specs = Array.from(valueImports.values()).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    result.push({ source: 'nextrush/class', specs });
  }

  if (typeImports.size > 0 && valueImports.size === 0) {
    const specs = Array.from(typeImports.values()).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    result.push({ source: 'nextrush/class', specs });
  } else if (typeImports.size > 0) {
    const specs = Array.from(typeImports.values()).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    result.push({ source: 'nextrush/class', specs });
  }

  return result;
}

function serializeImports(groups: ImportGroup[]): string {
  return groups
    .map((group) => {
      const { source, specs } = group;
      if (specs.length === 0) return '';

      const allTypeOnly = specs.every((s) => s.type === 'type');
      const typeKeyword = allTypeOnly ? 'type ' : '';

      const names = specs
        .map((s) => (s.alias ? `${s.name} as ${s.alias}` : s.name))
        .join(', ');

      return `import ${typeKeyword}{ ${names} } from '${source}';`;
    })
    .filter((line) => line.length > 0)
    .join('\n');
}

export function consolidateImports(source: string): string {
  const merged = mergeImports(parseImports(source));
  const classGroups = merged.filter((g) => g.source === 'nextrush/class');
  if (classGroups.length === 0) {
    return source;
  }
  const consolidatedBlock = serializeImports(classGroups);

  const targetSources = new Set(['@nextrush/decorators', '@nextrush/controllers', 'nextrush/class']);
  const importRegex = /import\s+(type\s+)?{\s*[^}]+\s*}\s+from\s+['"]([^'"]+)['"]\s*;/g;

  let result = '';
  let cursor = 0;
  let replaced = false;
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(source)) !== null) {
    const importSource = match[2];
    if (!importSource || !targetSources.has(importSource)) {
      continue;
    }
    result += source.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    if (!replaced) {
      result += consolidatedBlock;
      replaced = true;
    } else {
      if (source[cursor] === '\n') cursor++;
    }
  }
  result += source.slice(cursor);
  return result;
}

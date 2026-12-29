const HELPER_BASE = '__nrKeepName';

function pickHelperName(code) {
  let name = HELPER_BASE;
  let i = 0;
  while (code.includes(name)) {
    name = `${HELPER_BASE}${String(++i)}`;
  }
  return name;
}

export function keepClassNames() {
  return {
    name: 'nextrush:keep-class-names',
    renderChunk(code, chunk) {
      if (chunk?.fileName && !/\.[cm]?js$/.test(chunk.fileName)) return null;
      if (typeof this?.parse !== 'function') {
        throw new Error('nextrush:keep-class-names requires bundler context with this.parse');
      }

      const ast = this.parse(code);
      const matches = [];
      for (const stmt of ast.body) {
        if (stmt.type !== 'VariableDeclaration') continue;
        for (const decl of stmt.declarations) {
          if (decl.id?.type === 'Identifier' && decl.init?.type === 'ClassExpression') {
            matches.push({
              name: decl.id.name,
              start: decl.init.start,
              end: decl.init.end,
            });
          }
        }
      }

      if (matches.length === 0) return null;

      const helper = pickHelperName(code);
      const ordered = matches.slice().sort((a, b) => b.start - a.start);
      let out = code;
      for (const m of ordered) {
        const expr = out.slice(m.start, m.end);
        out =
          out.slice(0, m.start) +
          `/* @__PURE__ */ ${helper}(${expr}, ${JSON.stringify(m.name)})` +
          out.slice(m.end);
      }

      const sep = out.endsWith('\n') ? '' : '\n';
      const footer = `function ${helper}(c, n) { Object.defineProperty(c, "name", { value: n, configurable: true }); return c; }\n`;
      return { code: `${out}${sep}${footer}`, map: null };
    },
  };
}

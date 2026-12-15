import { describe, expect, it } from 'vitest';
import { compile } from '../compiler';
import { createEngine } from '../engine';
import * as helpers from '../helpers';
import {
    parse,
    TemplateParseError,
    validate,
} from '../parser';
import type {
    BlockNode,
    CommentNode,
    PartialNode,
    RawNode,
    TextNode,
    VariableNode,
} from '../template.types';

describe('Template Parser', () => {
  describe('parse()', () => {
    describe('Text Nodes', () => {
      it('parses plain text, empty input, and preserves whitespace', () => {
        const ast = parse('Hello World');
        expect(ast.type).toBe('root');
        expect(ast.body).toHaveLength(1);
        expect(ast.body[0]!.type).toBe('text');
        expect((ast.body[0] as TextNode).value).toBe('Hello World');
        expect(parse('').body).toHaveLength(0);
        expect((parse('  hello  \n  world  ').body[0] as TextNode).value).toBe('  hello  \n  world  ');
      });
    });

    describe('Variable Nodes', () => {
      it.each([
        { tpl: '{{name}}', name: 'name', escaped: true, helpers: [] as string[] },
        { tpl: '{{ name }}', name: 'name', escaped: true, helpers: [] as string[] },
        { tpl: '{{user.name}}', name: 'user.name', escaped: true, helpers: [] as string[] },
        { tpl: '{{& html}}', name: 'html', escaped: false, helpers: [] as string[] },
        { tpl: '{{name | upper}}', name: 'name', escaped: true, helpers: ['upper'] },
        { tpl: '{{name | trim | upper | truncate 10}}', name: 'name', escaped: true, helpers: ['trim', 'upper', 'truncate'] },
      ])('parses variable $tpl', ({ tpl, name, escaped, helpers }) => {
        const node = parse(tpl).body[0] as VariableNode;
        expect(node.type).toBe('variable');
        expect(node.name).toBe(name);
        expect(node.escaped).toBe(escaped);
        expect(node.helpers.map((h) => h.name)).toEqual(helpers);
      });

      it.each([
        ['{{date | formatDate "YYYY-MM-DD"}}', { type: 'string', value: 'YYYY-MM-DD' }],
        ['{{text | truncate 50}}', { type: 'number', value: 50 }],
      ] as const)('parses helper arg in %s', (tpl, arg) => {
        const node = parse(tpl).body[0] as VariableNode;
        expect(node.helpers[0]!.args[0]).toEqual(arg);
      });
    });

    describe('Raw Output Nodes', () => {
      it.each(['{{{html}}}', '{{{ content }}}'])('parses raw %j', (tpl) => {
        const node = parse(tpl).body[0] as RawNode;
        expect(node.type).toBe('raw');
        expect(node.name).toBe(tpl === '{{{html}}}' ? 'html' : 'content');
      });
    });

    describe('Block Nodes', () => {
      it.each([
        ['{{#if show}}content{{/if}}', 'if', 'show', 'content'],
        ['{{#unless hidden}}visible{{/unless}}', 'unless', 'hidden', 'visible'],
        ['{{#each items}}{{name}}{{/each}}', 'each', 'items', null],
        ['{{#with user}}{{name}}{{/with}}', 'with', 'user', null],
      ] as const)('parses $1 block $2', (tpl, name, expression, text) => {
        const node = parse(tpl).body[0] as BlockNode;
        expect(node.type).toBe('block');
        expect(node.name).toBe(name);
        expect(node.expression).toBe(expression);
        expect(node.body).toHaveLength(1);
        if (text !== null) expect((node.body[0] as TextNode).value).toBe(text);
      });

      it('should parse nested blocks', () => {
        const ast = parse('{{#if a}}{{#if b}}nested{{/if}}{{/if}}');
        const outerBlock = ast.body[0] as BlockNode;
        expect(outerBlock.name).toBe('if');
        const innerBlock = outerBlock.body[0] as BlockNode;
        expect(innerBlock.name).toBe('if');
        expect((innerBlock.body[0] as TextNode).value).toBe('nested');
      });
    });

    describe('Partial Nodes', () => {
      it.each([
        { tpl: '{{> header}}', name: 'header', context: undefined },
        { tpl: '{{> userCard user}}', name: 'userCard', context: 'user' },
      ])('parses partial $tpl', ({ tpl, name, context }) => {
        const node = parse(tpl).body[0] as PartialNode;
        expect(node.type).toBe('partial');
        expect(node.name).toBe(name);
        expect(node.context).toBe(context);
      });
    });

    describe('Comment Nodes', () => {
      it.each([
        ['{{! This is a comment }}', 'This is a comment'],
        ['{{!}}', ''],
      ] as const)('parses comment %j', (tpl, value) => {
        const node = parse(tpl).body[0] as CommentNode;
        expect(node.type).toBe('comment');
        expect(node.value).toBe(value);
      });
    });

    describe('Mixed Content', () => {
      it('should parse text and variables mixed', () => {
        const ast = parse('Hello {{name}}, welcome!');
        expect(ast.body).toHaveLength(3);
        expect((ast.body[0] as TextNode).value).toBe('Hello ');
        expect((ast.body[1] as VariableNode).name).toBe('name');
        expect((ast.body[2] as TextNode).value).toBe(', welcome!');
      });
    });

    describe('Error Handling', () => {
      it.each(['{{name', '{{/if}}', '{{#if show}}content', '{{#if show}}content{{/each}}'])('throws on %j', (tpl) => {
        expect(() => parse(tpl)).toThrow(TemplateParseError);
      });
    });

    describe('Custom Delimiters', () => {
      it('should parse with custom delimiters', () => {
        const ast = parse('<%name%>', { delimiters: ['<%', '%>'] });
        const node = ast.body[0] as VariableNode;
        expect(node.name).toBe('name');
      });
    });
  });

  describe('validate()', () => {
    it('should return true for valid template', () => {
      expect(validate('{{name}}')).toBe(true);
    });

    it('should throw for invalid template', () => {
      expect(() => validate('{{name')).toThrow(TemplateParseError);
    });
  });
});

describe('Template Compiler', () => {
  describe('compile()', () => {
    it.each([
      { tpl: 'Hello World', data: {}, want: 'Hello World' },
      { tpl: 'Hello {{name}}', data: { name: 'John' }, want: 'Hello John' },
      { tpl: '{{html}}', data: { html: '<script>alert("xss")</script>' }, want: '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;' },
      { tpl: '{{{html}}}', data: { html: '<b>bold</b>' }, want: '<b>bold</b>' },
      { tpl: '{{& html}}', data: { html: '<em>emphasis</em>' }, want: '<em>emphasis</em>' },
      { tpl: '{{value}}', data: { value: null }, want: '' },
      { tpl: 'Count: {{count}}', data: { count: 42 }, want: 'Count: 42' },
      { tpl: '{{user.name}}', data: { user: { name: 'Alice' } }, want: 'Alice' },
    ])('render $tpl', ({ tpl, data, want }) => {
      expect(compile(tpl).render(data)).toBe(want);
    });
  });

  describe('Block Helpers', () => {
      it.each([
        { tpl: '{{#if show}}yes{{/if}}', data: { show: true }, want: 'yes' },
        { tpl: '{{#if show}}yes{{/if}}', data: { show: 'truthy' }, want: 'yes' },
        { tpl: '{{#if show}}yes{{/if}}', data: { show: 1 }, want: 'yes' },
        { tpl: '{{#if show}}yes{{/if}}', data: { show: false }, want: '' },
        { tpl: '{{#if show}}yes{{/if}}', data: { show: null }, want: '' },
        { tpl: '{{#if show}}yes{{/if}}', data: { show: 0 }, want: '' },
        { tpl: '{{#unless hidden}}visible{{/unless}}', data: { hidden: false }, want: 'visible' },
        { tpl: '{{#unless hidden}}visible{{/unless}}', data: { hidden: true }, want: '' },
        { tpl: '{{#each items}}{{this}}{{/each}}', data: { items: ['a', 'b', 'c'] }, want: 'abc' },
        { tpl: '{{#each items}}{{name}}{{/each}}', data: { items: [{ name: 'A' }, { name: 'B' }] }, want: 'AB' },
        { tpl: '{{#each items}}{{@index}}{{/each}}', data: { items: ['a', 'b', 'c'] }, want: '012' },
        { tpl: '{{#each obj}}{{@key}}:{{this}} {{/each}}', data: { obj: { a: 1, b: 2 } }, want: 'a:1 b:2 ' },
        { tpl: '{{#with user}}{{name}}{{/with}}', data: { user: { name: 'Bob' } }, want: 'Bob' },
      ])('block $tpl renders $want', ({ tpl, data, want }) => {
        expect(compile(tpl).render(data)).toBe(want);
      });
  });

  describe('Helpers (pipe syntax)', () => {
    it.each([
      { tpl: '{{name | upper}}', data: { name: 'john' }, want: 'JOHN' },
      { tpl: '{{name | lower}}', data: { name: 'JOHN' }, want: 'john' },
      { tpl: '{{name | capitalize}}', data: { name: 'john' }, want: 'John' },
      { tpl: '{{name | trim | upper}}', data: { name: '  john  ' }, want: 'JOHN' },
    ])('pipe $tpl', ({ tpl, data, want }) => {
      expect(compile(tpl).render(data)).toBe(want);
    });
  });

  describe('Comments', () => {
    it('should strip comments from output', () => {
      const template = compile('{{! This is a comment }}Hello');
      expect(template.render({})).toBe('Hello');
    });
  });

  describe('Custom Helpers', () => {
    it('should use custom helpers', () => {
      const template = compile('{{value | double}}', {
        helpers: {
          double: (v) => (Number(v) * 2).toString()
        }
      });
      expect(template.render({ value: 5 })).toBe('10');
    });
  });

  describe('Edge Cases', () => {
    it.each([
      { tpl: 'Special: & < > " \' $', data: {}, want: 'Special: & < > " \' $' },
      { tpl: 'Line 1\nLine 2\nLine 3', data: {}, want: 'Line 1\nLine 2\nLine 3' },
      { tpl: '{{#each items}}{{this}}{{/each}}', data: { items: [1, 2, 3] }, want: '123' },
    ])('render edge $tpl', ({ tpl, data, want }) => {
      expect(compile(tpl).render(data)).toBe(want);
    });
  });
});

describe('Built-in Helpers', () => {
  describe('String Helpers', () => {
    it.each([
      ['upper hello', () => helpers.upper('hello'), 'HELLO'],
      ['upper null', () => helpers.upper(null), ''],
      ['upper 123', () => helpers.upper(123), '123'],
      ['lower', () => helpers.lower('HELLO'), 'hello'],
      ['capitalize', () => helpers.capitalize('hello'), 'Hello'],
      ['titleCase', () => helpers.titleCase('hello world'), 'Hello World'],
      ['trim', () => helpers.trim('  hello  '), 'hello'],
      ['truncate suffix', () => helpers.truncate('hello world', 5, '...'), 'he...'],
      ['truncate short', () => helpers.truncate('hi', 10), 'hi'],
      ['replace', () => helpers.replace('hello', 'l', 'L'), 'heLLo'],
      ['padStart', () => helpers.padStart('5', 3, '0'), '005'],
      ['padEnd', () => helpers.padEnd('5', 3, '0'), '500'],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
    it('stripHtml should remove HTML tags', () => {
      expect(helpers.stripHtml('<p>Hello <b>World</b></p>')).toBe('Hello World');
      expect(helpers.stripHtml('<img src=x onerror=alert(1)')).toBe('');
      expect(helpers.stripHtml('<a title=">" onclick="alert(1)">ok</a>')).toBe('ok');
      expect(helpers.stripHtml('<<script>alert(1)<</script>')).toBe('alert(1)');
      expect(helpers.stripHtml('<scr<script>ipt>alert(1)</script>')).toBe('ipt>alert(1)');
      expect(helpers.stripHtml('<p>5 > 3</p>')).toBe('5 > 3');
      expect(helpers.stripHtml('5 > 3')).toBe('5 > 3');
      expect(helpers.stripHtml('a < 5 && 5 > 2')).toBe('a < 5 && 5 > 2');
      expect(helpers.stripHtml('10 <= 20 && 20 >= 10')).toBe('10 <= 20 && 20 >= 10');
      expect(helpers.stripHtml('x < 10 > y')).toBe('x < 10 > y');
      expect(helpers.stripHtml('5 > 3 && 10 <= 20')).toBe('5 > 3 && 10 <= 20');

      const redosTagPayload = '<'.repeat(50_000) + '<img src=x';
      const redosPlainPayload = '<'.repeat(50_000);
      const t0 = performance.now();
      expect(helpers.stripHtml(redosTagPayload)).toBe('');
      expect(helpers.stripHtml(redosPlainPayload)).toBe(redosPlainPayload);
      expect(performance.now() - t0).toBeLessThan(25);

      let state = 20261214;
      const nextRand = (max: number) => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state % max;
      };
      const exprs = ['5 > 3', 'a < 5', 'x <= y', 'm >= n', '1 < 2 && 3 > 1', '100 > 50'];
      const tags = ['<b>', '</b>', '<span class="x">', '</span>', '<div title="a>b">', '</div>', '<img src=x>', '<br/>'];
      for (let run = 0; run < 200; run++) {
        const parts: string[] = [];
        const expectedParts: string[] = [];
        const len = 2 + nextRand(5);
        for (let i = 0; i < len; i++) {
          if (nextRand(2) === 0) {
            const expr = exprs[nextRand(exprs.length)]!;
            parts.push(expr);
            expectedParts.push(expr);
          } else {
            parts.push(tags[nextRand(tags.length)]!);
            expectedParts.push('');
          }
        }
        const input = parts.join(' ');
        expect(helpers.stripHtml(input)).toBe(expectedParts.join(' '));
      }
    });

    it.each([
      ['split', () => helpers.split('a,b,c', ','), ['a', 'b', 'c']],
      ['join', () => helpers.join(['a', 'b', 'c'], '-'), 'a-b-c'],
      ['reverse', () => helpers.reverse('hello'), 'olleh'],
      ['length string', () => helpers.length('hello'), 5],
      ['length array', () => helpers.length([1, 2, 3]), 3],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Number Helpers', () => {
    it.each([
      ['round int', () => helpers.round(3.7), 4],
      ['round 2dp', () => helpers.round(3.456, 2), 3.46],
      ['floor', () => helpers.floor(3.7), 3],
      ['ceil', () => helpers.ceil(3.2), 4],
      ['abs', () => helpers.abs(-5), 5],
      ['add', () => helpers.add(5, 3), 8],
      ['subtract', () => helpers.subtract(5, 3), 2],
      ['multiply', () => helpers.multiply(5, 3), 15],
      ['divide', () => helpers.divide(15, 3), 5],
      ['mod', () => helpers.mod(7, 3), 1],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Array Helpers', () => {
    it.each([
      ['first', () => helpers.first([1, 2, 3]), 1],
      ['first empty', () => helpers.first([]), undefined],
      ['last', () => helpers.last([1, 2, 3]), 3],
      ['at', () => helpers.at([1, 2, 3], 1), 2],
      ['slice', () => helpers.slice([1, 2, 3, 4], 1, 3), [2, 3]],
      ['unique', () => helpers.unique([1, 2, 2, 3]), [1, 2, 3]],
      ['compact', () => helpers.compact([0, 1, false, 2, '', 3]), [1, 2, 3]],
      ['includes hit', () => helpers.includes([1, 2, 3], 2), true],
      ['includes miss', () => helpers.includes([1, 2, 3], 4), false],
      ['indexOf hit', () => helpers.indexOf([1, 2, 3], 2), 1],
      ['indexOf miss', () => helpers.indexOf([1, 2, 3], 4), -1],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Object Helpers', () => {
    it.each([
      ['keys', () => helpers.keys({ a: 1, b: 2 }), ['a', 'b']],
      ['values', () => helpers.values({ a: 1, b: 2 }), [1, 2]],
      ['entries', () => helpers.entries({ a: 1 }), [['a', 1]]],
      ['get nested', () => helpers.get({ a: { b: { c: 1 } } }, 'a.b.c'), 1],
      ['get default', () => helpers.get({ a: {} }, 'a.b.c', 'default'), 'default'],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Comparison Helpers', () => {
    it.each([
      ['eq same', () => helpers.eq(1, 1), true],
      ['eq diff', () => helpers.eq(1, 2), false],
      ['ne diff', () => helpers.ne(1, 2), true],
      ['ne same', () => helpers.ne(1, 1), false],
      ['lt true', () => helpers.lt(1, 2), true],
      ['lt false', () => helpers.lt(2, 1), false],
      ['gt true', () => helpers.gt(2, 1), true],
      ['gt false', () => helpers.gt(1, 2), false],
      ['and both', () => helpers.and(true, true), true],
      ['and one false', () => helpers.and(true, false), false],
      ['or one true', () => helpers.or(true, false), true],
      ['or both false', () => helpers.or(false, false), false],
      ['not true', () => helpers.not(true), false],
      ['not false', () => helpers.not(false), true],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Type Helpers', () => {
    it.each([
      ['isArray []', () => helpers.isArray([]), true],
      ['isArray {}', () => helpers.isArray({}), false],
      ['isObject {}', () => helpers.isObject({}), true],
      ['isObject []', () => helpers.isObject([]), false],
      ['isObject null', () => helpers.isObject(null), false],
      ['isString hello', () => helpers.isString('hello'), true],
      ['isString 123', () => helpers.isString(123), false],
      ['isNumber 123', () => helpers.isNumber(123), true],
      ["isNumber '123'", () => helpers.isNumber('123'), false],
      ["isEmpty ''", () => helpers.isEmpty(''), true],
      ['isEmpty []', () => helpers.isEmpty([]), true],
      ['isEmpty {}', () => helpers.isEmpty({}), true],
      ['isEmpty null', () => helpers.isEmpty(null), true],
      ['isEmpty a', () => helpers.isEmpty('a'), false],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Output Helpers', () => {
    it.each([
      ['json compact', () => helpers.json({ a: 1 }), '{"a":1}'],
      ['json pretty', () => helpers.json({ a: 1 }, 2), '{\n  "a": 1\n}'],
      ['safe passthrough', () => helpers.safe('<b>bold</b>'), '<b>bold</b>'],
      ['defaultValue fallback', () => helpers.defaultValue(null, 'fallback'), 'fallback'],
      ['defaultValue value', () => helpers.defaultValue('value', 'fallback'), 'value'],
      ['conditional true', () => helpers.conditional(true, 'yes', 'no'), 'yes'],
      ['conditional false', () => helpers.conditional(false, 'yes', 'no'), 'no'],
    ] as const)('%s', (_label, run, want) => {
      expect(run()).toEqual(want);
    });
  });

  describe('Edge Cases', () => {
    describe('truncate edge cases', () => {
      it.each([
        ['hello world', 2, '...', '...'],
        ['hello world', 3, '...', '...'],
        ['hello', 1, '.....', '.....'],
        ['hello world', 8, '...', 'hello...'],
      ] as const)('truncate(%j, %i, %j) is %j', (input, len, suffix, want) => {
        expect(helpers.truncate(input, len, suffix)).toBe(want);
      });
    });

    describe('divide edge cases', () => {
      it.each([
        ['division by zero', () => helpers.divide(10, 0)],
        ['null dividend', () => helpers.divide(null, 5)],
        ['NaN divisor', () => helpers.divide(10, NaN)],
      ] as const)('returns empty string for %s', (_label, run) => {
        expect(run()).toBe('');
      });
    });

    describe('mod edge cases', () => {
      it('should return empty string for mod by zero', () => {
        expect(helpers.mod(10, 0)).toBe('');
      });
    });

    describe('get helper security', () => {
      it.each([
        [{ name: 'test' }, '__proto__', undefined],
        [{ name: 'test' }, 'constructor', undefined],
        [{ nested: { value: 'test' } }, '__proto__.polluted', undefined],
        [{ a: { b: { c: 'deep' } } }, 'a.b.c', 'deep'],
      ] as const)('get %j is %j', (obj, path, want) => {
        expect(helpers.get(obj, path)).toBe(want);
        expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
      });
    });
  });
});

describe('Template Engine', () => {
  describe('createEngine()', () => {
    it('should create engine with defaults', async () => {
      const engine = createEngine();
      expect(engine.compile).toBeInstanceOf(Function);
      expect(engine.render).toBeInstanceOf(Function);
      expect(engine.renderString).toBeInstanceOf(Function);
      expect(engine.registerPartial).toBeInstanceOf(Function);
      expect(await engine.renderString('{{name}}', { name: 'Test' })).toBe('Test');
    });

    it('should register and render partial', async () => {
      const engine = createEngine();
      engine.registerPartial('greeting', 'Hello {{name}}');
      const result = await engine.renderString('{{> greeting}}', { name: 'World' });
      expect(result).toBe('Hello World');
    });

    it('should register custom helper', async () => {
      const engine = createEngine();
      engine.registerHelper('shout', (v) => String(v).toUpperCase() + '!');
      const result = await engine.renderString('{{name | shout}}', { name: 'hello' });
      expect(result).toBe('HELLO!');
    });
  });
});

describe('Integration Tests', () => {
  it('should render a page with partials', async () => {
    const engine = createEngine();

    engine.registerPartial('header', '<header>{{title}}</header>');
    engine.registerPartial('footer', '<footer>© {{year}}</footer>');

    const template = `
{{> header}}
<main>{{content}}</main>
{{> footer}}
    `.trim();

    const result = await engine.renderString(template, {
      title: 'My App',
      year: 2024,
      content: 'Hello World'
    });

    expect(result).toContain('<header>My App</header>');
    expect(result).toContain('<main>Hello World</main>');
    expect(result).toContain('<footer>© 2024</footer>');
  });

  it('should handle complex nested iteration', () => {
    const template = compile(`
{{#each departments}}
<h2>{{name}}</h2>
{{#each employees}}
<p>{{name}} - {{title}}</p>
{{/each}}
{{/each}}
    `.trim());

    const data = {
      departments: [
        {
          name: 'Engineering',
          employees: [
            { name: 'Alice', title: 'Senior Dev' },
            { name: 'Bob', title: 'Junior Dev' }
          ]
        },
        {
          name: 'Design',
          employees: [
            { name: 'Carol', title: 'Lead Designer' }
          ]
        }
      ]
    };

    const result = template.render(data);

    expect(result).toContain('<h2>Engineering</h2>');
    expect(result).toContain('<h2>Design</h2>');
    expect(result).toContain('<p>Alice - Senior Dev</p>');
    expect(result).toContain('<p>Carol - Lead Designer</p>');
  });
});

describe('Advanced Edge Cases', () => {
  describe('Nested Blocks', () => {
    it('should handle deeply nested if blocks', () => {
      const template = compile(`
{{#if a}}
  {{#if b}}
    {{#if c}}
      deep
    {{/if}}
  {{/if}}
{{/if}}
      `.trim());
      expect(template.render({ a: true, b: true, c: true })).toContain('deep');
      expect(template.render({ a: true, b: true, c: false })).not.toContain('deep');
    });

    it('should handle nested each with different contexts', () => {
      const template = compile(`
{{#each users}}
{{name}}:{{#each ../roles}}{{this}}{{/each}}
{{/each}}
      `.trim());
      const result = template.render({
        users: [{ name: 'Alice' }, { name: 'Bob' }],
        roles: ['admin', 'user']
      });
      expect(result).toContain('Alice:');
      expect(result).toContain('Bob:');
    });

    it('should handle each inside if', () => {
      const template = compile('{{#if show}}{{#each items}}{{this}}{{/each}}{{/if}}');
      expect(template.render({ show: true, items: [1, 2, 3] })).toBe('123');
      expect(template.render({ show: false, items: [1, 2, 3] })).toBe('');
    });

    it('should handle if inside each', () => {
      const template = compile('{{#each items}}{{#if active}}{{name}}{{/if}}{{/each}}');
      const data = {
        items: [
          { name: 'A', active: true },
          { name: 'B', active: false },
          { name: 'C', active: true }
        ]
      };
      expect(template.render(data)).toBe('AC');
    });
  });

  describe('Special Variables', () => {
    it('should access @root from nested context', () => {
      const template = compile('{{#with user}}{{@root.siteName}}: {{name}}{{/with}}');
      expect(template.render({ siteName: 'MySite', user: { name: 'John' } })).toBe('MySite: John');
    });

    it('should access @first and @last in each', () => {
      const template = compile('{{#each items}}{{#if @first}}[{{/if}}{{this}}{{#if @last}}]{{/if}}{{/each}}');
      expect(template.render({ items: ['a', 'b', 'c'] })).toBe('[abc]');
    });

    it('should provide correct @index values', () => {
      const template = compile('{{#each items}}{{@index}}:{{this}} {{/each}}');
      expect(template.render({ items: ['a', 'b', 'c'] })).toBe('0:a 1:b 2:c ');
    });
  });

  describe('Empty and Null Values', () => {
    it.each([
      { tpl: '{{#each items}}{{this}}{{/each}}', data: { items: [] }, want: '' },
      { tpl: '{{#if value}}yes{{/if}}', data: { value: null }, want: '' },
      { tpl: 'Hello {{name}}!', data: {}, want: 'Hello !' },
      { tpl: '{{a.b.c.d.e}}', data: {}, want: '' },
      { tpl: '{{#if name}}has name{{/if}}', data: { name: '' }, want: '' },
      { tpl: '{{#if count}}has count{{/if}}', data: { count: 0 }, want: '' },
    ])('empty/null case $tpl', ({ tpl, data, want }) => {
      expect(compile(tpl).render(data)).toBe(want);
    });
  });

  describe('Type Coercion', () => {
    it('should convert numbers to strings', () => {
      const template = compile('Value: {{value}}');
      expect(template.render({ value: 42 })).toBe('Value: 42');
    });

    it('should convert booleans to strings', () => {
      const template = compile('Active: {{active}}');
      expect(template.render({ active: true })).toBe('Active: true');
    });

    it('should handle objects in output', () => {
      const template = compile('{{{data | json}}}');
      expect(template.render({ data: { a: 1 } })).toBe('{"a":1}');
    });
  });

  describe('Whitespace Handling', () => {
    it.each([
      { tpl: '  hello  world  ', data: {}, want: '  hello  world  ' },
      { tpl: 'line1\n\tline2\n\t\tline3', data: {}, want: 'line1\n\tline2\n\t\tline3' },
      { tpl: '{{  name  }}', data: { name: 'test' }, want: 'test' },
    ])('whitespace $tpl', ({ tpl, data, want }) => {
      expect(compile(tpl).render(data)).toBe(want);
    });
  });
});

describe('Async Rendering', () => {
  it('should render async with renderAsync', async () => {
    const template = compile('Hello {{name}}!');
    const result = await template.renderAsync({ name: 'World' });
    expect(result).toBe('Hello World!');
  });

  it('should handle async helpers', async () => {
    const template = compile('{{value | asyncDouble}}', {
      helpers: {
        asyncDouble: async (v) => {
          await new Promise(resolve => setTimeout(resolve, 1));
          return (Number(v) * 2).toString();
        }
      }
    });
    const result = await template.renderAsync({ value: 5 });
    expect(result).toBe('10');
  });

  it('should render each blocks async', async () => {
    const template = compile('{{#each items}}{{this}}{{/each}}');
    const result = await template.renderAsync({ items: [1, 2, 3] });
    expect(result).toBe('123');
  });
});

describe('Security', () => {
  describe('XSS Prevention', () => {
    it('escapes every value with the HTML-escaping oracle, plain text included', () => {
      const esc = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      const corpus = [
        '<script>alert("XSS")</script>',
        'A & B',
        '"quoted"',
        "it's",
        '5 > 3',
        '5 > 3 && 10 <= 20',
        'a < 5 && 5 > 2',
        '10 <= 20 && 20 >= 10',
        '<img src=x onerror=alert(1)>',
        '<img src=x',
        '<scr<script>ipt>alert(1)</script>',
        '<a title=">">ok</a>',
        '<<script>alert(1)<</script>',
      ];
      const template = compile('{{v}}');
      for (const input of corpus) expect(template.render({ v: input })).toBe(esc(input));
    });

    it.each([
      { tpl: '{{{html}}}', value: '<b>bold</b>' },
      { tpl: '{{& html}}', value: '<i>italic</i>' },
    ])('raw mode $tpl does not escape', ({ tpl, value }) => {
      expect(compile(tpl).render({ html: value })).toBe(value);
    });
  });

  describe('Prototype Pollution Prevention', () => {
    it.each([
      { tpl: '{{__proto__}}', data: {} },
      { tpl: '{{constructor}}', data: {} },
      { tpl: '{{obj.__proto__}}', data: { obj: { name: 'test' } } },
      { tpl: '{{constructor.constructor}}', data: {} },
      { tpl: '{{a.__proto__.polluted}}', data: { a: {} } },
      { tpl: '{{obj | get "__proto__"}}', data: { obj: { name: 'test' } } },
      { tpl: '{{obj | get "constructor"}}', data: { obj: { name: 'test' } } },
      { tpl: '{{constructor.constructor("return this")()}}', data: {} },
    ])('blocks $tpl', ({ tpl, data }) => {
      expect(compile(tpl).render(data)).toBe('');
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
      expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    });

    it('allows legitimate property access', () => {
      expect(compile('{{user.name}}').render({ user: { name: 'Alice' } })).toBe('Alice');
    });
  });

  describe('Recursion Protection', () => {
    it('should prevent infinite partial recursion', () => {
      const template = compile('{{>recursive}}', {
        partials: {
          recursive: '{{>recursive}}'
        }
      });

      expect(() => template.render({})).toThrow(/Maximum template nesting depth/);
    });

    it('should prevent mutual partial recursion', () => {
      const template = compile('{{>a}}', {
        partials: {
          a: '{{>b}}',
          b: '{{>a}}'
        }
      });

      expect(() => template.render({})).toThrow(/Maximum template nesting depth/);
    });

    it('should allow reasonable partial nesting', () => {
      const template = compile('{{>level1}}', {
        partials: {
          level1: '1{{>level2}}',
          level2: '2{{>level3}}',
          level3: '3'
        }
      });

      expect(template.render({})).toBe('123');
    });
  });


});

describe('Helper Combinations', () => {
  it('should chain string helpers', () => {
    const template = compile('{{name | trim | upper | truncate 5 "..."}}');
    expect(template.render({ name: '  hello world  ' })).toBe('HE...');
  });

  it('should chain number helpers', () => {
    const template = compile('{{value | add 10 | multiply 2}}');
    expect(template.render({ value: 5 })).toBe('30');
  });

  it('should use default with other helpers', () => {
    const template = compile('{{name | default "Anonymous" | upper}}');
    expect(template.render({})).toBe('ANONYMOUS');
    expect(template.render({ name: 'john' })).toBe('JOHN');
  });

  it('should handle conditional helper', () => {
    const template = compile('{{active | if "Yes" "No"}}');
    expect(template.render({ active: true })).toBe('Yes');
    expect(template.render({ active: false })).toBe('No');
  });
});

describe('Engine Advanced', () => {
  it('should handle multiple partials in same template', async () => {
    const engine = createEngine();
    engine.registerPartial('a', '[A]');
    engine.registerPartial('b', '[B]');
    engine.registerPartial('c', '[C]');

    const result = await engine.renderString('{{>a}}{{>b}}{{>c}}', {});
    expect(result).toBe('[A][B][C]');
  });

  it('should handle partial with data context', async () => {
    const engine = createEngine();
    engine.registerPartial('user', '{{name}} ({{age}})');

    const result = await engine.renderString('{{>user person}}', {
      person: { name: 'John', age: 30 }
    });
    expect(result).toBe('John (30)');
  });

  it('should handle nested partials', async () => {
    const engine = createEngine();
    engine.registerPartial('inner', '{{value}}');
    engine.registerPartial('outer', '[{{>inner}}]');

    const result = await engine.renderString('{{>outer}}', { value: 'test' });
    expect(result).toBe('[test]');
  });

  it('should cache compiled templates', async () => {
    const engine = createEngine({ cache: true });

    const template = '{{name}}';
    const result1 = await engine.renderString(template, { name: 'First' });
    const result2 = await engine.renderString(template, { name: 'Second' });

    expect(result1).toBe('First');
    expect(result2).toBe('Second');
  });

  it('should work without cache', async () => {
    const engine = createEngine({ cache: false });

    const result = await engine.renderString('{{name}}', { name: 'Test' });
    expect(result).toBe('Test');
  });
});

describe('Error Handling', () => {
  describe('Parse Errors', () => {


    it('should include line/column in error', () => {
      try {
        parse('line1\n{{name');
        expect.fail('Should have thrown');
      } catch (e) {
        expect(e).toBeInstanceOf(TemplateParseError);
        expect((e as TemplateParseError).line).toBe(2);
        expect((e as TemplateParseError).column).toBe(1);
        expect((e as Error).message).toBe('Unclosed template tag at line 2, column 1');
      }
    });
  });

  describe('Render Errors', () => {
    it('should not throw on missing variable', () => {
      const template = compile('{{missing}}');
      expect(template.render({})).toBe('');
    });

    it('should not throw on missing nested path', () => {
      const template = compile('{{a.b.c}}');
      expect(template.render({})).toBe('');
    });

    it('should handle helper errors gracefully', () => {
      const template = compile('{{value | badHelper}}', {
        helpers: {
          badHelper: () => { throw new Error('Helper error'); }
        }
      });
      expect(() => template.render({ value: 'test' })).toThrow();
    });
  });
});

describe('Real-World Scenarios', () => {
  it('should render an email template', () => {
    const template = compile(
      'Dear {{user.name | capitalize}},\n\n' +
      'Thank you for your order #{{order.id}}.\n\n' +
      'Items:\n' +
      '{{#each order.items}}\n' +
      '- {{name}} x{{quantity}} @ ${{price | round 2}}\n' +
      '{{/each}}\n\n' +
      'Total: ${{order.total | round 2}}\n\n' +
      'Best regards,\n' +
      '{{company}}'
    );

    const data = {
      user: { name: 'john' },
      order: {
        id: '12345',
        items: [
          { name: 'Widget', quantity: 2, price: 9.99 },
          { name: 'Gadget', quantity: 1, price: 24.99 }
        ],
        total: 44.97
      },
      company: 'ACME Corp'
    };

    const result = template.render(data);
    expect(result).toContain('Dear John');
    expect(result).toContain('order #12345');
    expect(result).toContain('Widget x2');
    expect(result).toContain('44.97');
  });

  it('should render a navigation menu', () => {
    const template = compile(
      '<nav>\n' +
      '{{#each items}}\n' +
      '<a href="{{url}}" class="{{#if active}}active{{/if}}">{{label}}</a>\n' +
      '{{/each}}\n' +
      '</nav>'
    );

    const data = {
      items: [
        { url: '/', label: 'Home', active: true },
        { url: '/about', label: 'About', active: false },
        { url: '/contact', label: 'Contact', active: false }
      ]
    };

    const result = template.render(data);
    expect(result).toContain('class="active"');
    expect(result).toContain('href="/"');
    expect(result).toContain('>Home</a>');
  });

  it('should render a product card', () => {
    const template = compile(
      '<div class="product">\n' +
      '  <h2>{{name}}</h2>\n' +
      '  <p class="price">${{price | round 2}}</p>\n' +
      '  {{#if onSale}}\n' +
      '  <span class="badge">SALE!</span>\n' +
      '  {{/if}}\n' +
      '  <p>{{description | truncate 100 "..."}}</p>\n' +
      '</div>'
    );

    const data = {
      name: 'Super Widget',
      price: 29.99,
      onSale: true,
      description: 'This is a really long description that should be truncated because it exceeds the maximum allowed length for the product card display area.'
    };

    const result = template.render(data);
    expect(result).toContain('<h2>Super Widget</h2>');
    expect(result).toContain('$29.99');
    expect(result).toContain('SALE!');
    expect(result).toContain('...');
  });

  it('should render a data table', () => {
    const template = compile(
      '<table>\n' +
      '<thead><tr><th>#</th><th>Name</th><th>Email</th></tr></thead>\n' +
      '<tbody>\n' +
      '{{#each users}}\n' +
      '<tr class="{{#if @first}}first{{/if}}{{#if @last}}last{{/if}}">\n' +
      '<td>{{@index | add 1}}</td>\n' +
      '<td>{{name}}</td>\n' +
      '<td>{{email}}</td>\n' +
      '</tr>\n' +
      '{{/each}}\n' +
      '</tbody>\n' +
      '</table>'
    );

    const data = {
      users: [
        { name: 'Alice', email: 'alice@example.com' },
        { name: 'Bob', email: 'bob@example.com' },
        { name: 'Carol', email: 'carol@example.com' }
      ]
    };

    const result = template.render(data);
    expect(result).toContain('class="first"');
    expect(result).toContain('class="last"');
    expect(result).toContain('<td>1</td>');
    expect(result).toContain('<td>3</td>');
  });
});

describe('Performance', () => {
  it('should compile templates efficiently', () => {
    const template = '{{#each items}}{{name}}{{/each}}';
    const start = performance.now();

    for (let i = 0; i < 1000; i++) {
      compile(template);
    }

    const duration = performance.now() - start;
    expect(duration).toBeLessThan(500);
  });

  it('should render efficiently', () => {
    const template = compile('{{#each items}}{{name}}{{/each}}');
    const data = { items: Array.from({ length: 100 }, (_, i) => ({ name: `Item ${i}` })) };

    const start = performance.now();

    for (let i = 0; i < 1000; i++) {
      template.render(data);
    }

    const duration = performance.now() - start;
    expect(duration).toBeLessThan(1000);
  });

  it('should handle large datasets', () => {
    const template = compile('{{#each items}}{{name}}{{/each}}');
    const data = { items: Array.from({ length: 10000 }, (_, i) => ({ name: `Item ${i}` })) };

    const start = performance.now();
    template.render(data);
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(500);
  });

  it('should handle complex nested templates', () => {
    const template = compile(
      '{{#each categories}}\n' +
      '<h2>{{name}}</h2>\n' +
      '{{#each items}}\n' +
      '<div>{{name}} - ${{price}}</div>\n' +
      '{{/each}}\n' +
      '{{/each}}'
    );

    const data = {
      categories: Array.from({ length: 10 }, (_, i) => ({
        name: `Category ${i}`,
        items: Array.from({ length: 100 }, (_, j) => ({
          name: `Item ${j}`,
          price: (Math.random() * 100).toFixed(2)
        }))
      }))
    };

    const start = performance.now();
    template.render(data);
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(500);
  });
});

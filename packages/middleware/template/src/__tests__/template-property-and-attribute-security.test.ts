import { describe, expect, it } from 'vitest';
import { compile } from '../index';

function seededStrings(count: number, seed = 0x5f3759df): string[] {
  const alphabet = 'abcXYZ019 \t\n\r\f=/"\'`<>\\&;()';
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s;
  };
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = next() % 24;
    let str = '';
    for (let j = 0; j < len; j++) {
      str += alphabet[next() % alphabet.length] ?? '';
    }
    out.push(str);
  }
  return out;
}

describe('template property resolution security', () => {
  it('does not resolve inherited class methods or Object.prototype properties', () => {
    class SecretService {
      name = 'public';
      secretMethod() {
        return 'SECRET_API_KEY_123';
      }
    }
    const svc = new SecretService();
    const tpl = compile('{{svc.name}}|{{svc.secretMethod}}|{{svc.toString}}|{{svc.valueOf}}');
    const out = tpl.render({ svc });
    expect(out).toBe('public|||');
    expect(out).not.toContain('SECRET_API_KEY_123');
    expect(out).not.toContain('function');
  });

  it('does not invoke getters on data objects during render', () => {
    let sideEffect = 0;
    const obj = {
      safe: 'ok',
      get trap() {
        sideEffect++;
        return 'leaked';
      },
      get throwingTrap() {
        throw new Error('getter invoked');
      },
    };
    const tpl = compile('{{obj.safe}}|{{obj.trap}}|{{obj.throwingTrap}}');
    const out = tpl.render({ obj });
    expect(out).toBe('ok||');
    expect(sideEffect).toBe(0);
  });

  it('does not disclose function source when a function is an own property', () => {
    const fn = () => 'INTERNAL_SECRET';
    const tpl = compile('{{fn}}');
    const out = tpl.render({ fn });
    expect(out).toBe('');
    expect(out).not.toContain('INTERNAL_SECRET');
  });

  it('still resolves own array indices and own nested data properties', () => {
    const tpl = compile('{{items.0.title}}|{{items.1}}');
    expect(tpl.render({ items: [{ title: 'first' }, 'second'] })).toBe('first|second');
  });

  it('property: never leaks prototype-chain keys across arbitrary object graphs', () => {
    const protoKeys = ['toString', 'valueOf', 'hasOwnProperty', 'constructor', '__proto__'];
    for (const key of protoKeys) {
      const out = compile(`{{obj.${key}}}`).render({ obj: { a: 1 } });
      expect(out).toBe('');
    }
  });

  it('does not allow the get helper to read inherited getters or prototype properties (RT-ASSETS-4)', () => {
    let getterInvoked = 0;
    class Base {
      get secret(): string {
        getterInvoked += 1;
        return 'INHERITED-GETTER-VALUE';
      }
    }
    class User extends Base {
      safe = 'ok';
      get ownTrap(): string {
        getterInvoked += 1;
        return 'OWN-GETTER-VALUE';
      }
    }
    const user = new User();
    const out = compile('{{user | get "safe" "fallback"}}|{{user | get "secret" "fallback"}}|{{user | get "ownTrap" "fallback"}}|{{user | get "toString" "fallback"}}').render({ user });
    expect(out).toBe('ok|fallback|fallback|fallback');
    expect(getterInvoked).toBe(0);
  });
});

describe('template unquoted attribute escaping', () => {
  it('prevents attribute breakout in unquoted HTML attributes', () => {
    const tpl = compile('<img src={{url}}>');
    const out = tpl.render({ url: 'x onerror=alert(1)' });
    expect(out).not.toMatch(/\sonerror=/i);
    expect(out).toBe('<img src=x&#32;onerror&#61;alert(1)>');
  });

  it('escapes tabs, newlines, slashes, and equals in unquoted attributes', () => {
    const tpl = compile('<div data-x={{val}}></div>');
    const out = tpl.render({ val: 'a\tb\nc/d=e`f' });
    const inner = out.slice('<div data-x='.length, -'></div>'.length);
    expect(inner).not.toMatch(/[\s=/`]/);
    expect(out).toContain('&#9;');
    expect(out).toContain('&#10;');
    expect(out).toContain('&#47;');
    expect(out).toContain('&#61;');
    expect(out).toContain('&#96;');
  });

  it('preserves normal spaces inside quoted attributes and text nodes', () => {
    const tpl = compile('<img alt="{{alt}}" title=\'{{title}}\'>{{body}}');
    const out = tpl.render({ alt: 'a b', title: 'c d', body: 'e f' });
    expect(out).toBe('<img alt="a b" title=\'c d\'>e f');
  });

  it('property: unquoted attribute interpolation never produces unescaped whitespace or =', () => {
    for (const val of seededStrings(100)) {
      const out = compile('<div data-v={{val}}>').render({ val });
      const inner = out.slice('<div data-v='.length, -1);
      expect(inner).not.toMatch(/[\s=<>"'`/]/);
    }
  });

  it('marks interpolations after a block that ends in an unquoted attribute context', () => {
    const tpl = compile('<div {{#if flag}}data-x={{/if}}{{val}}>');
    const taken = tpl.render({ flag: true, val: 'a onerror=alert(1)' });
    expect(taken).not.toMatch(/\sonerror=/i);
    expect(taken).toContain('&#32;');
    expect(taken).toContain('&#61;');
  });
});

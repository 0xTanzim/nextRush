import { describe, expect, it } from 'vitest';
import { compile } from '../compiler';

describe('XSS Prevention — attribute-breakout vector', () => {
  it('a value attempting to break out of a quoted attribute and inject onerror is escaped, staying inside the attribute', () => {
    const template = compile('<img src="{{url}}">');
    const malicious = 'x.png" onerror="alert(1)"';
    const result = template.render({ url: malicious });

    expect(result).toBe('<img src="x.png&quot; onerror=&quot;alert(1)&quot;">');
    expect(result).not.toMatch(/"\s*onerror=/);
  });
});

describe('XSS Prevention — javascript: URL vector (documented limitation, not a NextRush defect)', () => {
  it('FINDING: a javascript: URL in an href-bound value passes through HTML-escaping unchanged', () => {
    const template = compile('<a href="{{url}}">click</a>');
    const result = template.render({ url: 'javascript:alert(1)' });

    expect(result).toBe('<a href="javascript:alert(1)">click</a>');
  });

  it('confirms the escape function itself never touches the colon character (root cause of the above)', () => {
    const template = compile('{{value}}');
    expect(template.render({ value: 'javascript:alert(1)' })).toBe('javascript:alert(1)');
  });
});

import { describe, expect, it } from 'vitest';
import { formatCode } from './formatter.ts';

describe('formatter', () => {
  it('formats JavaScript indentation while preserving strings and comments', () => {
    const input = [
      'function main() {',
      'const msg = "{ not a brace }";',
      'if (msg) {',
      'console.log(msg);',
      '}',
      '}',
    ].join('\n');

    const res = formatCode(input, 'SERVER_JS');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.formatted).toBe(
        [
          'function main() {',
          '  const msg = "{ not a brace }";',
          '  if (msg) {',
          '    console.log(msg);',
          '  }',
          '}',
          '',
        ].join('\n'),
      );
    }
  });

  it('formats valid JSON and returns error for invalid JSON', () => {
    const okRes = formatCode(
      '{"timeZone":"Asia/Tokyo","runtimeVersion":"V8"}',
      'JSON',
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.formatted).toBe(
        '{\n  "timeZone": "Asia/Tokyo",\n  "runtimeVersion": "V8"\n}\n',
      );
    }

    const badRes = formatCode('{invalid', 'JSON');
    expect(badRes.ok).toBe(false);
  });

  it('formats HTML tag indentation including void tags', () => {
    const input = [
      '<div>',
      '<p>Hello<br>World</p>',
      '<ul>',
      '<li>Item</li>',
      '</ul>',
      '</div>',
    ].join('\n');

    const res = formatCode(input, 'HTML');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.formatted).toBe(
        [
          '<div>',
          '  <p>Hello<br>World</p>',
          '  <ul>',
          '    <li>Item</li>',
          '  </ul>',
          '</div>',
          '',
        ].join('\n'),
      );
    }
  });
});

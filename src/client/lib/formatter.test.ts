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

  it('preserves <script> and <style> bodies verbatim in HTML formatting', () => {
    const input = [
      '<html>',
      '<head>',
      '<style>',
      '.btn { color: red; }',
      '</style>',
      '</head>',
      '<body>',
      '<script>',
      'if (a < b) {',
      '  const x = "<span>" + a;',
      '}',
      '</script>',
      '<div>ok</div>',
      '</body>',
      '</html>',
    ].join('\n');

    const res = formatCode(input, 'HTML');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.formatted).toBe(
        [
          '<html>',
          '  <head>',
          '    <style>',
          '.btn { color: red; }',
          '</style>',
          '  </head>',
          '  <body>',
          '    <script>',
          'if (a < b) {',
          '  const x = "<span>" + a;',
          '}',
          '</script>',
          '    <div>ok</div>',
          '  </body>',
          '</html>',
          '',
        ].join('\n'),
      );
    }
  });

  it('handles regex literals containing backticks and braces without corrupting following lines', () => {
    const input = [
      'function clean(s) {',
      'const stripped = s.replace(/`/g, "").replace(/{/g, "");',
      'const tpl = `hello \x24{stripped}`;',
      'return tpl;',
      '}',
    ].join('\n');

    const res = formatCode(input, 'SERVER_JS');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.formatted).toBe(
        [
          'function clean(s) {',
          '  const stripped = s.replace(/`/g, "").replace(/{/g, "");',
          '  const tpl = `hello \x24{stripped}`;',
          '  return tpl;',
          '}',
          '',
        ].join('\n'),
      );
    }
  });

  it('handles nested template literals and updates depth on template closing line', () => {
    const input = [
      'function build(name) {',
      'if (name) {',
      'const html = `',
      '  <div>\x24{`Hello \x24{name}`}</div>',
      '`; }',
      'return 1;',
      '}',
    ].join('\n');

    const res = formatCode(input, 'SERVER_JS');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.formatted).toBe(
        [
          'function build(name) {',
          '  if (name) {',
          '    const html = `',
          '  <div>\x24{`Hello \x24{name}`}</div>',
          '`; }',
          '  return 1;',
          '}',
          '',
        ].join('\n'),
      );
    }
  });

  it('preserves trailing whitespace on multiline template and textarea opening lines and handles backslash string continuation', () => {
    const jsInput = [
      'function demo() {',
      'const tpl = `line1   ',
      'line2`;',
      'const s = "hello \\',
      '{ not a brace }";',
      'return tpl + s;',
      '}',
    ].join('\n');

    const jsRes = formatCode(jsInput, 'SERVER_JS');
    expect(jsRes.ok).toBe(true);
    if (jsRes.ok) {
      expect(jsRes.formatted).toContain('  const tpl = `line1   \n');
      expect(jsRes.formatted).toContain('  return tpl + s;\n}');
    }

    const htmlInput = [
      '<div>',
      '<textarea>keep   ',
      'next</textarea></div>',
    ].join('\n');
    const htmlRes = formatCode(htmlInput, 'HTML');
    expect(htmlRes.ok).toBe(true);
    if (htmlRes.ok) {
      expect(htmlRes.formatted).toBe(
        ['<div>', '  <textarea>keep   ', 'next</textarea></div>', ''].join(
          '\n',
        ),
      );
    }
  });

  it('handles quoted angle brackets in HTML attributes, same-line raw tags, <pre> comments, and refuses GAS <? ?> scriptlets', () => {
    const quotedAttr = [
      '<textarea title="a < b > c">',
      '   keep',
      '',
      '',
      'end',
      '</textarea>',
    ].join('\n');
    const quotedRes = formatCode(quotedAttr, 'HTML');
    expect(quotedRes.ok).toBe(true);
    if (quotedRes.ok) {
      expect(quotedRes.formatted).toContain('\n   keep\n\n\nend\n');
    }

    const sameLineScript = [
      '<script>const marker = "<textarea></textarea>";',
      'const result = `a',
      '   keep',
      'end`;',
      '</script>',
    ].join('\n');
    const scriptRes = formatCode(sameLineScript, 'HTML');
    expect(scriptRes.ok).toBe(true);
    if (scriptRes.ok) {
      expect(scriptRes.formatted).toContain('\n   keep\nend`;\n');
    }

    const preComment = ['<pre>', '<!-- </pre> -->', '   keep', '</pre>'].join(
      '\n',
    );
    const preRes = formatCode(preComment, 'HTML');
    expect(preRes.ok).toBe(true);
    if (preRes.ok) {
      expect(preRes.formatted).toContain('\n   keep\n</pre>');
    }

    const scriptletHtml = [
      '<div>',
      '<? const text = `a\n   keep\nend`; ?>',
      '</div>',
    ].join('\n');
    const scriptletRes = formatCode(scriptletHtml, 'HTML');
    expect(scriptletRes.ok).toBe(false);
  });

  it('matches HTML raw close tags with ASCII case-insensitivity even after expanding Unicode characters', () => {
    const html = [
      '<div>',
      '<textarea>İ</TEXTAREA>',
      '<p>after</p>',
      '</div>',
    ].join('\n');
    const res = formatCode(html, 'HTML');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.formatted).toBe(
        [
          '<div>',
          '  <textarea>İ</TEXTAREA>',
          '  <p>after</p>',
          '</div>',
          '',
        ].join('\n'),
      );
    }

    const repeated = `${'<pre>x</pre>'.repeat(500)}\n<p>ok</p>`;
    const repeatedRes = formatCode(repeated, 'HTML');
    expect(repeatedRes.ok).toBe(true);
  });
});

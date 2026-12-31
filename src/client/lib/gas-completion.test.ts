import { describe, expect, it } from 'vitest';
import generatedData from '../generated/gas-completions.json';
import {
  type GasCompletionsData,
  resolveGasCompletions,
} from './gas-completion.ts';

const data = generatedData as GasCompletionsData;

describe('gas-completion', () => {
  it('completes top-level GAS globals when typing >= 2 characters', () => {
    const res = resolveGasCompletions('const ss = Spr', data);
    expect(res).not.toBeNull();
    expect(res?.prefixLength).toBe(3);
    expect(res?.options.some((o) => o.label === 'SpreadsheetApp')).toBe(true);
    expect(res?.options.some((o) => o.label === 'doGet')).toBe(true);
  });

  it('returns null for 1-character implicit trigger but completes on explicit trigger', () => {
    expect(resolveGasCompletions('S', data, false)).toBeNull();
    const explicit = resolveGasCompletions('S', data, true);
    expect(explicit).not.toBeNull();
    expect(explicit?.prefixLength).toBe(1);
  });

  it('completes direct members of a GAS global service', () => {
    const res = resolveGasCompletions('UrlFetchApp.', data);
    expect(res).not.toBeNull();
    expect(res?.prefixLength).toBe(0);
    expect(res?.options.some((o) => o.label === 'fetch')).toBe(true);
  });

  it('completes chained return-type members', () => {
    const res = resolveGasCompletions(
      'SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getR',
      data,
    );
    expect(res).not.toBeNull();
    expect(res?.prefixLength).toBe(4);
    expect(res?.options.some((o) => o.label === 'getRange')).toBe(true);
  });

  it('completes enum properties like ContentService.MimeType.', () => {
    const res = resolveGasCompletions('ContentService.MimeType.', data);
    expect(res).not.toBeNull();
    expect(res?.options.some((o) => o.label === 'JSON')).toBe(true);
  });

  it('completes console methods', () => {
    const res = resolveGasCompletions('console.lo', data);
    expect(res).not.toBeNull();
    expect(res?.prefixLength).toBe(2);
    expect(res?.options.some((o) => o.label === 'log')).toBe(true);
  });

  it('handles very long identifiers without backtracking', () => {
    const start = performance.now();
    const res = resolveGasCompletions('a'.repeat(16000), data);
    const symbolEnd = resolveGasCompletions(`${'a'.repeat(16000)}!`, data);
    const elapsed = performance.now() - start;
    expect(res?.prefixLength).toBe(16000);
    expect(symbolEnd).toBeNull();
    expect(elapsed).toBeLessThan(100);
  });

  it('propagates GAS types across variable declarations and chains', () => {
    const doc = [
      'function main() {',
      '  const ss = SpreadsheetApp.openById("abc");',
      '  const sheet = ss.getActiveSheet();',
      '  sheet.',
    ].join('\n');
    const res = resolveGasCompletions('  sheet.', data, false, doc);
    expect(res).not.toBeNull();
    expect(res?.options.some((o) => o.label === 'getRange')).toBe(true);
    expect(res?.options.some((o) => o.label === 'appendRow')).toBe(true);
  });

  it('infers element type for array callback parameter (e.g. GmailApp.search().map((thread) => ...))', () => {
    const doc = [
      'function main() {',
      '  GmailApp.search("is:unread").map((thread) => {',
      '    thread.',
    ].join('\n');
    const res = resolveGasCompletions('    thread.', data, false, doc);
    expect(res).not.toBeNull();
    expect(res?.options.some((o) => o.label === 'getFirstMessageSubject')).toBe(
      true,
    );
    expect(res?.options.some((o) => o.label === 'getMessages')).toBe(true);
  });

  it('infers element type for for...of loops and array indexing', () => {
    const doc = [
      'const threads = GmailApp.search("label:inbox");',
      'const first = threads[0];',
      'for (const t of threads) {',
      '  t.',
    ].join('\n');
    const loopRes = resolveGasCompletions('  t.', data, false, doc);
    expect(loopRes?.options.some((o) => o.label === 'getId')).toBe(true);

    const indexedRes = resolveGasCompletions('first.', data, false, doc);
    expect(indexedRes?.options.some((o) => o.label === 'getId')).toBe(true);

    const arrRes = resolveGasCompletions('threads.', data, false, doc);
    expect(arrRes?.options.some((o) => o.label === 'map')).toBe(true);
    expect(arrRes?.options.some((o) => o.label === 'filter')).toBe(true);
  });

  it('completes JS builtins, literals, JSDoc types, and local variables', () => {
    const doc = [
      '/** @param {Spreadsheet} book */',
      'function process(book) {',
      '  const text = "hello";',
      '  const now = new Date();',
      '  book.',
    ].join('\n');
    const jsdocRes = resolveGasCompletions('  book.', data, false, doc);
    expect(jsdocRes?.options.some((o) => o.label === 'getActiveSheet')).toBe(
      true,
    );

    const strRes = resolveGasCompletions('  text.', data, false, doc);
    expect(strRes?.options.some((o) => o.label === 'trim')).toBe(true);

    const dateRes = resolveGasCompletions('  now.', data, false, doc);
    expect(dateRes?.options.some((o) => o.label === 'toISOString')).toBe(true);

    const jsonRes = resolveGasCompletions('JSON.', data, false, doc);
    expect(jsonRes?.options.some((o) => o.label === 'stringify')).toBe(true);

    const topRes = resolveGasCompletions('  te', data, false, doc);
    expect(topRes?.options.some((o) => o.label === 'text')).toBe(true);
    expect(topRes?.options.some((o) => o.label === 'process')).toBe(true);
  });

  it('safely handles Object.prototype property names without throwing', () => {
    expect(() => resolveGasCompletions('constructor.', data)).not.toThrow();
    expect(() => resolveGasCompletions('toString.', data)).not.toThrow();
    expect(resolveGasCompletions('constructor.', data)).toBeNull();
  });

  it('resolves multi-dimensional array indexing, call expressions, and literal/constructor chains', () => {
    const doc = [
      'const sheet = SpreadsheetApp.getActiveSheet();',
      'const values = sheet.getDataRange().getValues();',
      'const cell = values[0][0];',
      'const str = String(42);',
      'const parts = "a,b".split(",");',
      'const iso = new Date().toISOString();',
      'cell.',
    ].join('\n');

    const strRes = resolveGasCompletions('str.', data, false, doc);
    expect(strRes?.options.some((o) => o.label === 'trim')).toBe(true);
    expect(strRes?.options.some((o) => o.label === 'fromCharCode')).toBe(false);

    const staticStringRes = resolveGasCompletions('String.', data, false, doc);
    expect(
      staticStringRes?.options.some((o) => o.label === 'fromCharCode'),
    ).toBe(true);

    const partsRes = resolveGasCompletions('parts.', data, false, doc);
    expect(partsRes?.options.some((o) => o.label === 'map')).toBe(true);

    const isoRes = resolveGasCompletions('iso.', data, false, doc);
    expect(isoRes?.options.some((o) => o.label === 'slice')).toBe(true);

    const rowRes = resolveGasCompletions('values[0].', data, false, doc);
    expect(rowRes?.options.some((o) => o.label === 'map')).toBe(true);

    const literalChainRes = resolveGasCompletions(
      '"a,b".split(",").',
      data,
      false,
      doc,
    );
    expect(literalChainRes?.options.some((o) => o.label === 'map')).toBe(true);
  });

  it('handles GoogleAppsScript.* JSDoc names, for...of with call expressions, and ignores commented declarations', () => {
    const doc = [
      '// const SpreadsheetApp = "mock";',
      '/** Regular doc comment */',
      'const unrelated = 1;',
      '/** @type {GoogleAppsScript.Spreadsheet.Spreadsheet} */',
      'const book = getBook();',
      'for (const thread of GmailApp.search("is:unread")) {',
      '  thread.',
      '}',
    ].join('\n');

    const bookRes = resolveGasCompletions('book.', data, false, doc);
    expect(bookRes?.options.some((o) => o.label === 'getActiveSheet')).toBe(
      true,
    );

    const threadRes = resolveGasCompletions('  thread.', data, false, doc);
    expect(
      threadRes?.options.some((o) => o.label === 'getFirstMessageSubject'),
    ).toBe(true);

    const ssRes = resolveGasCompletions('SpreadsheetApp.', data, false, doc);
    expect(ssRes?.options.some((o) => o.label === 'openById')).toBe(true);
  });

  it('treats Map.entries() as JS.Iterator rather than an Array', () => {
    const doc = ['const m = new Map();', 'const it = m.entries();'].join('\n');
    const itRes = resolveGasCompletions('it.', data, false, doc);
    expect(itRes?.options.some((o) => o.label === 'next')).toBe(true);
    expect(itRes?.options.some((o) => o.label === 'push')).toBe(false);
  });

  it('distinguishes new Date(). from Date(). and supports multiline initializers', () => {
    const newDateRes = resolveGasCompletions('new Date().', data);
    expect(newDateRes?.options.some((o) => o.label === 'getMonth')).toBe(true);
    expect(newDateRes?.options.some((o) => o.label === 'trim')).toBe(false);

    const callDateRes = resolveGasCompletions('Date().', data);
    expect(callDateRes?.options.some((o) => o.label === 'trim')).toBe(true);

    const doc = [
      'const arr = [',
      '  1, 2,',
      '];',
      'const d = new Date(',
      '  2026, 0, 1,',
      ');',
      'const s = "a;b";',
    ].join('\n');
    expect(
      resolveGasCompletions('arr.', data, false, doc)?.options.some(
        (o) => o.label === 'map',
      ),
    ).toBe(true);
    expect(
      resolveGasCompletions('d.', data, false, doc)?.options.some(
        (o) => o.label === 'getFullYear',
      ),
    ).toBe(true);
    expect(
      resolveGasCompletions('s.', data, false, doc)?.options.some(
        (o) => o.label === 'trim',
      ),
    ).toBe(true);
  });

  it('ignores declarations inside normal strings, JSDoc prose, and preserves lexical state across 32k slice boundary', () => {
    const doc = [
      'log("const SpreadsheetApp = 1;");',
      '/** Example: const GmailApp = 1; */',
      'SpreadsheetApp.',
    ].join('\n');
    const ssRes = resolveGasCompletions('SpreadsheetApp.', data, false, doc);
    expect(ssRes?.options.some((o) => o.label === 'openById')).toBe(true);
    expect(ssRes?.options.some((o) => o.label === 'toFixed')).toBe(false);

    const gmailRes = resolveGasCompletions('GmailApp.', data, false, doc);
    expect(gmailRes?.options.some((o) => o.label === 'search')).toBe(true);

    const longDoc = `const big = \`${'x'.repeat(33_000)}\`;\nconst text = "ok";\ntext.`;
    const longRes = resolveGasCompletions('text.', data, false, longDoc);
    expect(longRes?.options.some((o) => o.label === 'trim')).toBe(true);
  });

  it('infers types for long single-line literals and regex literals containing brackets', () => {
    const longStrDoc = `const msg = "${'a'.repeat(700)}";\nmsg.`;
    const strRes = resolveGasCompletions('msg.', data, false, longStrDoc);
    expect(strRes?.options.some((o) => o.label === 'trim')).toBe(true);

    const longArrDoc = `const items = [${Array.from({ length: 300 }, (_, idx) => idx).join(',')}];\nitems.`;
    const arrRes = resolveGasCompletions('items.', data, false, longArrDoc);
    expect(arrRes?.options.some((o) => o.label === 'map')).toBe(true);

    const regexDoc = 'const re = /[)]/;\nre.';
    const regexRes = resolveGasCompletions('re.', data, false, regexDoc);
    expect(regexRes?.options.some((o) => o.label === 'test')).toBe(true);

    const slashClassDoc = 'const re = /[a/b]\\/c/g;\nre.';
    const slashClassRes = resolveGasCompletions(
      're.',
      data,
      false,
      slashClassDoc,
    );
    expect(slashClassRes?.options.some((o) => o.label === 'exec')).toBe(true);

    const nonBacktrackingDoc = `const re = /${'[a]'.repeat(28)}'/;\nconst text = "ok";\ntext.`;
    const nonBacktrackingRes = resolveGasCompletions(
      'text.',
      data,
      false,
      nonBacktrackingDoc,
    );
    expect(nonBacktrackingRes?.options.some((o) => o.label === 'trim')).toBe(
      true,
    );
  });
});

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
});

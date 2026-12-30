import { describe, expect, it } from 'vitest';
import type { LocalProject } from '../../shared/types.ts';
import { computeDiffHunks, computeProjectDiff } from './diff.ts';

describe('diff', () => {
  it('returns empty hunks when texts are identical', () => {
    const res = computeDiffHunks('a\nb\nc', 'a\nb\nc');
    expect(res.hunks).toEqual([]);
    expect(res.addedCount).toBe(0);
    expect(res.removedCount).toBe(0);
  });

  it('computes line additions and removals with context lines', () => {
    const oldText = ['line1', 'line2', 'line3', 'line4', 'line5'].join('\n');
    const newText = ['line1', 'line2', 'line3-mod', 'line4', 'line5'].join(
      '\n',
    );
    const res = computeDiffHunks(oldText, newText, 1);

    expect(res.addedCount).toBe(1);
    expect(res.removedCount).toBe(1);
    expect(res.hunks).toHaveLength(1);
    expect(res.hunks[0].lines).toEqual([
      { type: 'context', text: 'line2', oldLine: 2, newLine: 2 },
      { type: 'remove', text: 'line3', oldLine: 3 },
      { type: 'add', text: 'line3-mod', newLine: 3 },
      { type: 'context', text: 'line4', oldLine: 4, newLine: 4 },
    ]);
  });

  it('detects added, modified, and deleted files in a project', () => {
    const project: LocalProject = {
      scriptId: 'script-1',
      title: 'Test',
      files: [
        {
          name: 'Code',
          type: 'SERVER_JS',
          source: 'function a() {\n  return 2;\n}',
        },
        { name: 'NewFile', type: 'HTML', source: '<h1>Hello</h1>' },
      ],
      remoteSnapshot: {
        'SERVER_JS:Code': 'function a() {\n  return 1;\n}',
        'SERVER_JS:OldFile': 'const old = true;',
      },
      deployments: [],
      lastSyncedAt: '2026-12-30T00:00:00.000Z',
    };

    const summary = computeProjectDiff(project);
    expect(summary.changedCount).toBe(3);
    expect(summary.files.map((f) => [f.displayName, f.status])).toEqual([
      ['Code.gs', 'modified'],
      ['NewFile.html', 'added'],
      ['OldFile.gs', 'deleted'],
    ]);
    expect(summary.totalAdded).toBe(2);
    expect(summary.totalRemoved).toBe(2);
  });

  it('flags line-ending-only changes instead of reporting empty hunks', () => {
    const project: LocalProject = {
      scriptId: 'script-2',
      title: 'CRLF Test',
      files: [{ name: 'Code', type: 'SERVER_JS', source: 'a\nb\n' }],
      remoteSnapshot: {
        'SERVER_JS:Code': 'a\r\nb\r\n',
      },
      deployments: [],
      lastSyncedAt: '2026-12-30T00:00:00.000Z',
    };

    const summary = computeProjectDiff(project);
    expect(summary.changedCount).toBe(1);
    expect(summary.files[0].status).toBe('modified');
    expect(summary.files[0].hunks).toEqual([]);
    expect(summary.files[0].lineEndingChanged).toBe(true);
  });
});

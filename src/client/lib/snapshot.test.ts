import { describe, expect, it } from 'vitest';
import type { LocalProject } from '../../shared/types.ts';
import {
  buildRemoteSnapshot,
  getFileDisplayName,
  isFileDirty,
  isProjectDirty,
  parseDeployments,
} from './snapshot.ts';

describe('snapshot helpers', () => {
  const baseFiles = [
    {
      name: 'Code',
      type: 'SERVER_JS' as const,
      source: 'function myFunc() {}',
    },
    {
      name: 'appsscript',
      type: 'JSON' as const,
      source: '{"timeZone":"Asia/Tokyo"}',
    },
  ];

  const baseProject: LocalProject = {
    scriptId: 'script-1',
    title: 'Sample',
    files: baseFiles,
    remoteSnapshot: buildRemoteSnapshot(baseFiles),
    deployments: [],
    lastSyncedAt: '2026-12-28T00:00:00.000Z',
  };

  it('detects clean and dirty project states accurately', () => {
    expect(isProjectDirty(baseProject)).toBe(false);
    expect(isFileDirty(baseProject, baseFiles[0])).toBe(false);

    const editedProject: LocalProject = {
      ...baseProject,
      files: [
        { ...baseFiles[0], source: 'function myFunc() { Logger.log(1); }' },
        baseFiles[1],
      ],
    };
    expect(isProjectDirty(editedProject)).toBe(true);
    expect(isFileDirty(editedProject, editedProject.files[0])).toBe(true);
    expect(isFileDirty(editedProject, editedProject.files[1])).toBe(false);
  });

  it('detects added or deleted files as dirty', () => {
    const addedProject: LocalProject = {
      ...baseProject,
      files: [
        ...baseFiles,
        { name: 'index', type: 'HTML', source: '<h1>Hi</h1>' },
      ],
    };
    expect(isProjectDirty(addedProject)).toBe(true);
    expect(getFileDisplayName({ name: 'index', type: 'HTML' })).toBe(
      'index.html',
    );
  });

  it('extracts @HEAD deployment separately from versioned deployments', () => {
    const parsed = parseDeployments([
      {
        deploymentId: 'AKfycbHEAD',
        deploymentConfig: {},
        entryPoints: [
          {
            entryPointType: 'WEB_APP',
            webApp: {
              url: 'https://script.google.com/macros/s/AKfycbHEAD/dev',
            },
          },
        ],
      },
      {
        deploymentId: 'AKfycbV1',
        deploymentConfig: { versionNumber: 1, description: 'v1' },
        entryPoints: [
          {
            entryPointType: 'WEB_APP',
            webApp: { url: 'https://script.google.com/macros/s/AKfycbV1/exec' },
          },
        ],
      },
    ]);

    expect(parsed.headDeploymentId).toBe('AKfycbHEAD');
    expect(parsed.headWebAppUrl).toContain('/dev');
    expect(parsed.deployments).toHaveLength(2);
  });
});

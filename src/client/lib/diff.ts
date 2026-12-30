import type { GasFileType, LocalProject } from '../../shared/types.ts';
import { getFileDisplayName, getFileKey } from './snapshot.ts';

export type DiffLineType = 'context' | 'add' | 'remove';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export type FileDiffStatus = 'added' | 'modified' | 'deleted';

export interface FileDiffItem {
  key: string;
  displayName: string;
  status: FileDiffStatus;
  addedCount: number;
  removedCount: number;
  hunks: DiffHunk[];
  lineEndingChanged?: boolean;
}

export interface ProjectDiffSummary {
  files: FileDiffItem[];
  totalAdded: number;
  totalRemoved: number;
  changedCount: number;
}

const MAX_LCS_CELLS = 250_000;

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  return text.replace(/\r\n/g, '\n').split('\n');
}

function buildRawDiffLines(oldLines: string[], newLines: string[]): DiffLine[] {
  // Trim common prefix & suffix first to keep DP matrix tiny on typical edits
  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);

  const result: DiffLine[] = [];

  for (let i = 0; i < prefix; i++) {
    result.push({
      type: 'context',
      text: oldLines[i],
      oldLine: i + 1,
      newLine: i + 1,
    });
  }

  if (oldMid.length === 0) {
    for (let j = 0; j < newMid.length; j++) {
      result.push({
        type: 'add',
        text: newMid[j],
        newLine: prefix + j + 1,
      });
    }
  } else if (newMid.length === 0) {
    for (let i = 0; i < oldMid.length; i++) {
      result.push({
        type: 'remove',
        text: oldMid[i],
        oldLine: prefix + i + 1,
      });
    }
  } else if (oldMid.length * newMid.length > MAX_LCS_CELLS) {
    // Fallback for very large diffs to keep mobile Safari responsive
    for (let i = 0; i < oldMid.length; i++) {
      result.push({
        type: 'remove',
        text: oldMid[i],
        oldLine: prefix + i + 1,
      });
    }
    for (let j = 0; j < newMid.length; j++) {
      result.push({
        type: 'add',
        text: newMid[j],
        newLine: prefix + j + 1,
      });
    }
  } else {
    const m = oldMid.length;
    const n = newMid.length;
    const stride = n + 1;
    const dp = new Uint32Array((m + 1) * stride);

    for (let i = m - 1; i >= 0; i--) {
      const rowOffset = i * stride;
      const nextRowOffset = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j--) {
        if (oldMid[i] === newMid[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = Math.max(down, right);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldMid[i] === newMid[j]) {
        result.push({
          type: 'context',
          text: oldMid[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        result.push({
          type: 'remove',
          text: oldMid[i],
          oldLine: prefix + i + 1,
        });
        i++;
      } else {
        result.push({
          type: 'add',
          text: newMid[j],
          newLine: prefix + j + 1,
        });
        j++;
      }
    }
    while (i < m) {
      result.push({
        type: 'remove',
        text: oldMid[i],
        oldLine: prefix + i + 1,
      });
      i++;
    }
    while (j < n) {
      result.push({
        type: 'add',
        text: newMid[j],
        newLine: prefix + j + 1,
      });
      j++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = oldLines.length - suffix + k;
    const newIdx = newLines.length - suffix + k;
    result.push({
      type: 'context',
      text: oldLines[oldIdx],
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
    });
  }

  return result;
}

export function computeDiffHunks(
  oldText: string,
  newText: string,
  contextLines = 3,
): { hunks: DiffHunk[]; addedCount: number; removedCount: number } {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const rawLines = buildRawDiffLines(oldLines, newLines);

  let addedCount = 0;
  let removedCount = 0;
  const changeIndices: number[] = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const type = rawLines[idx].type;
    if (type === 'add') {
      addedCount++;
      changeIndices.push(idx);
    } else if (type === 'remove') {
      removedCount++;
      changeIndices.push(idx);
    }
  }

  if (changeIndices.length === 0) {
    return { hunks: [], addedCount: 0, removedCount: 0 };
  }

  const ranges: Array<[number, number]> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(rawLines.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], end);
    } else {
      ranges.push([start, end]);
    }
  }

  const hunks: DiffHunk[] = ranges.map(([start, end]) => {
    const slice = rawLines.slice(start, end + 1);
    const firstOld = slice.find((l) => l.oldLine !== undefined)?.oldLine ?? 0;
    const firstNew = slice.find((l) => l.newLine !== undefined)?.newLine ?? 0;
    const oldCount = slice.filter((l) => l.type !== 'add').length;
    const newCount = slice.filter((l) => l.type !== 'remove').length;
    return {
      oldStart: oldCount > 0 ? firstOld : 0,
      oldCount,
      newStart: newCount > 0 ? firstNew : 0,
      newCount,
      lines: slice,
    };
  });

  return { hunks, addedCount, removedCount };
}

function parseSnapshotKey(key: string): string {
  const sep = key.indexOf(':');
  if (sep < 0) {
    return key;
  }
  const type = key.slice(0, sep) as GasFileType;
  const name = key.slice(sep + 1);
  if (type === 'SERVER_JS' || type === 'HTML' || type === 'JSON') {
    return getFileDisplayName({ type, name });
  }
  return key;
}

export function computeProjectDiff(project: LocalProject): ProjectDiffSummary {
  const files: FileDiffItem[] = [];
  const seenKeys = new Set<string>();
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const file of project.files) {
    const key = getFileKey(file);
    seenKeys.add(key);

    if (!(key in project.remoteSnapshot)) {
      const { hunks, addedCount, removedCount } = computeDiffHunks(
        '',
        file.source,
      );
      files.push({
        key,
        displayName: getFileDisplayName(file),
        status: 'added',
        addedCount,
        removedCount,
        hunks,
      });
      totalAdded += addedCount;
      totalRemoved += removedCount;
      continue;
    }

    const baseSource = project.remoteSnapshot[key];
    if (baseSource !== file.source) {
      const { hunks, addedCount, removedCount } = computeDiffHunks(
        baseSource,
        file.source,
      );
      files.push({
        key,
        displayName: getFileDisplayName(file),
        status: 'modified',
        addedCount,
        removedCount,
        hunks,
        ...(hunks.length === 0 ? { lineEndingChanged: true } : {}),
      });
      totalAdded += addedCount;
      totalRemoved += removedCount;
    }
  }

  for (const [key, baseSource] of Object.entries(project.remoteSnapshot)) {
    if (seenKeys.has(key)) {
      continue;
    }
    const { hunks, addedCount, removedCount } = computeDiffHunks(
      baseSource,
      '',
    );
    files.push({
      key,
      displayName: parseSnapshotKey(key),
      status: 'deleted',
      addedCount,
      removedCount,
      hunks,
    });
    totalAdded += addedCount;
    totalRemoved += removedCount;
  }

  return {
    files,
    totalAdded,
    totalRemoved,
    changedCount: files.length,
  };
}

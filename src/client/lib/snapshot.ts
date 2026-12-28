import type {
  DeploymentInfo,
  GasDeploymentRaw,
  GasFileType,
  LocalGasFile,
  LocalProject,
} from '../../shared/types.ts';

export function getFileKey(file: Pick<LocalGasFile, 'type' | 'name'>): string {
  return `${file.type}:${file.name}`;
}

export function getFileExtension(type: GasFileType): string {
  switch (type) {
    case 'SERVER_JS':
      return '.gs';
    case 'HTML':
      return '.html';
    case 'JSON':
      return '.json';
  }
}

export function getFileDisplayName(
  file: Pick<LocalGasFile, 'type' | 'name'>,
): string {
  return `${file.name}${getFileExtension(file.type)}`;
}

export function buildRemoteSnapshot(
  files: LocalGasFile[],
): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const file of files) {
    snapshot[getFileKey(file)] = file.source;
  }
  return snapshot;
}

export function isFileDirty(
  project: LocalProject,
  file: LocalGasFile,
): boolean {
  const key = getFileKey(file);
  if (!(key in project.remoteSnapshot)) {
    return true;
  }
  return project.remoteSnapshot[key] !== file.source;
}

export function isProjectDirty(project: LocalProject): boolean {
  const snapshotKeys = Object.keys(project.remoteSnapshot);
  if (snapshotKeys.length !== project.files.length) {
    return true;
  }
  return project.files.some((file) => isFileDirty(project, file));
}

export function parseDeployments(rawList: GasDeploymentRaw[] | undefined): {
  headDeploymentId?: string;
  headWebAppUrl?: string;
  deployments: DeploymentInfo[];
} {
  const deployments: DeploymentInfo[] = [];
  let headDeploymentId: string | undefined;
  let headWebAppUrl: string | undefined;

  for (const raw of rawList ?? []) {
    const versionNumber = raw.deploymentConfig?.versionNumber;
    const webAppUrl = raw.entryPoints?.find(
      (ep) => ep.entryPointType === 'WEB_APP' || Boolean(ep.webApp?.url),
    )?.webApp?.url;

    const info: DeploymentInfo = {
      deploymentId: raw.deploymentId,
      versionNumber,
      description: raw.deploymentConfig?.description,
      webAppUrl,
      updateTime: raw.updateTime,
    };

    if (versionNumber === undefined) {
      headDeploymentId = raw.deploymentId;
      headWebAppUrl = webAppUrl;
    }

    deployments.push(info);
  }

  return { headDeploymentId, headWebAppUrl, deployments };
}

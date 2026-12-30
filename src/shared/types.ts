export type GasFileType = 'SERVER_JS' | 'HTML' | 'JSON';

export interface LocalGasFile {
  name: string;
  type: GasFileType;
  source: string;
}

export interface DeploymentInfo {
  deploymentId: string;
  versionNumber?: number;
  description?: string;
  webAppUrl?: string;
  updateTime?: string;
}

export interface LocalProject {
  scriptId: string;
  title: string;
  parentId?: string;
  files: LocalGasFile[];
  remoteSnapshot: Record<string, string>;
  headDeploymentId?: string;
  headWebAppUrl?: string;
  defaultDeploymentId?: string;
  deployments: DeploymentInfo[];
  lastSyncedAt: string;
}

export interface AuthStatus {
  authenticated: boolean;
  email?: string;
  expiresAt?: number;
  hasRefreshToken?: boolean;
}

export interface DriveScriptItem {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface GasProjectMeta {
  scriptId: string;
  title: string;
  parentId?: string;
  createTime?: string;
  updateTime?: string;
}

export interface GasProjectContentResponse {
  scriptId: string;
  files: Array<{
    name: string;
    type: GasFileType;
    source: string;
  }>;
}

export interface GasDeploymentEntryPoint {
  entryPointType?: string;
  webApp?: {
    url?: string;
    entryPointConfig?: {
      access?: string;
      executeAs?: string;
    };
  };
}

export interface GasDeploymentRaw {
  deploymentId: string;
  deploymentConfig?: {
    scriptId?: string;
    versionNumber?: number;
    manifestFileName?: string;
    description?: string;
  };
  updateTime?: string;
  entryPoints?: GasDeploymentEntryPoint[];
}

export interface GasDeploymentsResponse {
  deployments?: GasDeploymentRaw[];
  nextPageToken?: string;
}

export interface GasVersionResponse {
  scriptId: string;
  versionNumber: number;
  description?: string;
  createTime?: string;
}

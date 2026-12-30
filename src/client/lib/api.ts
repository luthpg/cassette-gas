import type {
  AuthStatus,
  DriveScriptItem,
  GasDeploymentRaw,
  GasDeploymentsResponse,
  GasProjectContentResponse,
  GasProjectMeta,
  GasVersionResponse,
  LocalGasFile,
} from '../../shared/types.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly settingsUrl?: string;

  constructor(
    message: string,
    status: number,
    code = 'UNKNOWN',
    settingsUrl?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.settingsUrl = settingsUrl;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (res.ok) {
        throw new ApiError(
          `サーバーから不正な応答が返されました (${res.status})`,
          res.status,
          'INVALID_JSON',
        );
      }
    }
  }

  if (!res.ok) {
    const errorData =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    throw new ApiError(
      typeof errorData.message === 'string'
        ? errorData.message
        : `リクエストに失敗しました (${res.status})`,
      res.status,
      typeof errorData.error === 'string' ? errorData.error : 'HTTP_ERROR',
      typeof errorData.settingsUrl === 'string'
        ? errorData.settingsUrl
        : undefined,
    );
  }

  return parsed as T;
}

export function getAuthMe(): Promise<AuthStatus> {
  return requestJson<AuthStatus>('/api/auth/me');
}

export function logoutApi(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
}

export async function listDriveScripts(): Promise<DriveScriptItem[]> {
  const res = await requestJson<{ files?: DriveScriptItem[] }>(
    '/api/gas/projects',
  );
  return res.files ?? [];
}

export function createGasProject(
  title: string,
  parentId?: string,
): Promise<GasProjectMeta> {
  return requestJson<GasProjectMeta>('/api/gas/projects', {
    method: 'POST',
    body: JSON.stringify({ title, parentId }),
  });
}

export function getGasProjectMeta(scriptId: string): Promise<GasProjectMeta> {
  return requestJson<GasProjectMeta>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}`,
  );
}

export function getGasProjectContent(
  scriptId: string,
): Promise<GasProjectContentResponse> {
  return requestJson<GasProjectContentResponse>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}/content`,
  );
}

export function updateGasProjectContent(
  scriptId: string,
  files: LocalGasFile[],
): Promise<GasProjectContentResponse> {
  return requestJson<GasProjectContentResponse>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}/content`,
    {
      method: 'PUT',
      body: JSON.stringify({ files }),
    },
  );
}

export function listGasDeployments(
  scriptId: string,
): Promise<GasDeploymentsResponse> {
  return requestJson<GasDeploymentsResponse>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}/deployments`,
  );
}

export function createGasVersion(
  scriptId: string,
  description?: string,
): Promise<GasVersionResponse> {
  return requestJson<GasVersionResponse>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}/versions`,
    {
      method: 'POST',
      body: JSON.stringify(
        description?.trim() ? { description: description.trim() } : {},
      ),
    },
  );
}

export function createGasDeployment(
  scriptId: string,
  params: {
    versionNumber: number;
    description?: string;
    manifestFileName?: string;
  },
): Promise<GasDeploymentRaw> {
  return requestJson<GasDeploymentRaw>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}/deployments`,
    {
      method: 'POST',
      body: JSON.stringify({
        versionNumber: params.versionNumber,
        manifestFileName: params.manifestFileName ?? 'appsscript',
        ...(params.description?.trim()
          ? { description: params.description.trim() }
          : {}),
      }),
    },
  );
}

export function updateGasDeployment(
  scriptId: string,
  deploymentId: string,
  params: {
    versionNumber: number;
    description?: string;
    manifestFileName?: string;
  },
): Promise<GasDeploymentRaw> {
  return requestJson<GasDeploymentRaw>(
    `/api/gas/projects/${encodeURIComponent(scriptId)}/deployments/${encodeURIComponent(deploymentId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        versionNumber: params.versionNumber,
        manifestFileName: params.manifestFileName ?? 'appsscript',
        ...(params.description?.trim()
          ? { description: params.description.trim() }
          : {}),
      }),
    },
  );
}

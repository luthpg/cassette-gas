import { create } from 'zustand';
import type {
  AuthStatus,
  DeploymentInfo,
  GasFileType,
  LocalGasFile,
  LocalProject,
} from '../../shared/types.ts';
import {
  ApiError,
  createGasDeployment,
  createGasProject,
  createGasVersion,
  getAuthMe,
  getGasProjectContent,
  getGasProjectMeta,
  listGasDeployments,
  logoutApi,
  updateGasDeployment,
  updateGasProjectContent,
} from '../lib/api.ts';
import { deleteProject, getAllProjects, putProject } from '../lib/db.ts';
import {
  buildRemoteSnapshot,
  getFileKey,
  isProjectDirty,
  parseDeployments,
} from '../lib/snapshot.ts';

const JS_RESERVED_WORDS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

interface AppState {
  auth: AuthStatus;
  authLoading: boolean;
  projects: LocalProject[];
  activeScriptId: string | null;
  activeFileKey: string | null;
  syncing: boolean;
  toast: { type: 'info' | 'error'; message: string; actionUrl?: string } | null;

  init: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
  selectProject: (scriptId: string) => void;
  selectFile: (fileKey: string) => void;
  createProject: (title: string) => Promise<boolean>;
  cloneProject: (
    scriptId: string,
    options?: { force?: boolean; fallbackTitle?: string },
  ) => Promise<boolean>;
  pullActiveProject: () => Promise<boolean>;
  pushActiveProject: () => Promise<boolean>;
  refreshDeployments: () => Promise<boolean>;
  setDefaultDeploymentId: (deploymentId: string | undefined) => Promise<void>;
  createDeployment: (description: string) => Promise<DeploymentInfo | null>;
  updateDeployment: (
    deploymentId: string,
    description: string,
  ) => Promise<DeploymentInfo | null>;
  updateFileSource: (fileKey: string, source: string) => Promise<void>;
  addFile: (
    name: string,
    type: Exclude<GasFileType, 'JSON'>,
  ) => Promise<boolean>;
  renameFile: (fileKey: string, newName: string) => Promise<boolean>;
  deleteFile: (fileKey: string) => Promise<boolean>;
  removeLocalProject: (scriptId: string) => Promise<void>;
  clearToast: () => void;
}

function pickInitialFileKey(files: LocalGasFile[]): string | null {
  const firstJs = files.find((f) => f.type === 'SERVER_JS');
  const target = firstJs ?? files[0];
  return target ? getFileKey(target) : null;
}

function formatError(err: unknown): { message: string; actionUrl?: string } {
  if (err instanceof ApiError) {
    return { message: err.message, actionUrl: err.settingsUrl };
  }
  if (err instanceof Error) {
    return { message: err.message };
  }
  return { message: '予期しないエラーが発生しました。' };
}

function isUnauthorizedError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

function isTransientServerError(err: unknown): boolean {
  return err instanceof ApiError && err.status >= 500;
}

function toSafeFunctionName(raw: string): string {
  const sanitized = raw.replace(/[^a-zA-Z0-9_$]/g, '_');
  if (
    /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(sanitized) &&
    !JS_RESERVED_WORDS.has(sanitized)
  ) {
    return sanitized;
  }
  return 'myFunction';
}

function snapshotsEqual(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => key in b && a[key] === b[key]);
}

let authRequestSeq = 0;

export const useAppStore = create<AppState>((set, get) => ({
  auth: { authenticated: false },
  authLoading: true,
  projects: [],
  activeScriptId: null,
  activeFileKey: null,
  syncing: false,
  toast: null,

  init: async () => {
    const reqSeq = ++authRequestSeq;
    let storageErrorMessage: string | null = null;
    let transientAuthMessage: string | null = null;
    const [projects, auth] = await Promise.all([
      getAllProjects().catch((err: unknown) => {
        storageErrorMessage = `ローカルデータの読み込みに失敗しました (${formatError(err).message})`;
        return [] as LocalProject[];
      }),
      getAuthMe().catch((err: unknown) => {
        if (isTransientServerError(err)) {
          transientAuthMessage = formatError(err).message;
        }
        return { authenticated: false } as AuthStatus;
      }),
    ]);

    const firstProject = projects[0] ?? null;
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('auth_error');
    if (authError) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    const toast = authError
      ? {
          type: 'error' as const,
          message: `ログインに失敗しました (${authError})`,
        }
      : transientAuthMessage
        ? {
            type: 'error' as const,
            message: `${transientAuthMessage}（再読み込みで再確認できます）`,
          }
        : storageErrorMessage
          ? {
              type: 'error' as const,
              message: storageErrorMessage,
            }
          : null;

    set((state) => ({
      projects,
      ...(reqSeq === authRequestSeq ? { auth, authLoading: false } : {}),
      activeScriptId: firstProject?.scriptId ?? null,
      activeFileKey: firstProject
        ? pickInitialFileKey(firstProject.files)
        : null,
      toast: reqSeq === authRequestSeq ? toast : (state.toast ?? toast),
    }));
  },

  refreshAuth: async () => {
    const reqSeq = ++authRequestSeq;
    set({ authLoading: true });
    try {
      const auth = await getAuthMe();
      if (reqSeq !== authRequestSeq) {
        return;
      }
      set({ auth, authLoading: false });
    } catch (err) {
      if (reqSeq !== authRequestSeq) {
        return;
      }
      if (isTransientServerError(err)) {
        const { message, actionUrl } = formatError(err);
        set({
          authLoading: false,
          toast: { type: 'error', message, actionUrl },
        });
        return;
      }
      set({ auth: { authenticated: false }, authLoading: false });
    }
  },

  logout: async () => {
    try {
      await logoutApi();
      authRequestSeq += 1;
      set({
        auth: { authenticated: false },
        authLoading: false,
        toast: { type: 'info', message: 'ログアウトしました。' },
      });
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({ toast: { type: 'error', message, actionUrl } });
    }
  },

  selectProject: (scriptId) => {
    const project = get().projects.find((p) => p.scriptId === scriptId);
    if (!project) {
      return;
    }
    set({
      activeScriptId: project.scriptId,
      activeFileKey: pickInitialFileKey(project.files),
    });
  },

  selectFile: (fileKey) => {
    set({ activeFileKey: fileKey });
  },

  createProject: async (title) => {
    set({ syncing: true, toast: null });
    try {
      const meta = await createGasProject(title);
      const [content, deploymentsRes] = await Promise.all([
        getGasProjectContent(meta.scriptId),
        listGasDeployments(meta.scriptId).catch(() => ({ deployments: [] })),
      ]);

      const files: LocalGasFile[] = content.files.map((f) => ({
        name: f.name,
        type: f.type,
        source: f.source,
      }));
      const parsedDeployments = parseDeployments(deploymentsRes.deployments);

      const project: LocalProject = {
        scriptId: meta.scriptId,
        title: meta.title,
        parentId: meta.parentId,
        files,
        remoteSnapshot: buildRemoteSnapshot(files),
        ...parsedDeployments,
        lastSyncedAt: new Date().toISOString(),
      };

      await putProject(project);
      const projects = await getAllProjects();
      set({
        projects,
        activeScriptId: project.scriptId,
        activeFileKey: pickInitialFileKey(project.files),
        syncing: false,
        toast: {
          type: 'info',
          message: `「${project.title}」を作成しました。`,
        },
      });
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message, actionUrl },
      }));
      return false;
    }
  },

  cloneProject: async (rawScriptId, options) => {
    const scriptId = rawScriptId.trim();
    if (!scriptId) {
      return false;
    }

    const existingBefore = get().projects.find((p) => p.scriptId === scriptId);
    if (existingBefore && isProjectDirty(existingBefore) && !options?.force) {
      set({
        toast: {
          type: 'error',
          message:
            '未 Push のローカル変更があるため、再 Clone を中断しました。',
        },
      });
      return false;
    }

    set({ syncing: true, toast: null });
    try {
      const fallbackTitle =
        options?.fallbackTitle?.trim() || existingBefore?.title || scriptId;
      const [meta, content, deploymentsRes] = await Promise.all([
        getGasProjectMeta(scriptId).catch((err: unknown) => {
          if (
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403)
          ) {
            throw err;
          }
          return {
            scriptId,
            title: fallbackTitle,
            parentId: existingBefore?.parentId,
          };
        }),
        getGasProjectContent(scriptId),
        listGasDeployments(scriptId).catch(() => ({ deployments: [] })),
      ]);

      const existing = get().projects.find((p) => p.scriptId === scriptId);
      if (existing && isProjectDirty(existing) && !options?.force) {
        set({
          syncing: false,
          toast: {
            type: 'error',
            message:
              'Clone 中にローカル変更が検出されたため、上書きを中断しました。',
          },
        });
        return false;
      }

      const files: LocalGasFile[] = content.files.map((f) => ({
        name: f.name,
        type: f.type,
        source: f.source,
      }));
      const parsedDeployments = parseDeployments(deploymentsRes.deployments);

      const project: LocalProject = {
        scriptId: meta.scriptId,
        title: meta.title,
        parentId: meta.parentId,
        files,
        remoteSnapshot: buildRemoteSnapshot(files),
        defaultDeploymentId: existing?.defaultDeploymentId,
        ...parsedDeployments,
        lastSyncedAt: new Date().toISOString(),
      };

      await putProject(project);
      const projects = await getAllProjects();
      set({
        projects,
        activeScriptId: project.scriptId,
        activeFileKey: pickInitialFileKey(project.files),
        syncing: false,
        toast: {
          type: 'info',
          message: `「${project.title}」を clone しました。`,
        },
      });
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message, actionUrl },
      }));
      return false;
    }
  },

  pullActiveProject: async () => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return false;
    }

    const targetScriptId = current.scriptId;
    const startSnapshot = buildRemoteSnapshot(current.files);

    set({ syncing: true, toast: null });
    try {
      const [meta, content, deploymentsRes] = await Promise.all([
        getGasProjectMeta(targetScriptId),
        getGasProjectContent(targetScriptId),
        listGasDeployments(targetScriptId).catch(() => ({ deployments: [] })),
      ]);

      const latestProject = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (
        !latestProject ||
        !snapshotsEqual(buildRemoteSnapshot(latestProject.files), startSnapshot)
      ) {
        set({
          syncing: false,
          toast: {
            type: 'error',
            message:
              'Pull 中にローカル編集が行われたため、上書きを中断しました。',
          },
        });
        return false;
      }

      const files: LocalGasFile[] = content.files.map((f) => ({
        name: f.name,
        type: f.type,
        source: f.source,
      }));
      const parsedDeployments = parseDeployments(deploymentsRes.deployments);

      const updated: LocalProject = {
        ...latestProject,
        title: meta.title,
        files,
        remoteSnapshot: buildRemoteSnapshot(files),
        ...parsedDeployments,
        lastSyncedAt: new Date().toISOString(),
      };

      await putProject(updated);
      const nextProjects = await getAllProjects();

      set((state) => {
        const isStillActive = state.activeScriptId === targetScriptId;
        const stillExists = files.some(
          (f) => getFileKey(f) === state.activeFileKey,
        );
        return {
          projects: nextProjects,
          activeFileKey: isStillActive
            ? stillExists
              ? state.activeFileKey
              : pickInitialFileKey(updated.files)
            : state.activeFileKey,
          syncing: false,
          toast: { type: 'info', message: 'リモートから pull しました。' },
        };
      });
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message, actionUrl },
      }));
      return false;
    }
  },

  pushActiveProject: async () => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return false;
    }

    const targetScriptId = current.scriptId;
    const sentFiles = current.files;

    set({ syncing: true, toast: null });
    try {
      const res = await updateGasProjectContent(targetScriptId, sentFiles);
      const remoteFiles: LocalGasFile[] = res.files.map((f) => ({
        name: f.name,
        type: f.type,
        source: f.source,
      }));
      const nextRemoteSnapshot = buildRemoteSnapshot(remoteFiles);

      const latestProject = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (!latestProject) {
        set({
          syncing: false,
          toast: {
            type: 'info',
            message:
              'GAS へ push しました（ローカル削除済みのため再保存をスキップしました）。',
          },
        });
        return true;
      }

      const updated: LocalProject = {
        ...latestProject,
        remoteSnapshot: nextRemoteSnapshot,
        lastSyncedAt: new Date().toISOString(),
      };

      await putProject(updated);
      const nextProjects = await getAllProjects();
      set({
        projects: nextProjects,
        syncing: false,
        toast: { type: 'info', message: 'GAS へ push しました。' },
      });
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message, actionUrl },
      }));
      return false;
    }
  },

  refreshDeployments: async () => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return false;
    }

    const targetScriptId = current.scriptId;
    set({ syncing: true, toast: null });
    try {
      const deploymentsRes = await listGasDeployments(targetScriptId);
      const parsed = parseDeployments(deploymentsRes.deployments);

      const latestProject = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (!latestProject) {
        set({ syncing: false });
        return false;
      }

      const validDefaultId =
        latestProject.defaultDeploymentId &&
        (Boolean(deploymentsRes.nextPageToken) ||
          parsed.deployments.some(
            (d) =>
              d.deploymentId === latestProject.defaultDeploymentId &&
              d.versionNumber !== undefined,
          ))
          ? latestProject.defaultDeploymentId
          : undefined;

      const deployPatch = {
        ...parsed,
        defaultDeploymentId: validDefaultId,
      };
      set((state) => ({
        projects: state.projects.map((p) =>
          p.scriptId === targetScriptId ? { ...p, ...deployPatch } : p,
        ),
      }));
      const persistedTarget = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (persistedTarget) {
        try {
          await putProject(persistedTarget);
        } catch (persistErr) {
          const { message, actionUrl } = formatError(persistErr);
          set({
            syncing: false,
            toast: {
              type: 'error',
              message: `デプロイ一覧は更新しましたが、ローカル保存に失敗しました: ${message}`,
              actionUrl,
            },
          });
          return true;
        }
      }
      set({ syncing: false });
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message, actionUrl },
      }));
      return false;
    }
  },

  setDefaultDeploymentId: async (deploymentId) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return;
    }

    if (deploymentId !== undefined) {
      const target = current.deployments.find(
        (d) => d.deploymentId === deploymentId,
      );
      if (!target || target.versionNumber === undefined) {
        set({
          toast: {
            type: 'error',
            message: '@HEAD は既定の更新先デプロイに指定できません。',
          },
        });
        return;
      }
    }

    const targetScriptId = current.scriptId;
    set((state) => ({
      projects: state.projects.map((p) =>
        p.scriptId === targetScriptId
          ? { ...p, defaultDeploymentId: deploymentId }
          : p,
      ),
    }));
    const latest = get().projects.find((p) => p.scriptId === targetScriptId);
    if (!latest) {
      return;
    }
    try {
      await putProject(latest);
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({
        toast: {
          type: 'error',
          message: `既定デプロイの保存に失敗しました: ${message}`,
          actionUrl,
        },
      });
    }
  },

  createDeployment: async (rawDescription) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return null;
    }

    const targetScriptId = current.scriptId;
    const description = rawDescription.trim();
    let createdVersionNumber: number | null = null;
    set({ syncing: true, toast: null });
    try {
      const version = await createGasVersion(targetScriptId, description);
      createdVersionNumber = version.versionNumber;
      const createdRaw = await createGasDeployment(targetScriptId, {
        versionNumber: version.versionNumber,
        description,
      });

      const parsedCreated = parseDeployments([createdRaw]).deployments[0];
      const deploymentsRes = await listGasDeployments(targetScriptId).catch(
        () => ({ deployments: undefined }),
      );
      const parsedList = deploymentsRes.deployments
        ? parseDeployments(deploymentsRes.deployments)
        : null;

      const latestProject = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (!latestProject) {
        set({
          syncing: false,
          toast: {
            type: 'info',
            message: `v${version.versionNumber} で新規デプロイを作成しました。`,
          },
        });
        return parsedCreated ?? null;
      }

      const nextDefaultId =
        parsedCreated?.deploymentId ?? latestProject.defaultDeploymentId;
      set((state) => ({
        projects: state.projects.map((p) => {
          if (p.scriptId !== targetScriptId) {
            return p;
          }
          return {
            ...p,
            ...(parsedList ?? {
              deployments: parsedCreated
                ? [...p.deployments, parsedCreated]
                : p.deployments,
            }),
            defaultDeploymentId: nextDefaultId,
          };
        }),
      }));

      const persistedTarget = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (persistedTarget) {
        try {
          await putProject(persistedTarget);
        } catch (persistErr) {
          const { message, actionUrl } = formatError(persistErr);
          set({
            syncing: false,
            toast: {
              type: 'error',
              message: `v${version.versionNumber} で新規デプロイを作成しましたが、ローカル保存に失敗しました: ${message}`,
              actionUrl,
            },
          });
          return parsedCreated ?? null;
        }
      }
      set({
        syncing: false,
        toast: {
          type: 'info',
          message: `v${version.versionNumber} で新規デプロイを作成しました。`,
        },
      });
      return parsedCreated ?? null;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      const fullMessage =
        createdVersionNumber !== null
          ? `バージョン v${createdVersionNumber} は作成済みですが、新規デプロイの作成に失敗しました: ${message}`
          : message;
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message: fullMessage, actionUrl },
      }));
      return null;
    }
  },

  updateDeployment: async (deploymentId, rawDescription) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return null;
    }

    const existingTarget = current.deployments.find(
      (d) => d.deploymentId === deploymentId,
    );
    if (
      deploymentId === current.headDeploymentId ||
      (existingTarget && existingTarget.versionNumber === undefined)
    ) {
      set({
        toast: {
          type: 'error',
          message: '@HEAD デプロイは読み取り専用のため更新できません。',
        },
      });
      return null;
    }

    const targetScriptId = current.scriptId;
    const description = rawDescription.trim();
    let createdVersionNumber: number | null = null;
    set({ syncing: true, toast: null });
    try {
      const version = await createGasVersion(targetScriptId, description);
      createdVersionNumber = version.versionNumber;
      const updatedRaw = await updateGasDeployment(
        targetScriptId,
        deploymentId,
        {
          versionNumber: version.versionNumber,
          description,
        },
      );

      const parsedUpdated = parseDeployments([updatedRaw]).deployments[0];
      const deploymentsRes = await listGasDeployments(targetScriptId).catch(
        () => ({ deployments: undefined }),
      );
      const parsedList = deploymentsRes.deployments
        ? parseDeployments(deploymentsRes.deployments)
        : null;

      const latestProject = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (!latestProject) {
        set({
          syncing: false,
          toast: {
            type: 'info',
            message: `デプロイを v${version.versionNumber} へ更新しました。`,
          },
        });
        return parsedUpdated ?? null;
      }

      set((state) => ({
        projects: state.projects.map((p) => {
          if (p.scriptId !== targetScriptId) {
            return p;
          }
          return {
            ...p,
            ...(parsedList ?? {
              deployments: parsedUpdated
                ? p.deployments.map((d) =>
                    d.deploymentId === deploymentId ? parsedUpdated : d,
                  )
                : p.deployments,
            }),
            defaultDeploymentId: deploymentId,
          };
        }),
      }));

      const persistedTarget = get().projects.find(
        (p) => p.scriptId === targetScriptId,
      );
      if (persistedTarget) {
        try {
          await putProject(persistedTarget);
        } catch (persistErr) {
          const { message, actionUrl } = formatError(persistErr);
          set({
            syncing: false,
            toast: {
              type: 'error',
              message: `デプロイを v${version.versionNumber} へ更新しましたが、ローカル保存に失敗しました: ${message}`,
              actionUrl,
            },
          });
          return parsedUpdated ?? null;
        }
      }
      set({
        syncing: false,
        toast: {
          type: 'info',
          message: `デプロイを v${version.versionNumber} へ更新しました。`,
        },
      });
      return parsedUpdated ?? null;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      const fullMessage =
        createdVersionNumber !== null
          ? `バージョン v${createdVersionNumber} は作成済みですが、デプロイの更新に失敗しました: ${message}`
          : message;
      set((state) => ({
        auth: isUnauthorizedError(err) ? { authenticated: false } : state.auth,
        syncing: false,
        toast: { type: 'error', message: fullMessage, actionUrl },
      }));
      return null;
    }
  },

  updateFileSource: async (fileKey, source) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return;
    }

    const nextFiles = current.files.map((f) =>
      getFileKey(f) === fileKey ? { ...f, source } : f,
    );
    const updated: LocalProject = { ...current, files: nextFiles };

    set({
      projects: projects.map((p) =>
        p.scriptId === updated.scriptId ? updated : p,
      ),
    });
    try {
      await putProject(updated);
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({
        toast: {
          type: 'error',
          message: `ローカル保存に失敗しました: ${message}`,
          actionUrl,
        },
      });
    }
  },

  addFile: async (rawName, type) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    const name = rawName.trim().replace(/\.(gs|js|html)$/i, '');
    if (!current || !name) {
      return false;
    }

    const newFile: LocalGasFile = {
      name,
      type,
      source:
        type === 'HTML'
          ? '<!doctype html>\n<html>\n  <body>\n    \n  </body>\n</html>\n'
          : `function ${toSafeFunctionName(name)}() {\n  \n}\n`,
    };
    const key = getFileKey(newFile);
    if (current.files.some((f) => getFileKey(f) === key)) {
      set({
        toast: { type: 'error', message: '同名のファイルがすでに存在します。' },
      });
      return false;
    }

    const updated: LocalProject = {
      ...current,
      files: [...current.files, newFile],
    };
    try {
      await putProject(updated);
      set((state) => ({
        projects: state.projects.map((p) =>
          p.scriptId === updated.scriptId ? updated : p,
        ),
        activeFileKey: key,
      }));
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({
        toast: {
          type: 'error',
          message: `ファイルの保存に失敗しました: ${message}`,
          actionUrl,
        },
      });
      return false;
    }
  },

  renameFile: async (fileKey, rawNewName) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    const newName = rawNewName.trim().replace(/\.(gs|js|html)$/i, '');
    if (!current || !newName) {
      return false;
    }

    const target = current.files.find((f) => getFileKey(f) === fileKey);
    if (!target || target.type === 'JSON') {
      return false;
    }

    const nextKey = getFileKey({ type: target.type, name: newName });
    if (
      nextKey !== fileKey &&
      current.files.some((f) => getFileKey(f) === nextKey)
    ) {
      set({
        toast: { type: 'error', message: '同名のファイルがすでに存在します。' },
      });
      return false;
    }

    const updated: LocalProject = {
      ...current,
      files: current.files.map((f) =>
        getFileKey(f) === fileKey ? { ...f, name: newName } : f,
      ),
    };
    try {
      await putProject(updated);
      set((state) => ({
        projects: state.projects.map((p) =>
          p.scriptId === updated.scriptId ? updated : p,
        ),
        activeFileKey:
          state.activeFileKey === fileKey ? nextKey : state.activeFileKey,
      }));
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({
        toast: {
          type: 'error',
          message: `ファイル名の変更に失敗しました: ${message}`,
          actionUrl,
        },
      });
      return false;
    }
  },

  deleteFile: async (fileKey) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return false;
    }

    const target = current.files.find((f) => getFileKey(f) === fileKey);
    if (!target || target.type === 'JSON') {
      return false;
    }

    const nextFiles = current.files.filter((f) => getFileKey(f) !== fileKey);
    const updated: LocalProject = { ...current, files: nextFiles };
    try {
      await putProject(updated);
      set((state) => ({
        projects: state.projects.map((p) =>
          p.scriptId === updated.scriptId ? updated : p,
        ),
        activeFileKey:
          state.activeFileKey === fileKey
            ? pickInitialFileKey(nextFiles)
            : state.activeFileKey,
      }));
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({
        toast: {
          type: 'error',
          message: `ファイルの削除に失敗しました: ${message}`,
          actionUrl,
        },
      });
      return false;
    }
  },

  removeLocalProject: async (scriptId) => {
    try {
      await deleteProject(scriptId);
      const projects = await getAllProjects();
      const nextActive = projects[0] ?? null;
      set({
        projects,
        activeScriptId: nextActive?.scriptId ?? null,
        activeFileKey: nextActive ? pickInitialFileKey(nextActive.files) : null,
        toast: {
          type: 'info',
          message: 'ローカルからプロジェクトを削除しました。',
        },
      });
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({
        toast: {
          type: 'error',
          message: `プロジェクトの削除に失敗しました: ${message}`,
          actionUrl,
        },
      });
    }
  },

  clearToast: () => set({ toast: null }),
}));

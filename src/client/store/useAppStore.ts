import { create } from 'zustand';
import type {
  AuthStatus,
  GasFileType,
  LocalGasFile,
  LocalProject,
} from '../../shared/types.ts';
import {
  ApiError,
  createGasProject,
  getAuthMe,
  getGasProjectContent,
  getGasProjectMeta,
  listGasDeployments,
  logoutApi,
  updateGasProjectContent,
} from '../lib/api.ts';
import { deleteProject, getAllProjects, putProject } from '../lib/db.ts';
import {
  buildRemoteSnapshot,
  getFileKey,
  parseDeployments,
} from '../lib/snapshot.ts';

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
  cloneProject: (scriptId: string) => Promise<boolean>;
  pullActiveProject: () => Promise<boolean>;
  pushActiveProject: () => Promise<boolean>;
  updateFileSource: (fileKey: string, source: string) => Promise<void>;
  addFile: (name: string, type: Exclude<GasFileType, 'JSON'>) => Promise<void>;
  renameFile: (fileKey: string, newName: string) => Promise<void>;
  deleteFile: (fileKey: string) => Promise<void>;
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

export const useAppStore = create<AppState>((set, get) => ({
  auth: { authenticated: false },
  authLoading: true,
  projects: [],
  activeScriptId: null,
  activeFileKey: null,
  syncing: false,
  toast: null,

  init: async () => {
    const [projects, auth] = await Promise.all([
      getAllProjects(),
      getAuthMe().catch(() => ({ authenticated: false }) as AuthStatus),
    ]);

    const firstProject = projects[0] ?? null;
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('auth_error');
    if (authError) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    set({
      projects,
      auth,
      authLoading: false,
      activeScriptId: firstProject?.scriptId ?? null,
      activeFileKey: firstProject
        ? pickInitialFileKey(firstProject.files)
        : null,
      toast: authError
        ? { type: 'error', message: `ログインに失敗しました (${authError})` }
        : null,
    });
  },

  refreshAuth: async () => {
    set({ authLoading: true });
    try {
      const auth = await getAuthMe();
      set({ auth, authLoading: false });
    } catch {
      set({ auth: { authenticated: false }, authLoading: false });
    }
  },

  logout: async () => {
    await logoutApi();
    set({
      auth: { authenticated: false },
      toast: { type: 'info', message: 'ログアウトしました。' },
    });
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
      set({ syncing: false, toast: { type: 'error', message, actionUrl } });
      return false;
    }
  },

  cloneProject: async (rawScriptId) => {
    const scriptId = rawScriptId.trim();
    if (!scriptId) {
      return false;
    }
    set({ syncing: true, toast: null });
    try {
      const [meta, content, deploymentsRes] = await Promise.all([
        getGasProjectMeta(scriptId),
        getGasProjectContent(scriptId),
        listGasDeployments(scriptId).catch(() => ({ deployments: [] })),
      ]);

      const existing = get().projects.find((p) => p.scriptId === scriptId);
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
      set({ syncing: false, toast: { type: 'error', message, actionUrl } });
      return false;
    }
  },

  pullActiveProject: async () => {
    const { activeScriptId, activeFileKey, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return false;
    }

    set({ syncing: true, toast: null });
    try {
      const [meta, content, deploymentsRes] = await Promise.all([
        getGasProjectMeta(current.scriptId),
        getGasProjectContent(current.scriptId),
        listGasDeployments(current.scriptId).catch(() => ({ deployments: [] })),
      ]);

      const files: LocalGasFile[] = content.files.map((f) => ({
        name: f.name,
        type: f.type,
        source: f.source,
      }));
      const parsedDeployments = parseDeployments(deploymentsRes.deployments);

      const updated: LocalProject = {
        ...current,
        title: meta.title,
        files,
        remoteSnapshot: buildRemoteSnapshot(files),
        ...parsedDeployments,
        lastSyncedAt: new Date().toISOString(),
      };

      await putProject(updated);
      const nextProjects = await getAllProjects();
      const stillExists = files.some((f) => getFileKey(f) === activeFileKey);

      set({
        projects: nextProjects,
        activeFileKey: stillExists
          ? activeFileKey
          : pickInitialFileKey(updated.files),
        syncing: false,
        toast: { type: 'info', message: 'リモートから pull しました。' },
      });
      return true;
    } catch (err) {
      const { message, actionUrl } = formatError(err);
      set({ syncing: false, toast: { type: 'error', message, actionUrl } });
      return false;
    }
  },

  pushActiveProject: async () => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return false;
    }

    set({ syncing: true, toast: null });
    try {
      const res = await updateGasProjectContent(
        current.scriptId,
        current.files,
      );
      const files: LocalGasFile[] = res.files.map((f) => ({
        name: f.name,
        type: f.type,
        source: f.source,
      }));

      const updated: LocalProject = {
        ...current,
        files,
        remoteSnapshot: buildRemoteSnapshot(files),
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
      set({ syncing: false, toast: { type: 'error', message, actionUrl } });
      return false;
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
    await putProject(updated);
  },

  addFile: async (rawName, type) => {
    const { activeScriptId, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    const name = rawName.trim().replace(/\.(gs|js|html)$/i, '');
    if (!current || !name) {
      return;
    }

    const newFile: LocalGasFile = {
      name,
      type,
      source:
        type === 'HTML'
          ? '<!doctype html>\n<html>\n  <body>\n    \n  </body>\n</html>\n'
          : `function ${name.replace(/[^a-zA-Z0-9_$]/g, '_')}() {\n  \n}\n`,
    };
    const key = getFileKey(newFile);
    if (current.files.some((f) => getFileKey(f) === key)) {
      set({
        toast: { type: 'error', message: '同名のファイルがすでに存在します。' },
      });
      return;
    }

    const updated: LocalProject = {
      ...current,
      files: [...current.files, newFile],
    };
    await putProject(updated);
    set({
      projects: projects.map((p) =>
        p.scriptId === updated.scriptId ? updated : p,
      ),
      activeFileKey: key,
    });
  },

  renameFile: async (fileKey, rawNewName) => {
    const { activeScriptId, activeFileKey, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    const newName = rawNewName.trim().replace(/\.(gs|js|html)$/i, '');
    if (!current || !newName) {
      return;
    }

    const target = current.files.find((f) => getFileKey(f) === fileKey);
    if (!target || target.type === 'JSON') {
      return;
    }

    const nextKey = getFileKey({ type: target.type, name: newName });
    if (
      nextKey !== fileKey &&
      current.files.some((f) => getFileKey(f) === nextKey)
    ) {
      set({
        toast: { type: 'error', message: '同名のファイルがすでに存在します。' },
      });
      return;
    }

    const updated: LocalProject = {
      ...current,
      files: current.files.map((f) =>
        getFileKey(f) === fileKey ? { ...f, name: newName } : f,
      ),
    };
    await putProject(updated);
    set({
      projects: projects.map((p) =>
        p.scriptId === updated.scriptId ? updated : p,
      ),
      activeFileKey: activeFileKey === fileKey ? nextKey : activeFileKey,
    });
  },

  deleteFile: async (fileKey) => {
    const { activeScriptId, activeFileKey, projects } = get();
    const current = projects.find((p) => p.scriptId === activeScriptId);
    if (!current) {
      return;
    }

    const target = current.files.find((f) => getFileKey(f) === fileKey);
    if (!target || target.type === 'JSON') {
      return;
    }

    const nextFiles = current.files.filter((f) => getFileKey(f) !== fileKey);
    const updated: LocalProject = { ...current, files: nextFiles };
    await putProject(updated);

    set({
      projects: projects.map((p) =>
        p.scriptId === updated.scriptId ? updated : p,
      ),
      activeFileKey:
        activeFileKey === fileKey
          ? pickInitialFileKey(nextFiles)
          : activeFileKey,
    });
  },

  removeLocalProject: async (scriptId) => {
    await deleteProject(scriptId);
    const projects = await getAllProjects();
    const nextActive = projects[0] ?? null;
    set({
      projects,
      activeScriptId: nextActive?.scriptId ?? null,
      activeFileKey: nextActive ? pickInitialFileKey(nextActive.files) : null,
      toast: { type: 'info', message: 'ローカルからプロジェクトを削除しました。' },
    });
  },

  clearToast: () => set({ toast: null }),
}));

import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { LocalProject } from '../../shared/types.ts';

interface CassetteGasDB extends DBSchema {
  projects: {
    key: string;
    value: LocalProject;
  };
}

const DB_NAME = 'cassette-gas-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<CassetteGasDB>> | null = null;

function getDb(): Promise<IDBPDatabase<CassetteGasDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CassetteGasDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'scriptId' });
        }
      },
    });
  }
  return dbPromise;
}

export async function getAllProjects(): Promise<LocalProject[]> {
  const db = await getDb();
  const list = await db.getAll('projects');
  return list.sort((a, b) => b.lastSyncedAt.localeCompare(a.lastSyncedAt));
}

export async function getProject(
  scriptId: string,
): Promise<LocalProject | undefined> {
  const db = await getDb();
  return db.get('projects', scriptId);
}

export async function putProject(project: LocalProject): Promise<void> {
  const db = await getDb();
  await db.put('projects', project);
}

export async function deleteProject(scriptId: string): Promise<void> {
  const db = await getDb();
  await db.delete('projects', scriptId);
}

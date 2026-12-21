import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  migrateLibraryIndex,
  type LibraryIndex,
  type ScoreAnnotations,
} from "../types";

interface MusicManagerDB extends DBSchema {
  meta: {
    key: string;
    value: unknown;
  };
  pdfs: {
    key: string;
    value: ArrayBuffer;
  };
  annotations: {
    key: string;
    value: ScoreAnnotations;
  };
}

let dbPromise: Promise<IDBPDatabase<MusicManagerDB>> | null = null;

function getDb(): Promise<IDBPDatabase<MusicManagerDB>> {
  if (!dbPromise) {
    dbPromise = openDB<MusicManagerDB>("music-manager-db", 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta");
        }
        if (!db.objectStoreNames.contains("pdfs")) {
          db.createObjectStore("pdfs");
        }
        if (!db.objectStoreNames.contains("annotations")) {
          db.createObjectStore("annotations");
        }
      },
    });
  }
  return dbPromise;
}

const LIBRARY_KEY = "libraryIndex";

export async function getLibraryIndex(): Promise<LibraryIndex> {
  const db = await getDb();
  const data = await db.get("meta", LIBRARY_KEY);
  return migrateLibraryIndex(data);
}

export async function saveLibraryIndex(index: LibraryIndex): Promise<void> {
  const db = await getDb();
  await db.put("meta", index, LIBRARY_KEY);
}

export async function getPdfBuffer(
  scoreId: string
): Promise<ArrayBuffer | null> {
  const db = await getDb();
  const buf = await db.get("pdfs", scoreId);
  return buf ?? null;
}

export async function savePdfBuffer(
  scoreId: string,
  buffer: ArrayBuffer
): Promise<void> {
  const db = await getDb();
  // Store a clean copy in case caller transfers/detaches the buffer (e.g. PDF.js worker).
  await db.put("pdfs", buffer.slice(0), scoreId);
}

export async function deletePdfBuffer(scoreId: string): Promise<void> {
  const db = await getDb();
  await db.delete("pdfs", scoreId);
}

export async function listCachedPdfs(): Promise<Record<string, number>> {
  const db = await getDb();
  const sizes: Record<string, number> = {};
  let cursor = await db.transaction("pdfs").store.openCursor();
  while (cursor) {
    const val = cursor.value;
    sizes[String(cursor.key)] = val instanceof ArrayBuffer ? val.byteLength : 0;
    cursor = await cursor.continue();
  }
  return sizes;
}

export async function getLocalAnnotations(
  scoreId: string
): Promise<ScoreAnnotations | null> {
  const db = await getDb();
  const data = await db.get("annotations", scoreId);
  return data ?? null;
}

export async function saveLocalAnnotations(
  annotations: ScoreAnnotations
): Promise<void> {
  const db = await getDb();
  await db.put("annotations", annotations, annotations.scoreId);
}

export async function deleteLocalAnnotations(scoreId: string): Promise<void> {
  const db = await getDb();
  await db.delete("annotations", scoreId);
}

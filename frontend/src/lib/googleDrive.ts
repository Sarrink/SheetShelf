import {
  parseLibraryIndex,
  type LibraryIndex,
  type ScoreAnnotations,
} from "../types";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

const APP_FOLDER_NAME = "SheetShelf";
const SCORES_FOLDER_NAME = "scores";
const ORIGINALS_FOLDER_NAME = "originals";
const ANNOTATIONS_FOLDER_NAME = "annotations";
const LIBRARY_FILE_NAME = "library.json";
const DRIVE_TOKEN_KEY = "sheetshelf:driveToken";
const DRIVE_WAS_CONNECTED_KEY = "sheetshelf:driveWasConnected";
const TOKEN_EXPIRY_BUFFER_MS = 60_000;

export class DriveAuthExpiredError extends Error {
  constructor(message = "Google Drive session expired. Please reconnect.") {
    super(message);
    this.name = "DriveAuthExpiredError";
  }
}

export function saveStoredDriveToken(
  accessToken: string,
  expiresInSeconds: number
): number {
  const expiresAt = Date.now() + expiresInSeconds * 1000;
  try {
    window.localStorage.setItem(
      DRIVE_TOKEN_KEY,
      JSON.stringify({ accessToken, expiresAt })
    );
  } catch {
    // Ignore storage errors
  }
  return expiresAt;
}

export function loadStoredDriveToken(): {
  accessToken: string;
  expiresAt: number;
} | null {
  try {
    const raw = window.localStorage.getItem(DRIVE_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      accessToken?: string;
      expiresAt?: number;
    };
    if (
      typeof parsed.accessToken !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      window.localStorage.removeItem(DRIVE_TOKEN_KEY);
      return null;
    }
    if (Date.now() >= parsed.expiresAt - TOKEN_EXPIRY_BUFFER_MS) {
      window.localStorage.removeItem(DRIVE_TOKEN_KEY);
      return null;
    }
    return { accessToken: parsed.accessToken, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function clearStoredDriveToken(): void {
  try {
    window.localStorage.removeItem(DRIVE_TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function wasDriveConnected(): boolean {
  try {
    return window.localStorage.getItem(DRIVE_WAS_CONNECTED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDriveWasConnected(val: boolean): void {
  try {
    if (val) {
      window.localStorage.setItem(DRIVE_WAS_CONNECTED_KEY, "1");
    } else {
      window.localStorage.removeItem(DRIVE_WAS_CONNECTED_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface DriveFolders {
  rootId: string;
  scoresId: string;
  originalsId: string;
  annotationsId: string;
}

export function getGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();
}

export function isGoogleConfigured(): boolean {
  return getGoogleClientId().length > 0;
}

export function requestDriveAccessToken(prompt: "" | "consent" = ""): Promise<{
  accessToken: string;
  expiresIn: number;
}> {
  return new Promise((resolve, reject) => {
    const clientId = getGoogleClientId();
    if (!clientId) {
      reject(new Error("VITE_GOOGLE_CLIENT_ID is not configured."));
      return;
    }
    if (!window.google?.accounts?.oauth2) {
      reject(
        new Error(
          "Google Identity Services script has not loaded yet. Check your internet connection and try again."
        )
      );
      return;
    }
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                "Google sign-in was cancelled."
            )
          );
          return;
        }
        resolve({
          accessToken: response.access_token,
          expiresIn: response.expires_in ?? 3600,
        });
      },
      error_callback: (err) => {
        reject(new Error(err.message || `OAuth error: ${err.type}`));
      },
    });
    client.requestAccessToken(prompt ? { prompt } : undefined);
  });
}

async function driveFetch(
  token: string,
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Google Drive API error (${res.status}): ${text.slice(0, 200) || res.statusText}`
    );
  }
  return res;
}

async function findItem(
  token: string,
  name: string,
  mimeType: string,
  parentId?: string
): Promise<string | null> {
  const safeName = name.replace(/'/g, "\\'");
  const clauses = [
    `name = '${safeName}'`,
    `mimeType = '${mimeType}'`,
    "trashed = false",
  ];
  if (parentId) {
    clauses.push(`'${parentId}' in parents`);
  }
  const q = encodeURIComponent(clauses.join(" and "));
  const res = await driveFetch(
    token,
    `${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=5`
  );
  const data = (await res.json()) as { files?: { id: string; name: string }[] };
  return data.files?.[0]?.id ?? null;
}

async function createFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) metadata.parents = [parentId];
  const res = await driveFetch(token, `${DRIVE_API}/files?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metadata),
  });
  const data = (await res.json()) as { id: string };
  return data.id;
}

async function ensureFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<string> {
  const existing = await findItem(
    token,
    name,
    "application/vnd.google-apps.folder",
    parentId
  );
  if (existing) return existing;
  return createFolder(token, name, parentId);
}

let cachedFolders: DriveFolders | null = null;

export function clearDriveFolderCache(): void {
  cachedFolders = null;
}

export async function ensureAppFolders(token: string): Promise<DriveFolders> {
  if (cachedFolders) return cachedFolders;
  const rootId = await ensureFolder(token, APP_FOLDER_NAME);
  const [scoresId, originalsId, annotationsId] = await Promise.all([
    ensureFolder(token, SCORES_FOLDER_NAME, rootId),
    ensureFolder(token, ORIGINALS_FOLDER_NAME, rootId),
    ensureFolder(token, ANNOTATIONS_FOLDER_NAME, rootId),
  ]);
  cachedFolders = { rootId, scoresId, originalsId, annotationsId };
  return cachedFolders;
}

async function uploadMultipart(
  token: string,
  metadata: Record<string, unknown>,
  content: Blob,
  existingFileId?: string
): Promise<string> {
  const boundary = `mm_boundary_${Math.random().toString(36).slice(2)}`;
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n`;
  const dataHeader =
    `--${boundary}\r\n` +
    `Content-Type: ${content.type || "application/octet-stream"}\r\n\r\n`;
  const footer = `\r\n--${boundary}--`;

  const body = new Blob([metaPart, dataHeader, content, footer], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const url = existingFileId
    ? `${DRIVE_UPLOAD_API}/files/${existingFileId}?uploadType=multipart&fields=id`
    : `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`;

  const res = await driveFetch(token, url, {
    method: existingFileId ? "PATCH" : "POST",
    body,
  });
  const data = (await res.json()) as { id: string };
  return data.id;
}

export async function syncLibraryFromDrive(
  token: string
): Promise<{ fileId: string | null; index: LibraryIndex | null }> {
  const folders = await ensureAppFolders(token);
  const fileId = await findItem(
    token,
    LIBRARY_FILE_NAME,
    "application/json",
    folders.rootId
  );
  if (!fileId) return { fileId: null, index: null };
  const res = await driveFetch(token, `${DRIVE_API}/files/${fileId}?alt=media`);
  const raw = await res.json();
  return { fileId, index: parseLibraryIndex(raw) };
}

export async function uploadLibraryIndex(
  token: string,
  index: LibraryIndex,
  existingFileId?: string | null
): Promise<string> {
  const folders = await ensureAppFolders(token);
  const fileId =
    existingFileId ??
    (await findItem(
      token,
      LIBRARY_FILE_NAME,
      "application/json",
      folders.rootId
    ));
  const blob = new Blob([JSON.stringify(index, null, 2)], {
    type: "application/json",
  });
  const metadata: Record<string, unknown> = { name: LIBRARY_FILE_NAME };
  if (!fileId) metadata.parents = [folders.rootId];
  return uploadMultipart(token, metadata, blob, fileId ?? undefined);
}

export async function uploadScorePdf(
  token: string,
  scoreId: string,
  buffer: ArrayBuffer,
  existingFileId?: string
): Promise<string> {
  const folders = await ensureAppFolders(token);
  const fileName = `${scoreId}.pdf`;
  const blob = new Blob([buffer], { type: "application/pdf" });
  const metadata: Record<string, unknown> = { name: fileName };
  if (!existingFileId) metadata.parents = [folders.scoresId];
  return uploadMultipart(token, metadata, blob, existingFileId);
}

export async function uploadOriginalPdf(
  token: string,
  scoreId: string,
  buffer: ArrayBuffer,
  existingFileId?: string
): Promise<string> {
  const folders = await ensureAppFolders(token);
  const fileName = `${scoreId}.pdf`;
  const blob = new Blob([buffer], { type: "application/pdf" });
  const metadata: Record<string, unknown> = { name: fileName };
  if (!existingFileId) metadata.parents = [folders.originalsId];
  return uploadMultipart(token, metadata, blob, existingFileId);
}

export async function downloadScorePdf(
  token: string,
  driveFileId: string
): Promise<ArrayBuffer> {
  const res = await driveFetch(
    token,
    `${DRIVE_API}/files/${driveFileId}?alt=media`
  );
  return res.arrayBuffer();
}

export async function uploadScoreAnnotations(
  token: string,
  scoreId: string,
  annotations: ScoreAnnotations,
  existingFileId?: string
): Promise<string> {
  const folders = await ensureAppFolders(token);
  const fileName = `${scoreId}.json`;
  const fileId =
    existingFileId ??
    (await findItem(
      token,
      fileName,
      "application/json",
      folders.annotationsId
    ));
  const blob = new Blob([JSON.stringify(annotations)], {
    type: "application/json",
  });
  const metadata: Record<string, unknown> = { name: fileName };
  if (!fileId) metadata.parents = [folders.annotationsId];
  return uploadMultipart(token, metadata, blob, fileId ?? undefined);
}

export async function downloadScoreAnnotations(
  token: string,
  driveFileId: string
): Promise<ScoreAnnotations> {
  const res = await driveFetch(
    token,
    `${DRIVE_API}/files/${driveFileId}?alt=media`
  );
  return (await res.json()) as ScoreAnnotations;
}

export async function deleteDriveFile(
  token: string,
  driveFileId: string
): Promise<void> {
  try {
    await driveFetch(token, `${DRIVE_API}/files/${driveFileId}`, {
      method: "DELETE",
    });
  } catch {
    // Ignore if already removed in Drive
  }
}

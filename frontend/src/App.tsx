import { useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Header } from "./components/Header";
import { ImslpSearchView } from "./components/ImslpSearchView";
import { LibraryView } from "./components/LibraryView";
import { LocalStorageModal } from "./components/LocalStorageModal";
import { ScoreReader } from "./components/ScoreReader";
import { UploadView } from "./components/UploadView";
import {
  clearDriveFolderCache,
  clearStoredDriveToken,
  deleteDriveFile,
  downloadScoreAnnotations,
  downloadScorePdf,
  DriveAuthExpiredError,
  isGoogleConfigured,
  loadStoredDriveToken,
  requestDriveAccessToken,
  saveStoredDriveToken,
  setDriveWasConnected,
  syncLibraryFromDrive,
  uploadLibraryIndex,
  uploadScoreAnnotations,
  uploadScorePdf,
  wasDriveConnected,
} from "./lib/googleDrive";
import {
  deleteLocalAnnotations,
  deletePdfBuffer,
  getLibraryIndex,
  getLocalAnnotations,
  getPdfBuffer,
  listCachedPdfs,
  saveLibraryIndex,
  saveLocalAnnotations,
  savePdfBuffer,
} from "./lib/localDb";
import {
  createEmptyAnnotations,
  createEmptyLibrary,
  type AppView,
  type EditionItem,
  type LibraryIndex,
  type ScoreAnnotations,
  type WorkItem,
} from "./types";

function mergeLibraries(local: LibraryIndex, remote: LibraryIndex): LibraryIndex {
  const map = new Map<string, WorkItem>();
  for (const w of remote.works) map.set(w.id, w);
  for (const w of local.works) {
    const existing = map.get(w.id);
    if (!existing) {
      map.set(w.id, w);
      continue;
    }
    const edMap = new Map<string, EditionItem>();
    for (const e of existing.editions) edMap.set(e.id, e);
    for (const e of w.editions) {
      const rem = edMap.get(e.id);
      if (!rem) {
        edMap.set(e.id, e);
      } else {
        const lastOpenedAt =
          e.lastOpenedAt && rem.lastOpenedAt
            ? e.lastOpenedAt >= rem.lastOpenedAt
              ? e.lastOpenedAt
              : rem.lastOpenedAt
            : e.lastOpenedAt || rem.lastOpenedAt;
        edMap.set(e.id, {
          ...rem,
          ...e,
          driveFileId: e.driveFileId || rem.driveFileId,
          driveAnnotationFileId:
            e.driveAnnotationFileId || rem.driveAnnotationFileId,
          lastOpenedAt,
        });
      }
    }
    const newer = w.updatedAt >= existing.updatedAt ? w : existing;
    map.set(w.id, { ...newer, editions: Array.from(edMap.values()) });
  }
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    works: Array.from(map.values()),
  };
}

export interface SaveWorkMetadata {
  title: string;
  composer: string | null;
  opusCatalogue: string | null;
  key: string | null;
  movements: string | null;
  yearOfComposition: string | null;
  instrumentation: string | null;
  pieceStyle: string | null;
  imslpPageTitle: string | null;
  imslpUrl: string | null;
  tags: string[];
}

export interface SaveEditionMetadata {
  section: string | null;
  subsection: string | null;
  description: string | null;
  editor: string | null;
  publisher: string | null;
  imslpFileId: string | null;
}

export function App() {
  const googleConfigured = isGoogleConfigured();
  const [view, setView] = useState<AppView>("library");
  const [library, setLibrary] = useState<LibraryIndex>(createEmptyLibrary());
  const initialToken = useMemo(() => loadStoredDriveToken(), []);
  const [driveToken, setDriveToken] = useState<string | null>(
    initialToken?.accessToken ?? null
  );
  const [driveTokenExpiresAt, setDriveTokenExpiresAt] = useState<number | null>(
    initialToken?.expiresAt ?? null
  );
  const [previouslyConnected, setPreviouslyConnected] = useState<boolean>(() =>
    wasDriveConnected()
  );
  const [driveLibraryFileId, setDriveLibraryFileId] = useState<string | null>(
    null
  );
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showDriveHelp, setShowDriveHelp] = useState(false);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [cachedPdfSizes, setCachedPdfSizes] = useState<Record<string, number>>(
    {}
  );

  // Shortcuts for jumping directly to a piece's IMSLP page or pre-selected upload target
  const [imslpInitialPage, setImslpInitialPage] = useState<string | null>(null);
  const [uploadTargetWorkId, setUploadTargetWorkId] = useState<string | null>(
    null
  );

  const [readerState, setReaderState] = useState<{
    work: WorkItem;
    edition: EditionItem;
    annotations: ScoreAnnotations;
  } | null>(null);

  const refreshCachedPdfs = useCallback(async () => {
    const sizes = await listCachedPdfs();
    setCachedPdfSizes(sizes);
  }, []);

  useEffect(() => {
    void (async () => {
      const local = await getLibraryIndex();
      setLibrary(local);
      await refreshCachedPdfs();
    })();
  }, [refreshCachedPdfs]);

  const savedFileIds = useMemo(() => {
    const set = new Set<string>();
    for (const w of library.works) {
      for (const e of w.editions) {
        if (e.imslpFileId) set.add(e.imslpFileId);
      }
    }
    return set;
  }, [library.works]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const handleTokenExpired = useCallback(() => {
    clearStoredDriveToken();
    clearDriveFolderCache();
    setDriveToken(null);
    setDriveTokenExpiresAt(null);
    showToast("Google Drive session expired. Click Reconnect Drive.");
  }, [showToast]);

  // Automatically clear token 60s before expiry so UI reflects session state cleanly
  useEffect(() => {
    if (!driveToken || !driveTokenExpiresAt) return;
    const msLeft = driveTokenExpiresAt - 60_000 - Date.now();
    if (msLeft <= 0) {
      handleTokenExpired();
      return;
    }
    const timer = window.setTimeout(handleTokenExpired, msLeft);
    return () => window.clearTimeout(timer);
  }, [driveToken, driveTokenExpiresAt, handleTokenExpired]);

  const syncWithDrive = useCallback(
    async (token: string, currentLocal?: LibraryIndex) => {
      setSyncing(true);
      try {
        const local = currentLocal ?? (await getLibraryIndex());
        const remote = await syncLibraryFromDrive(token);
        const merged = remote.index
          ? mergeLibraries(local, remote.index)
          : local;

        let uploadedPdfs = 0;
        let uploadedAnns = 0;
        const syncedWorks: WorkItem[] = [];

        for (const work of merged.works) {
          let workChanged = false;
          const syncedEditions: EditionItem[] = [];

          for (const ed of work.editions) {
            let nextEd = ed;

            // 1. Upload local PDF if not yet on Google Drive
            if (!nextEd.driveFileId) {
              const pdfBuf = await getPdfBuffer(nextEd.id);
              if (pdfBuf) {
                const driveFileId = await uploadScorePdf(
                  token,
                  nextEd.id,
                  pdfBuf
                );
                nextEd = { ...nextEd, driveFileId };
                workChanged = true;
                uploadedPdfs += 1;
              }
            }

            // 2. Sync annotations bidirectionally (upload new/newer local, pull newer remote)
            const localAnn = await getLocalAnnotations(nextEd.id);
            if (localAnn && !nextEd.driveAnnotationFileId) {
              const driveAnnotationFileId = await uploadScoreAnnotations(
                token,
                nextEd.id,
                localAnn
              );
              nextEd = { ...nextEd, driveAnnotationFileId };
              workChanged = true;
              uploadedAnns += 1;
            } else if (localAnn && nextEd.driveAnnotationFileId) {
              try {
                const remoteAnn = await downloadScoreAnnotations(
                  token,
                  nextEd.driveAnnotationFileId
                );
                if (localAnn.updatedAt > remoteAnn.updatedAt) {
                  await uploadScoreAnnotations(
                    token,
                    nextEd.id,
                    localAnn,
                    nextEd.driveAnnotationFileId
                  );
                  uploadedAnns += 1;
                } else if (remoteAnn.updatedAt > localAnn.updatedAt) {
                  await saveLocalAnnotations(remoteAnn);
                }
              } catch {
                // Keep local annotations if remote fetch fails
              }
            }

            syncedEditions.push(nextEd);
          }

          syncedWorks.push(
            workChanged
              ? {
                  ...work,
                  editions: syncedEditions,
                  updatedAt: new Date().toISOString(),
                }
              : work
          );
        }

        const finalLibrary: LibraryIndex = {
          version: 2,
          updatedAt: new Date().toISOString(),
          works: syncedWorks,
        };
        await saveLibraryIndex(finalLibrary);
        setLibrary(finalLibrary);
        const fileId = await uploadLibraryIndex(
          token,
          finalLibrary,
          remote.fileId
        );
        setDriveLibraryFileId(fileId);

        const parts: string[] = [];
        if (uploadedPdfs > 0) {
          parts.push(
            `${uploadedPdfs} ${uploadedPdfs === 1 ? "PDF" : "PDFs"}`
          );
        }
        if (uploadedAnns > 0) {
          parts.push(
            `${uploadedAnns} ${uploadedAnns === 1 ? "annotation set" : "annotation sets"}`
          );
        }
        showToast(
          parts.length > 0
            ? `Synced with Google Drive (uploaded ${parts.join(" & ")}).`
            : "Synced with Google Drive."
        );
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleTokenExpired();
        } else {
          showToast(
            err instanceof Error ? err.message : "Google Drive sync failed."
          );
        }
      } finally {
        setSyncing(false);
      }
    },
    [showToast, handleTokenExpired]
  );

  async function handleConnectDrive() {
    try {
      const { accessToken, expiresIn } = await requestDriveAccessToken();
      const expiresAt = saveStoredDriveToken(accessToken, expiresIn);
      setDriveWasConnected(true);
      setPreviouslyConnected(true);
      setDriveToken(accessToken);
      setDriveTokenExpiresAt(expiresAt);
      await syncWithDrive(accessToken, library);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not sign in to Google."
      );
    }
  }

  function handleDisconnectDrive() {
    if (driveToken && window.google?.accounts?.oauth2) {
      window.google.accounts.oauth2.revoke(driveToken);
    }
    clearStoredDriveToken();
    setDriveWasConnected(false);
    setPreviouslyConnected(false);
    clearDriveFolderCache();
    setDriveToken(null);
    setDriveTokenExpiresAt(null);
    setDriveLibraryFileId(null);
    showToast("Disconnected from Google Drive. Local copy kept.");
  }

  const persistLibrary = useCallback(
    async (next: LibraryIndex) => {
      setLibrary(next);
      await saveLibraryIndex(next);
      if (driveToken) {
        try {
          const fileId = await uploadLibraryIndex(
            driveToken,
            next,
            driveLibraryFileId
          );
          setDriveLibraryFileId(fileId);
        } catch (err) {
          showToast(
            err instanceof Error
              ? `Saved locally (Drive sync failed: ${err.message})`
              : "Saved locally (Drive sync failed)."
          );
        }
      }
    },
    [driveToken, driveLibraryFileId, showToast]
  );

  async function handleSaveEdition(
    workMeta: SaveWorkMetadata,
    editionMeta: SaveEditionMetadata,
    pdfBuffer: ArrayBuffer,
    targetWorkId?: string | null
  ): Promise<{ work: WorkItem; edition: EditionItem }> {
    const now = new Date().toISOString();
    const editionId = crypto.randomUUID();
    await savePdfBuffer(editionId, pdfBuffer);
    await refreshCachedPdfs();

    let driveFileId: string | undefined;
    if (driveToken) {
      try {
        driveFileId = await uploadScorePdf(driveToken, editionId, pdfBuffer);
      } catch (err) {
        showToast(
          err instanceof Error
            ? `Saved locally (PDF upload to Drive failed: ${err.message})`
            : "Saved locally (PDF upload to Drive failed)."
        );
      }
    }

    const newEdition: EditionItem = {
      id: editionId,
      section: editionMeta.section,
      subsection: editionMeta.subsection,
      description: editionMeta.description,
      editor: editionMeta.editor,
      publisher: editionMeta.publisher,
      imslpFileId: editionMeta.imslpFileId,
      fileSize: pdfBuffer.byteLength,
      driveFileId,
      addedAt: now,
    };

    // Find existing parent WorkItem by explicit ID or matching imslpPageTitle
    let existingWork: WorkItem | undefined;
    if (targetWorkId) {
      existingWork = library.works.find((w) => w.id === targetWorkId);
    }
    if (!existingWork && workMeta.imslpPageTitle) {
      existingWork = library.works.find(
        (w) =>
          w.imslpPageTitle &&
          w.imslpPageTitle.toLowerCase() ===
            workMeta.imslpPageTitle!.toLowerCase()
      );
    }

    let savedWork: WorkItem;
    let nextWorks: WorkItem[];
    if (existingWork) {
      savedWork = {
        ...existingWork,
        editions: [...existingWork.editions, newEdition],
        updatedAt: now,
      };
      nextWorks = library.works.map((w) =>
        w.id === savedWork.id ? savedWork : w
      );
    } else {
      savedWork = {
        id: crypto.randomUUID(),
        ...workMeta,
        editions: [newEdition],
        createdAt: now,
        updatedAt: now,
      };
      nextWorks = [savedWork, ...library.works];
    }

    await persistLibrary({
      version: 2,
      updatedAt: now,
      works: nextWorks,
    });
    return { work: savedWork, edition: newEdition };
  }

  async function handleUpdateWork(updated: WorkItem) {
    const next: LibraryIndex = {
      version: 2,
      updatedAt: new Date().toISOString(),
      works: library.works.map((w) => (w.id === updated.id ? updated : w)),
    };
    await persistLibrary(next);
  }

  async function handleDeleteWork(work: WorkItem) {
    for (const ed of work.editions) {
      await deletePdfBuffer(ed.id);
      await deleteLocalAnnotations(ed.id);
      if (driveToken) {
        if (ed.driveFileId) await deleteDriveFile(driveToken, ed.driveFileId);
        if (ed.driveAnnotationFileId) {
          await deleteDriveFile(driveToken, ed.driveAnnotationFileId);
        }
      }
    }
    const next: LibraryIndex = {
      version: 2,
      updatedAt: new Date().toISOString(),
      works: library.works.filter((w) => w.id !== work.id),
    };
    await persistLibrary(next);
    await refreshCachedPdfs();
    showToast(`Removed "${work.title}".`);
  }

  async function handleDeleteEdition(work: WorkItem, edition: EditionItem) {
    await deletePdfBuffer(edition.id);
    await deleteLocalAnnotations(edition.id);
    if (driveToken) {
      if (edition.driveFileId) {
        await deleteDriveFile(driveToken, edition.driveFileId);
      }
      if (edition.driveAnnotationFileId) {
        await deleteDriveFile(driveToken, edition.driveAnnotationFileId);
      }
    }
    const remaining = work.editions.filter((e) => e.id !== edition.id);
    const now = new Date().toISOString();
    const nextWorks =
      remaining.length === 0
        ? library.works.filter((w) => w.id !== work.id)
        : library.works.map((w) =>
            w.id === work.id
              ? {
                  ...w,
                  editions: remaining,
                  defaultEditionId:
                    w.defaultEditionId === edition.id
                      ? undefined
                      : w.defaultEditionId,
                  updatedAt: now,
                }
              : w
          );
    await persistLibrary({
      version: 2,
      updatedAt: now,
      works: nextWorks,
    });
    await refreshCachedPdfs();
    showToast("Removed edition.");
  }

  async function handleEvictLocalPdf(editionId: string) {
    await deletePdfBuffer(editionId);
    await refreshCachedPdfs();
    showToast("Removed local copy (still safe in Google Drive).");
  }

  async function handleClearSyncedCache() {
    const syncedIds = new Set<string>();
    const allKnownIds = new Set<string>();
    for (const w of library.works) {
      for (const e of w.editions) {
        allKnownIds.add(e.id);
        if (e.driveFileId) syncedIds.add(e.id);
      }
    }
    let freedBytes = 0;
    let count = 0;
    for (const [id, size] of Object.entries(cachedPdfSizes)) {
      if (syncedIds.has(id) || !allKnownIds.has(id)) {
        await deletePdfBuffer(id);
        freedBytes += size;
        count += 1;
      }
    }
    await refreshCachedPdfs();
    const mb = (freedBytes / (1024 * 1024)).toFixed(2);
    showToast(
      count > 0
        ? `Cleared ${count} cached ${count === 1 ? "file" : "files"} (${mb} MB freed).`
        : "No synced cached files to clear."
    );
  }

  async function handleOpenEdition(work: WorkItem, edition: EditionItem) {
    let buffer = await getPdfBuffer(edition.id);
    if (!buffer && edition.driveFileId && driveToken) {
      try {
        showToast("Downloading score from Google Drive...");
        buffer = await downloadScorePdf(driveToken, edition.driveFileId);
        await savePdfBuffer(edition.id, buffer);
        await refreshCachedPdfs();
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : "Failed to download PDF from Google Drive."
        );
        return;
      }
    }
    if (!buffer) {
      showToast(
        edition.driveFileId
          ? "Connect Google Drive to download this score to this device."
          : "PDF file is missing from local storage."
      );
      return;
    }

    // Open immediately from local annotations without blocking on network
    const localAnnotations =
      (await getLocalAnnotations(edition.id)) ??
      createEmptyAnnotations(edition.id);

    const now = new Date().toISOString();
    const touchedEdition: EditionItem = { ...edition, lastOpenedAt: now };
    const touchedWork: WorkItem = {
      ...work,
      lastOpenedAt: now,
      editions: work.editions.map((e) =>
        e.id === edition.id ? touchedEdition : e
      ),
    };
    void handleUpdateWork(touchedWork);

    setReaderState({
      work: touchedWork,
      edition: touchedEdition,
      annotations: localAnnotations,
    });
    setView("reader");

    // Reconcile newer annotations from Google Drive in the background
    if (edition.driveAnnotationFileId && driveToken) {
      const targetEditionId = edition.id;
      const driveAnnId = edition.driveAnnotationFileId;
      void (async () => {
        try {
          const remoteAnn = await downloadScoreAnnotations(
            driveToken,
            driveAnnId
          );
          if (remoteAnn.updatedAt > localAnnotations.updatedAt) {
            await saveLocalAnnotations(remoteAnn);
            setReaderState((prev) =>
              prev && prev.edition.id === targetEditionId
                ? { ...prev, annotations: remoteAnn }
                : prev
            );
          }
        } catch {
          // Keep local copy if offline or fetch fails
        }
      })();
    }
  }

  const handleSaveAnnotations = useCallback(
    async (annotations: ScoreAnnotations) => {
      await saveLocalAnnotations(annotations);
      if (driveToken && readerState) {
        const driveAnnId = await uploadScoreAnnotations(
          driveToken,
          annotations.scoreId,
          annotations,
          readerState.edition.driveAnnotationFileId
        );
        if (driveAnnId !== readerState.edition.driveAnnotationFileId) {
          const now = new Date().toISOString();
          const updatedEdition: EditionItem = {
            ...readerState.edition,
            driveAnnotationFileId: driveAnnId,
          };
          const updatedWork: WorkItem = {
            ...readerState.work,
            updatedAt: now,
            editions: readerState.work.editions.map((e) =>
              e.id === updatedEdition.id ? updatedEdition : e
            ),
          };
          setReaderState((prev) =>
            prev
              ? { ...prev, work: updatedWork, edition: updatedEdition }
              : null
          );
          const next: LibraryIndex = {
            version: 2,
            updatedAt: now,
            works: library.works.map((w) =>
              w.id === updatedWork.id ? updatedWork : w
            ),
          };
          await saveLibraryIndex(next);
          setLibrary(next);
          await uploadLibraryIndex(driveToken, next, driveLibraryFileId);
        }
      }
    },
    [driveToken, readerState, library.works, driveLibraryFileId]
  );

  if (view === "reader" && readerState) {
    return (
      <ScoreReader
        work={readerState.work}
        edition={readerState.edition}
        initialAnnotations={readerState.annotations}
        onSaveAnnotations={handleSaveAnnotations}
        onClose={() => {
          setReaderState(null);
          setView("library");
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header
        view={view}
        onChangeView={(nextView) => {
          if (nextView === "imslp") setImslpInitialPage(null);
          if (nextView === "upload") setUploadTargetWorkId(null);
          setView(nextView);
        }}
        googleConfigured={googleConfigured}
        driveConnected={Boolean(driveToken)}
        wasConnected={previouslyConnected}
        syncing={syncing}
        onConnectDrive={handleConnectDrive}
        onDisconnectDrive={handleDisconnectDrive}
        onSyncNow={() => driveToken && void syncWithDrive(driveToken)}
        onShowDriveHelp={() => setShowDriveHelp(true)}
        cachedCount={Object.keys(cachedPdfSizes).length}
        onOpenStorage={() => {
          void refreshCachedPdfs();
          setShowStorageModal(true);
        }}
      />

      <main className="flex-1 pb-12">
        {view === "library" && (
          <LibraryView
            works={library.works}
            cachedPdfSizes={cachedPdfSizes}
            onEvictLocalPdf={handleEvictLocalPdf}
            onOpenEdition={handleOpenEdition}
            onUpdateWork={handleUpdateWork}
            onDeleteWork={handleDeleteWork}
            onDeleteEdition={handleDeleteEdition}
            onAddFromImslp={(pageTitle) => {
              setImslpInitialPage(pageTitle);
              setView("imslp");
            }}
            onAddByUpload={(workId) => {
              setUploadTargetWorkId(workId);
              setView("upload");
            }}
            onGoToImslp={() => {
              setImslpInitialPage(null);
              setView("imslp");
            }}
            onGoToUpload={() => {
              setUploadTargetWorkId(null);
              setView("upload");
            }}
          />
        )}
        {view === "imslp" && (
          <ImslpSearchView
            initialPageTitle={imslpInitialPage}
            savedFileIds={savedFileIds}
            onSaveEdition={handleSaveEdition}
            onOpenEdition={handleOpenEdition}
          />
        )}
        {view === "upload" && (
          <UploadView
            works={library.works}
            initialTargetWorkId={uploadTargetWorkId}
            onSaveEdition={handleSaveEdition}
            onOpenEdition={handleOpenEdition}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-4 text-center text-xs text-slate-500">
        <span>
          SheetShelf — Sheet music library &amp; annotator. Your files stay in
          your browser and Google Drive.
        </span>{" "}
        <span aria-hidden="true">·</span>{" "}
        <a
          href={`${import.meta.env.BASE_URL}privacy.html`}
          className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
        >
          Privacy Policy
        </a>
      </footer>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {showStorageModal && (
        <LocalStorageModal
          works={library.works}
          cachedPdfSizes={cachedPdfSizes}
          onEvictLocalPdf={handleEvictLocalPdf}
          onDeleteEdition={handleDeleteEdition}
          onClearSyncedCache={handleClearSyncedCache}
          onClose={() => setShowStorageModal(false)}
        />
      )}

      {showDriveHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                Enable Google Drive Sync
              </h3>
              <button
                onClick={() => setShowDriveHelp(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-600">
              SheetShelf currently runs in <strong>Local Mode</strong> using
              your browser's IndexedDB. To sync PDFs and annotations across your
              desktop, Surface, Android tablet, or iPad via Google Drive:
            </p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs text-slate-700">
              <li>
                Create a free project in Google Cloud Console and enable the{" "}
                <strong>Google Drive API</strong>.
              </li>
              <li>
                Configure the OAuth consent screen with the non-sensitive{" "}
                <code>drive.file</code> scope.
              </li>
              <li>
                Create an <strong>OAuth 2.0 Web Client ID</strong> and add{" "}
                <code>http://localhost:5173</code> (and your domain) to
                Authorized JavaScript Origins.
              </li>
              <li>
                Add <code>VITE_GOOGLE_CLIENT_ID=your-id</code> to{" "}
                <code>frontend/.env</code> and restart the dev server.
              </li>
            </ol>
            <div className="mt-5 flex justify-end">
              <button
                onClick={() => setShowDriveHelp(false)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default App;

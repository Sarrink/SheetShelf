import { useState } from "react";
import { Cloud, HardDrive, Trash2, X } from "lucide-react";
import { formatMB } from "../lib/format";
import type { EditionItem, WorkItem } from "../types";

interface LocalStorageModalProps {
  works: WorkItem[];
  cachedPdfSizes: Record<string, number>;
  onEvictLocalPdf: (editionId: string) => Promise<void>;
  onDeleteEdition: (work: WorkItem, edition: EditionItem) => Promise<void>;
  onClearSyncedCache: () => Promise<void>;
  onClose: () => void;
}

function editionLabel(ed: EditionItem): string {
  return (
    [ed.section, ed.subsection].filter(Boolean).join(" · ") ||
    ed.editor ||
    ed.description ||
    ed.publisher ||
    "Uploaded Edition"
  );
}

export function LocalStorageModal({
  works,
  cachedPdfSizes,
  onEvictLocalPdf,
  onDeleteEdition,
  onClearSyncedCache,
  onClose,
}: LocalStorageModalProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const editionLookup = new Map<string, { work: WorkItem; edition: EditionItem }>();
  for (const w of works) {
    for (const e of w.editions) {
      editionLookup.set(e.id, { work: w, edition: e });
    }
  }

  const syncedEntries: {
    id: string;
    size: number;
    work: WorkItem;
    edition: EditionItem;
  }[] = [];
  const localOnlyEntries: {
    id: string;
    size: number;
    work: WorkItem;
    edition: EditionItem;
  }[] = [];
  const orphanEntries: { id: string; size: number }[] = [];

  for (const [id, size] of Object.entries(cachedPdfSizes)) {
    const match = editionLookup.get(id);
    if (!match) {
      orphanEntries.push({ id, size });
    } else if (match.edition.driveFileId && !match.edition.pdfDirty) {
      syncedEntries.push({ id, size, ...match });
    } else {
      localOnlyEntries.push({ id, size, ...match });
    }
  }

  const totalBytes = Object.values(cachedPdfSizes).reduce((s, n) => s + n, 0);
  const syncedBytes = syncedEntries.reduce((s, e) => s + e.size, 0);
  const orphanBytes = orphanEntries.reduce((s, e) => s + e.size, 0);
  const localOnlyBytes = localOnlyEntries.reduce((s, e) => s + e.size, 0);
  const clearableCount = syncedEntries.length + orphanEntries.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="rounded-xl bg-slate-100 p-2 text-slate-700">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                Local Storage
              </h3>
              <p className="text-xs text-slate-500">
                PDFs cached offline on this device (IndexedDB)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Summary cards */}
        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
              Total Cached
            </p>
            <p className="mt-0.5 text-lg font-bold text-slate-900">
              {formatMB(totalBytes)}
            </p>
            <p className="text-xs text-slate-500">
              {Object.keys(cachedPdfSizes).length}{" "}
              {Object.keys(cachedPdfSizes).length === 1 ? "file" : "files"}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-700">
              Synced to Drive
            </p>
            <p className="mt-0.5 text-lg font-bold text-emerald-900">
              {formatMB(syncedBytes)}
            </p>
            <p className="text-xs text-emerald-700">
              {syncedEntries.length} safe to clear
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-amber-800">
              Local Only
            </p>
            <p className="mt-0.5 text-lg font-bold text-amber-900">
              {formatMB(localOnlyBytes)}
            </p>
            <p className="text-xs text-amber-800">
              {localOnlyEntries.length} not on Drive
            </p>
          </div>
        </div>

        {clearableCount > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <p className="text-xs text-slate-600">
              Remove all local copies that are already backed up to Google Drive
              {orphanEntries.length > 0 ? " (and orphaned files)" : ""}.
            </p>
            <button
              type="button"
              onClick={() => void onClearSyncedCache()}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Synced Cache ({formatMB(syncedBytes + orphanBytes)})
            </button>
          </div>
        )}

        {Object.keys(cachedPdfSizes).length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-500">
            No PDFs are currently cached on this device.
          </p>
        ) : (
          <div className="mt-5 space-y-4">
            {syncedEntries.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                  Synced to Google Drive ({syncedEntries.length})
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {syncedEntries.map(({ id, size, work, edition }) => (
                    <div
                      key={id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {work.title}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {[work.composer, editionLabel(edition)]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          <Cloud className="h-3 w-3" />
                          {formatMB(size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onEvictLocalPdf(id)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Remove Local Copy
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {localOnlyEntries.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-800">
                  Local Only — Not Backed Up ({localOnlyEntries.length})
                </h4>
                <div className="divide-y divide-amber-100 rounded-xl border border-amber-200 bg-amber-50/30">
                  {localOnlyEntries.map(({ id, size, work, edition }) => (
                    <div
                      key={id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {work.title}
                        </p>
                        <p className="truncate text-xs text-slate-600">
                          {[work.composer, editionLabel(edition)]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        {edition.pdfDirty && edition.driveFileId && (
                          <p className="text-[11px] font-medium text-amber-700">
                            Sync pending — local copy updated since last upload
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          {formatMB(size)}
                        </span>
                        {confirmDeleteId === id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteEdition(work, edition);
                              }}
                              className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700"
                            >
                              Confirm Delete
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(id)}
                            className="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                          >
                            Delete from Library
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {orphanEntries.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                  Orphaned Files ({orphanEntries.length})
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {orphanEntries.map(({ id, size }) => (
                    <div
                      key={id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-xs text-slate-600">
                          {id}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-xs text-slate-500">
                          {formatMB(size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onEvictLocalPdf(id)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Clean Up
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

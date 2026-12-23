import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Cloud,
  Download,
  ExternalLink,
  HardDrive,
  Layers,
  Loader2,
  MoreHorizontal,
  Music,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import {
  formatMB,
  getBoolPref,
  getEditionLabel,
  PREF_OPTIMIZE_BW,
  setBoolPref,
} from "../lib/format";
import type { EditionItem, WorkItem } from "../types";

interface LibraryViewProps {
  works: WorkItem[];
  cachedPdfSizes: Record<string, number>;
  driveConnected: boolean;
  onEvictLocalPdf: (editionId: string) => Promise<void>;
  onOptimizeEdition: (
    work: WorkItem,
    edition: EditionItem,
    options: { archiveOriginal: boolean; convertToBw?: boolean },
    onProgress?: (status: string) => void
  ) => Promise<void>;
  onDownloadEdition: (
    work: WorkItem,
    edition: EditionItem,
    variant: "reading" | "original"
  ) => Promise<void>;
  onOpenEdition: (work: WorkItem, edition: EditionItem) => void;
  onUpdateWork: (work: WorkItem) => void;
  onDeleteWork: (work: WorkItem) => void;
  onDeleteEdition: (work: WorkItem, edition: EditionItem) => void;
  onAddFromImslp: (pageTitle: string) => void;
  onAddByUpload: (workId: string) => void;
  onGoToImslp: () => void;
  onGoToUpload: () => void;
}

type SortKey = "recent" | "composer" | "title" | "added";

type DeleteTarget =
  | { type: "edition"; work: WorkItem; edition: EditionItem }
  | { type: "work"; work: WorkItem };

interface MenuState {
  editionId: string;
  top: number;
  right: number;
  openUp: boolean;
}

function getPreferredEdition(work: WorkItem): EditionItem | undefined {
  if (work.editions.length === 0) return undefined;
  if (work.defaultEditionId) {
    const found = work.editions.find((e) => e.id === work.defaultEditionId);
    if (found) return found;
  }
  return [...work.editions].sort((a, b) =>
    (b.lastOpenedAt || b.addedAt).localeCompare(a.lastOpenedAt || a.addedAt)
  )[0];
}

export function LibraryView({
  works,
  cachedPdfSizes,
  driveConnected,
  onEvictLocalPdf,
  onOptimizeEdition,
  onDownloadEdition,
  onOpenEdition,
  onUpdateWork,
  onDeleteWork,
  onDeleteEdition,
  onAddFromImslp,
  onAddByUpload,
  onGoToImslp,
  onGoToUpload,
}: LibraryViewProps) {
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("recent");
  const [instrumentFilter, setInstrumentFilter] = useState<string | null>(null);
  const [detailWorkId, setDetailWorkId] = useState<string | null>(null);
  const [editing, setEditing] = useState<WorkItem | null>(null);
  const [editTags, setEditTags] = useState("");
  const [optimizingId, setOptimizingId] = useState<string | null>(null);
  const [optimizeProgress, setOptimizeProgress] = useState<string>("");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [optimizeTarget, setOptimizeTarget] = useState<{
    work: WorkItem;
    edition: EditionItem;
  } | null>(null);
  const [convertToBw, setConvertToBw] = useState(() =>
    getBoolPref(PREF_OPTIMIZE_BW)
  );
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const detailWork = useMemo(
    () => works.find((w) => w.id === detailWorkId) ?? null,
    [works, detailWorkId]
  );

  const activeMenuEdition = useMemo(() => {
    if (!detailWork || !menuState) return null;
    return detailWork.editions.find((e) => e.id === menuState.editionId) ?? null;
  }, [detailWork, menuState]);

  useEffect(() => {
    if (!menuState) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuState(null);
    }
    function onScroll() {
      setMenuState(null);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuState]);

  function openMenu(e: React.MouseEvent<HTMLButtonElement>, editionId: string) {
    e.stopPropagation();
    if (menuState?.editionId === editionId) {
      setMenuState(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 230 && rect.top > 230;
    setMenuState({
      editionId,
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
      openUp,
    });
  }

  function closeDetailModal() {
    setMenuState(null);
    setDetailWorkId(null);
  }

  async function runOptimize(archiveOriginal: boolean) {
    if (!optimizeTarget) return;
    const { work, edition } = optimizeTarget;
    setOptimizingId(edition.id);
    setOptimizeProgress(
      archiveOriginal ? "Archiving original to Drive..." : "Starting..."
    );
    try {
      await onOptimizeEdition(
        work,
        edition,
        { archiveOriginal, convertToBw },
        (status) => setOptimizeProgress(status)
      );
      setOptimizeTarget(null);
    } finally {
      setOptimizingId(null);
      setOptimizeProgress("");
    }
  }

  async function triggerDownload(
    work: WorkItem,
    edition: EditionItem,
    variant: "reading" | "original"
  ) {
    setDownloadingId(edition.id);
    try {
      await onDownloadEdition(work, edition, variant);
    } finally {
      setDownloadingId(null);
    }
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    if (deleteTarget.type === "work") {
      onDeleteWork(deleteTarget.work);
      setDeleteTarget(null);
      closeDetailModal();
    } else {
      onDeleteEdition(deleteTarget.work, deleteTarget.edition);
      const isLast = deleteTarget.work.editions.length <= 1;
      setDeleteTarget(null);
      if (isLast) closeDetailModal();
    }
  }

  const instruments = useMemo(() => {
    const set = new Set<string>();
    for (const w of works) {
      if (w.instrumentation) set.add(w.instrumentation);
    }
    return Array.from(set).sort().slice(0, 8);
  }, [works]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = works.filter((w) => {
      if (instrumentFilter && w.instrumentation !== instrumentFilter) {
        return false;
      }
      if (!q) return true;
      const editionText = w.editions
        .flatMap((e) => [e.section, e.subsection, e.editor, e.publisher, e.description])
        .filter(Boolean)
        .join(" ");
      const haystack = [
        w.title,
        w.composer,
        w.opusCatalogue,
        w.key,
        w.instrumentation,
        w.pieceStyle,
        editionText,
        ...w.tags,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    return list.sort((a, b) => {
      if (sortBy === "composer") {
        return (a.composer || "zzz").localeCompare(b.composer || "zzz");
      }
      if (sortBy === "title") {
        return a.title.localeCompare(b.title);
      }
      if (sortBy === "added") {
        return b.createdAt.localeCompare(a.createdAt);
      }
      const aTime = a.lastOpenedAt || a.updatedAt;
      const bTime = b.lastOpenedAt || b.updatedAt;
      return bTime.localeCompare(aTime);
    });
  }, [works, query, sortBy, instrumentFilter]);

  function startEdit(work: WorkItem) {
    setEditing({ ...work });
    setEditTags(work.tags.join(", "));
  }

  function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const tags = editTags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    onUpdateWork({
      ...editing,
      tags,
      updatedAt: new Date().toISOString(),
    });
    setEditing(null);
  }

  if (works.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-20 text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 text-amber-400">
          <Music className="h-8 w-8" />
        </div>
        <h2 className="text-2xl font-bold text-slate-900">
          Your sheet music library is empty
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Search IMSLP to pull metadata automatically and attach editions, or
          upload any sheet music PDF directly.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={onGoToImslp}
            className="flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            <Search className="h-4 w-4" />
            Search IMSLP
          </button>
          <button
            onClick={onGoToUpload}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Upload PDF
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search composer, title, opus, key, editor, tags..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">
            {filtered.length} {filtered.length === 1 ? "piece" : "pieces"}
          </span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-slate-400 focus:outline-none"
          >
            <option value="recent">Recently opened</option>
            <option value="composer">Composer</option>
            <option value="title">Title</option>
            <option value="added">Date added</option>
          </select>
        </div>
      </div>

      {instruments.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button
            onClick={() => setInstrumentFilter(null)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              instrumentFilter === null
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            All
          </button>
          {instruments.map((inst) => (
            <button
              key={inst}
              onClick={() =>
                setInstrumentFilter(instrumentFilter === inst ? null : inst)
              }
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                instrumentFilter === inst
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {inst}
            </button>
          ))}
        </div>
      )}

      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((work) => {
          const preferred = getPreferredEdition(work);
          const hasDrive = work.editions.some((e) => Boolean(e.driveFileId));
          return (
            <div
              key={work.id}
              onClick={() => setDetailWorkId(work.id)}
              className="flex cursor-pointer flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-slate-400 hover:shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold leading-snug text-slate-900">
                    {work.title}
                  </h3>
                  <div className="flex shrink-0 items-center gap-1">
                    {hasDrive && (
                      <span
                        className="rounded-full bg-emerald-50 p-1 text-emerald-700"
                        title="Synced to Google Drive"
                      >
                        <Cloud className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {work.editions.length}{" "}
                      {work.editions.length === 1 ? "edition" : "editions"}
                    </span>
                  </div>
                </div>
                {work.composer && (
                  <p className="mt-0.5 text-sm font-medium text-slate-600">
                    {work.composer}
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                  {work.opusCatalogue && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                      {work.opusCatalogue}
                    </span>
                  )}
                  {work.key && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                      {work.key}
                    </span>
                  )}
                  {work.instrumentation && (
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">
                      {work.instrumentation}
                    </span>
                  )}
                </div>

                {work.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {work.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                {preferred && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenEdition(work, preferred);
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    title={`Quick open: ${getEditionLabel(preferred)}`}
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Quick Open
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDetailWorkId(work.id);
                  }}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Editions
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Piece Detail Modal (shows all saved editions inside the piece) */}
      {detailWork && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={closeDetailModal}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => {
              e.stopPropagation();
              if (menuState) setMenuState(null);
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold text-slate-900">
                  {detailWork.title}
                </h3>
                {detailWork.composer && (
                  <p className="text-sm font-medium text-slate-600">
                    {detailWork.composer}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
              {detailWork.opusCatalogue && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  {detailWork.opusCatalogue}
                </span>
              )}
              {detailWork.key && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  {detailWork.key}
                </span>
              )}
              {detailWork.instrumentation && (
                <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">
                  {detailWork.instrumentation}
                </span>
              )}
              {detailWork.yearOfComposition && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  {detailWork.yearOfComposition}
                </span>
              )}
              {detailWork.pieceStyle && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  {detailWork.pieceStyle}
                </span>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-slate-100 py-3">
              {detailWork.imslpPageTitle && (
                <button
                  type="button"
                  onClick={() => {
                    const pt = detailWork.imslpPageTitle!;
                    setDetailWorkId(null);
                    onAddFromImslp(pt);
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-amber-400"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Edition from IMSLP
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const id = detailWork.id;
                  setDetailWorkId(null);
                  onAddByUpload(id);
                }}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Edition
              </button>
              {detailWork.imslpUrl && (
                <a
                  href={detailWork.imslpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  IMSLP
                </a>
              )}
              <button
                type="button"
                onClick={() => startEdit(detailWork)}
                className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit Info
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuState(null);
                  setDeleteTarget({ type: "work", work: detailWork });
                }}
                className="ml-auto flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Piece
              </button>
            </div>

            <div className="mt-4">
              <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                Editions ({detailWork.editions.length})
              </h4>
              <div className="space-y-2">
                {detailWork.editions.map((ed) => {
                  const isDefault = detailWork.defaultEditionId === ed.id;
                  return (
                  <div
                    key={ed.id}
                    className={`flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                      isDefault
                        ? "border-amber-300 bg-amber-50/40"
                        : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {(ed.section || ed.subsection || isDefault) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {(ed.section || ed.subsection) && (
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">
                              {[ed.section, ed.subsection]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          )}
                          {isDefault && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500" />
                              Default
                            </span>
                          )}
                        </div>
                      )}
                      {ed.editor && (
                        <p className="text-sm font-medium text-slate-900">
                          {ed.editor}
                        </p>
                      )}
                      {ed.publisher && (
                        <p className="text-xs text-slate-600">{ed.publisher}</p>
                      )}
                      {!ed.editor && !ed.publisher && (
                        <p className="text-sm font-medium text-slate-800">
                          {ed.description || "Uploaded Edition"}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-400">
                        {ed.description && (ed.editor || ed.publisher) && (
                          <span>{ed.description}</span>
                        )}
                        {ed.fileSize && <span>{formatMB(ed.fileSize)}</span>}
                        {ed.optimized && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            Optimized
                          </span>
                        )}
                        {ed.driveOriginalFileId && (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                            title={
                              ed.originalFileSize
                                ? `Original archived in Google Drive (${formatMB(ed.originalFileSize)})`
                                : "Original archived in Google Drive"
                            }
                          >
                            <Archive className="h-2.5 w-2.5" />
                            Original archived
                          </span>
                        )}
                        {ed.imslpFileId && <span>#{ed.imslpFileId}</span>}
                        {ed.pdfDirty ? (
                          <span className="text-amber-700">Sync pending</span>
                        ) : (
                          ed.driveFileId && (
                            <span className="text-emerald-700">
                              Drive synced
                            </span>
                          )
                        )}
                        {ed.id in cachedPdfSizes ? (
                          <span className="text-slate-500">Cached locally</span>
                        ) : ed.driveFileId ? (
                          <span className="text-sky-700">Cloud only</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {(optimizingId === ed.id || downloadingId === ed.id) && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-200/80 px-2 py-1 text-[11px] font-medium text-slate-700">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>
                            {optimizingId === ed.id
                              ? optimizeProgress || "Working..."
                              : "Downloading..."}
                          </span>
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateWork({
                            ...detailWork,
                            defaultEditionId: isDefault ? undefined : ed.id,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className={`rounded-lg p-1.5 transition ${
                          isDefault
                            ? "text-amber-500 hover:bg-amber-100"
                            : "text-slate-400 hover:bg-slate-200/70 hover:text-amber-600"
                        }`}
                        title={
                          isDefault
                            ? "Default for Quick Open (click to clear)"
                            : "Set as default for Quick Open"
                        }
                      >
                        <Star
                          className={`h-4 w-4 ${isDefault ? "fill-amber-500" : ""}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeDetailModal();
                          onOpenEdition(detailWork, ed);
                        }}
                        className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={(e) => openMenu(e, ed.id)}
                        className={`rounded-lg p-1.5 transition ${
                          menuState?.editionId === ed.id
                            ? "bg-slate-200 text-slate-900"
                            : "text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                        }`}
                        title="More actions"
                        aria-label="More actions"
                        aria-haspopup="menu"
                        aria-expanded={menuState?.editionId === ed.id}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fixed-position Edition Actions Dropdown Menu */}
      {detailWork && activeMenuEdition && menuState && (
        <div
          className="fixed inset-0 z-[60]"
          onClick={() => setMenuState(null)}
        >
          <div
            role="menu"
            style={{
              right: menuState.right,
              ...(menuState.openUp
                ? { bottom: window.innerHeight - menuState.top }
                : { top: menuState.top }),
            }}
            onClick={(e) => e.stopPropagation()}
            className="fixed w-64 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl"
          >
            {!activeMenuEdition.optimized && (
              <button
                type="button"
                role="menuitem"
                disabled={optimizingId !== null}
                onClick={() => {
                  const ed = activeMenuEdition;
                  setMenuState(null);
                  setOptimizeTarget({ work: detailWork, edition: ed });
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Zap className="h-4 w-4 shrink-0 text-amber-500" />
                <span>Optimize PDF…</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              disabled={downloadingId !== null}
              onClick={() => {
                const ed = activeMenuEdition;
                setMenuState(null);
                void triggerDownload(detailWork, ed, "reading");
              }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4 shrink-0 text-slate-500" />
              <span>Download PDF</span>
            </button>
            {activeMenuEdition.driveOriginalFileId && (
              <button
                type="button"
                role="menuitem"
                disabled={downloadingId !== null}
                onClick={() => {
                  const ed = activeMenuEdition;
                  setMenuState(null);
                  void triggerDownload(detailWork, ed, "original");
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Archive className="h-4 w-4 shrink-0 text-indigo-500" />
                <span className="flex-1 truncate">
                  Download Original Archive
                  {activeMenuEdition.originalFileSize
                    ? ` (${formatMB(activeMenuEdition.originalFileSize)})`
                    : ""}
                </span>
                {!driveConnected && (
                  <span className="shrink-0 text-[10px] text-amber-700">
                    Connect Drive
                  </span>
                )}
              </button>
            )}
            {activeMenuEdition.driveFileId &&
              !activeMenuEdition.pdfDirty &&
              activeMenuEdition.id in cachedPdfSizes && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const edId = activeMenuEdition.id;
                    setMenuState(null);
                    void onEvictLocalPdf(edId);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <HardDrive className="h-4 w-4 shrink-0 text-slate-500" />
                  <span>Remove Local Copy</span>
                </button>
              )}
            <div className="my-1 border-t border-slate-100" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const ed = activeMenuEdition;
                setMenuState(null);
                setDeleteTarget({
                  type: "edition",
                  work: detailWork,
                  edition: ed,
                });
              }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>Delete Edition…</span>
            </button>
          </div>
        </div>
      )}

      {/* Optimize Edition Confirmation Modal */}
      {optimizeTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => {
            if (optimizingId === null) setOptimizeTarget(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="rounded-xl bg-amber-100 p-2 text-amber-700">
                  <Zap className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    Optimize PDF
                  </h3>
                  <p className="text-xs text-slate-500">
                    {getEditionLabel(optimizeTarget.edition)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={optimizingId !== null}
                onClick={() => setOptimizeTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 text-sm text-slate-600">
              Preserves vector pages untouched and automatically encodes scanned
              B&amp;W pages as sharp 300 DPI 1-bit images (color/shaded pages as
              200 DPI JPEG) for fast page turns and a smaller file size
              {optimizeTarget.edition.fileSize
                ? ` (currently ${formatMB(optimizeTarget.edition.fileSize)})`
                : ""}
              . All existing annotations remain aligned.
            </p>

            {optimizingId !== null ? (
              <div className="mt-5 flex items-center justify-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm font-medium text-amber-900">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{optimizeProgress || "Optimizing..."}</span>
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={convertToBw}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setConvertToBw(next);
                      setBoolPref(PREF_OPTIMIZE_BW, next);
                    }}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span>
                    <span className="block font-medium text-slate-900">
                      Convert all pages to black &amp; white
                    </span>
                    <span className="mt-0.5 block text-slate-500">
                      Uses adaptive Otsu thresholding at 300 DPI for the
                      smallest file size on yellowed or scanned pages.
                    </span>
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!driveConnected}
                  onClick={() => void runOptimize(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                >
                  <Archive className="h-4 w-4" />
                  <span>Optimize &amp; Archive Original to Drive</span>
                </button>
                {!driveConnected && (
                  <p className="text-center text-xs text-amber-700">
                    Connect Google Drive to archive the original PDF before
                    optimizing.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void runOptimize(false)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Zap className="h-4 w-4 text-amber-500" />
                  <span>Optimize &amp; Replace (no archive)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOptimizeTarget(null)}
                  className="w-full rounded-xl px-4 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget &&
        (() => {
          const isWork = deleteTarget.type === "work";
          const targetEditions = isWork
            ? deleteTarget.work.editions
            : [deleteTarget.edition];
          const archivedCount = targetEditions.filter((e) =>
            Boolean(e.driveOriginalFileId)
          ).length;
          const hasDriveFiles = targetEditions.some((e) =>
            Boolean(e.driveFileId || e.driveOriginalFileId || e.driveAnnotationFileId)
          );
          const isLastEdition =
            !isWork && deleteTarget.work.editions.length <= 1;

          return (
            <div
              className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4"
              onClick={() => setDeleteTarget(null)}
            >
              <div
                className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start gap-3">
                  <div className="rounded-xl bg-red-100 p-2 text-red-600">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold text-slate-900">
                      {isWork ? "Delete Piece?" : "Delete Edition?"}
                    </h3>
                    <p className="mt-0.5 text-sm text-slate-600">
                      {isWork
                        ? `"${deleteTarget.work.title}"`
                        : `${getEditionLabel(deleteTarget.edition)} — "${deleteTarget.work.title}"`}
                    </p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">
                    This will permanently delete:
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-4">
                    {isWork ? (
                      <>
                        <li>
                          All {deleteTarget.work.editions.length}{" "}
                          {deleteTarget.work.editions.length === 1
                            ? "edition PDF"
                            : "edition PDFs"}{" "}
                          (local cache &amp; Google Drive)
                        </li>
                        <li>All annotations across these editions</li>
                        {archivedCount > 0 && (
                          <li>
                            {archivedCount} archived original{" "}
                            {archivedCount === 1 ? "PDF" : "PDFs"} in Google
                            Drive
                          </li>
                        )}
                      </>
                    ) : (
                      <>
                        <li>
                          Reading PDF (local cache
                          {deleteTarget.edition.driveFileId
                            ? " & Google Drive"
                            : ""}
                          )
                        </li>
                        <li>
                          All annotations for this edition (local
                          {deleteTarget.edition.driveAnnotationFileId
                            ? " & Google Drive"
                            : ""}
                          )
                        </li>
                        {deleteTarget.edition.driveOriginalFileId && (
                          <li>
                            Archived original PDF in Google Drive
                            {deleteTarget.edition.originalFileSize
                              ? ` (${formatMB(deleteTarget.edition.originalFileSize)})`
                              : ""}
                          </li>
                        )}
                        {isLastEdition && (
                          <li className="font-medium text-slate-900">
                            The piece entry itself (this is the last edition)
                          </li>
                        )}
                      </>
                    )}
                  </ul>
                </div>

                {!driveConnected && hasDriveFiles && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                    <span>
                      Google Drive is disconnected. Cloud copies in Drive will
                      not be deleted right now—reconnect Drive first to delete
                      everything.
                    </span>
                  </div>
                )}

                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
                  >
                    Delete Permanently
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Edit Piece Metadata Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={saveEdit}
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                Edit Piece Metadata
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-600">Title</span>
                <input
                  required
                  value={editing.title}
                  onChange={(e) =>
                    setEditing({ ...editing, title: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">
                  Composer
                </span>
                <input
                  value={editing.composer || ""}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      composer: e.target.value || null,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">
                  Opus / Catalogue
                </span>
                <input
                  value={editing.opusCatalogue || ""}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      opusCatalogue: e.target.value || null,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Key</span>
                <input
                  value={editing.key || ""}
                  onChange={(e) =>
                    setEditing({ ...editing, key: e.target.value || null })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">
                  Instrumentation
                </span>
                <input
                  value={editing.instrumentation || ""}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      instrumentation: e.target.value || null,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-600">
                  Tags (comma-separated)
                </span>
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="recital, romantic, sight-reading"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

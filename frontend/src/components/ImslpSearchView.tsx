import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  Paperclip,
  Search,
  X,
} from "lucide-react";
import type { SaveEditionMetadata, SaveWorkMetadata } from "../App";
import {
  getBoolPref,
  PREF_ARCHIVE_ORIGINAL,
  PREF_OPTIMIZE_BW,
  setBoolPref,
} from "../lib/format";
import { getImslpWork, searchImslp } from "../lib/imslpApi";
import { optimizePdf } from "../lib/pdfOptimizer";
import type {
  EditionFile,
  EditionGroup,
  EditionItem,
  SearchResult,
  WorkDetailsResponse,
  WorkItem,
} from "../types";

interface ImslpSearchViewProps {
  initialPageTitle?: string | null;
  savedFileIds: Set<string>;
  driveConnected: boolean;
  onSaveEdition: (
    workMeta: SaveWorkMetadata,
    editionMeta: SaveEditionMetadata,
    pdfBuffer: ArrayBuffer,
    targetWorkId?: string | null,
    originalBuffer?: ArrayBuffer | null
  ) => Promise<{ work: WorkItem; edition: EditionItem }>;
  onOpenEdition: (work: WorkItem, edition: EditionItem) => void;
}

interface SectionGroup {
  section: string;
  totalEditions: number;
  subsections: { name: string | null; editions: EditionGroup[] }[];
}

export function ImslpSearchView({
  initialPageTitle,
  savedFileIds,
  driveConnected,
  onSaveEdition,
  onOpenEdition,
}: ImslpSearchViewProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedWork, setSelectedWork] = useState<WorkDetailsResponse | null>(
    null
  );
  const [loadingWork, setLoadingWork] = useState(false);

  // Collapsible sections & subsections
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    new Set()
  );
  const [expandedSubsections, setExpandedSubsections] = useState<Set<string>>(
    new Set()
  );

  // Edition detail popup modal
  const [activeEdition, setActiveEdition] = useState<EditionGroup | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [savingFileId, setSavingFileId] = useState<string | null>(null);
  const [saveProgress, setSaveProgress] = useState<string>("");
  const [optimizeOnImport, setOptimizeOnImport] = useState(true);
  const [convertToBw, setConvertToBw] = useState(() =>
    getBoolPref(PREF_OPTIMIZE_BW)
  );
  const [archiveOriginal, setArchiveOriginal] = useState(() =>
    getBoolPref(PREF_ARCHIVE_ORIGINAL)
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [savedRefs, setSavedRefs] = useState<
    Record<string, { work: WorkItem; edition: EditionItem; keptVector?: boolean }>
  >({});

  const loadWorkByPage = useCallback(async (pageTitle: string) => {
    setError(null);
    setLoadingWork(true);
    try {
      const details = await getImslpWork(pageTitle);
      setSelectedWork(details);
      const sectionSet = new Set(details.editions.map((e) => e.section));
      // Start with everything collapsed unless there is only one section
      if (sectionSet.size === 1) {
        setExpandedSections(new Set(sectionSet));
        // If that single section has only one subsection, open it too
        const subs = new Set(
          details.editions.map(
            (e) => `${e.section}::${e.subsection ?? ""}`
          )
        );
        setExpandedSubsections(subs.size === 1 ? subs : new Set());
      } else {
        setExpandedSections(new Set());
        setExpandedSubsections(new Set());
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load work details."
      );
    } finally {
      setLoadingWork(false);
    }
  }, []);

  useEffect(() => {
    if (initialPageTitle) {
      void loadWorkByPage(initialPageTitle);
    }
  }, [initialPageTitle, loadWorkByPage]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setError(null);
    setSearching(true);
    setSelectedWork(null);
    try {
      const data = await searchImslp(q, 20);
      setResults(data.results);
      setSearched(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not reach the IMSLP backend. Is FastAPI running on port 8000?"
      );
    } finally {
      setSearching(false);
    }
  }

  function openEditionModal(edition: EditionGroup) {
    setActiveEdition(edition);
    setThumbFailed(false);
    setModalError(null);
  }

  async function handleAttachPdf(
    edition: EditionGroup,
    fileEntry: EditionFile,
    file: File
  ) {
    if (!selectedWork) return;
    setModalError(null);
    setSavingFileId(fileEntry.file_id);
    setSaveProgress("Reading...");
    try {
      const rawBuffer = await file.arrayBuffer();
      let readingBuffer = rawBuffer;
      let didOptimize = false;
      let keptVector = false;
      if (optimizeOnImport) {
        setSaveProgress("Optimizing...");
        const optimized = await optimizePdf(
          rawBuffer,
          { convertToBw },
          (cur, total) => setSaveProgress(`Optimizing ${cur}/${total}...`)
        );
        readingBuffer = optimized.buffer;
        didOptimize = true;
        keptVector = optimized.skippedVector;
      }
      const originalToArchive =
        didOptimize && !keptVector && archiveOriginal && driveConnected
          ? rawBuffer
          : null;
      setSaveProgress(
        originalToArchive ? "Saving & archiving..." : "Saving..."
      );
      const m = selectedWork.metadata;
      const result = await onSaveEdition(
        {
          title: m.title,
          composer: m.composer,
          opusCatalogue: m.opus_catalogue,
          key: m.key,
          movements: m.movements,
          yearOfComposition: m.year_of_composition,
          instrumentation: m.instrumentation,
          pieceStyle: m.piece_style,
          imslpPageTitle: m.page_title,
          imslpUrl: m.imslp_url,
          tags: m.piece_style ? [m.piece_style.toLowerCase()] : [],
        },
        {
          section: edition.section,
          subsection: edition.subsection,
          description: fileEntry.description,
          editor: edition.editor,
          publisher: edition.publisher,
          imslpFileId: fileEntry.file_id,
          optimized: didOptimize || undefined,
        },
        readingBuffer,
        null,
        originalToArchive
      );
      setSavedRefs((prev) => ({
        ...prev,
        [fileEntry.file_id]: { ...result, keptVector },
      }));
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : "Failed to save PDF."
      );
    } finally {
      setSavingFileId(null);
      setSaveProgress("");
    }
  }

  const sections: SectionGroup[] = useMemo(() => {
    if (!selectedWork) return [];
    const secMap = new Map<
      string,
      Map<string | null, EditionGroup[]>
    >();
    for (const ed of selectedWork.editions) {
      let subMap = secMap.get(ed.section);
      if (!subMap) {
        subMap = new Map();
        secMap.set(ed.section, subMap);
      }
      const list = subMap.get(ed.subsection) ?? [];
      list.push(ed);
      subMap.set(ed.subsection, list);
    }
    return Array.from(secMap.entries()).map(([section, subMap]) => {
      const subsections = Array.from(subMap.entries()).map(
        ([name, editions]) => ({ name, editions })
      );
      const totalEditions = subsections.reduce(
        (sum, s) => sum + s.editions.length,
        0
      );
      return { section, totalEditions, subsections };
    });
  }, [selectedWork]);

  function toggleSection(section: string) {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
  }

  function toggleSubsection(key: string) {
    setExpandedSubsections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function isEditionSaved(ed: EditionGroup): boolean {
    return ed.files.some(
      (f) => savedFileIds.has(f.file_id) || Boolean(savedRefs[f.file_id])
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-5">
        <h2 className="text-xl font-bold text-slate-900">Search IMSLP</h2>
        <p className="mt-1 text-sm text-slate-600">
          Pick a work, expand a section, and click any edition to preview its
          cover, download from IMSLP, and attach the PDF.
        </p>
      </div>

      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Beethoven Violin Concerto, Chopin Ballade, Bach Goldberg..."
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {searching ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}
          Search
        </button>
      </form>

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loadingWork && (
        <div className="mt-8 flex items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin" />
          Loading metadata &amp; editions from IMSLP...
        </div>
      )}

      {!loadingWork && selectedWork && (
        <div className="mt-6">
          {results.length > 0 && (
            <button
              onClick={() => setSelectedWork(null)}
              className="mb-4 flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to search results
            </button>
          )}

          {/* Work Metadata Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold text-slate-900">
                  {selectedWork.metadata.title}
                </h3>
                {selectedWork.metadata.composer && (
                  <p className="text-sm font-medium text-slate-600">
                    {selectedWork.metadata.composer}
                  </p>
                )}
              </div>
              <a
                href={selectedWork.metadata.imslp_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                View on IMSLP
              </a>
            </div>

            <dl className="mt-4 grid gap-x-6 gap-y-2 border-t border-slate-100 pt-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
              {[
                ["Opus / Cat.", selectedWork.metadata.opus_catalogue],
                ["Key", selectedWork.metadata.key],
                ["Instrumentation", selectedWork.metadata.instrumentation],
                ["Year", selectedWork.metadata.year_of_composition],
                ["First Publication", selectedWork.metadata.first_publication],
                ["Style", selectedWork.metadata.piece_style],
                ["Movements", selectedWork.metadata.movements],
              ]
                .filter(([, val]) => val)
                .map(([label, val]) => (
                  <div key={label as string}>
                    <dt className="font-medium text-slate-400">{label}</dt>
                    <dd className="text-slate-800">{val}</dd>
                  </div>
                ))}
            </dl>
          </div>

          {/* Collapsible Sections & Subsections */}
          <div className="mt-5 space-y-3">
            {sections.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                No sheet music PDF editions were found on this IMSLP page.
              </p>
            ) : (
              sections.map((sec) => {
                const isSecOpen = expandedSections.has(sec.section);
                const hasNamedSubsections = sec.subsections.some(
                  (s) => s.name !== null
                );

                return (
                  <div
                    key={sec.section}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection(sec.section)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-2">
                        {isSecOpen ? (
                          <ChevronDown className="h-4 w-4 text-slate-500" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-500" />
                        )}
                        <span className="font-semibold text-slate-900">
                          {sec.section}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                          {sec.totalEditions}
                        </span>
                      </div>
                    </button>

                    {isSecOpen && (
                      <div className="border-t border-slate-100 bg-slate-50/60 p-3 space-y-3">
                        {sec.subsections.map((sub) => {
                          const subKey = `${sec.section}::${sub.name ?? ""}`;
                          const renderRows = () => (
                            <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
                              {sub.editions.map((ed) => {
                                const saved = isEditionSaved(ed);
                                const fallbackLabel =
                                  !ed.editor && !ed.publisher
                                    ? ed.files[0]?.description ||
                                      `Edition #${ed.edition_id}`
                                    : null;
                                return (
                                  <button
                                    key={ed.edition_id}
                                    type="button"
                                    onClick={() => openEditionModal(ed)}
                                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-amber-50/60"
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      {ed.editor && (
                                        <p className="truncate text-sm font-medium text-slate-900">
                                          {ed.editor}
                                        </p>
                                      )}
                                      {ed.publisher && (
                                        <p className="truncate text-xs text-slate-600">
                                          {ed.publisher}
                                        </p>
                                      )}
                                      {fallbackLabel && (
                                        <p className="truncate text-sm text-slate-700">
                                          {fallbackLabel}
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {ed.files.length > 1 && (
                                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                          {ed.files.length} files
                                        </span>
                                      )}
                                      {saved && (
                                        <span
                                          className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                                          title="Saved in your library"
                                        >
                                          <CheckCircle2 className="h-3 w-3" />
                                          Saved
                                        </span>
                                      )}
                                      <ChevronRight className="h-4 w-4 text-slate-300" />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          );

                          if (!hasNamedSubsections || !sub.name) {
                            return <div key={subKey}>{renderRows()}</div>;
                          }

                          const isSubOpen =
                            sec.subsections.length === 1 ||
                            expandedSubsections.has(subKey);

                          return (
                            <div key={subKey} className="space-y-1.5">
                              <button
                                type="button"
                                onClick={() => toggleSubsection(subKey)}
                                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-bold uppercase tracking-wide text-slate-600 hover:bg-slate-200/60"
                              >
                                {isSubOpen ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                                <span>{sub.name}</span>
                                <span className="font-normal text-slate-400">
                                  ({sub.editions.length})
                                </span>
                              </button>
                              {isSubOpen && renderRows()}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {!loadingWork && !selectedWork && results.length > 0 && (
        <div className="mt-5 space-y-2">
          {results.map((r) => (
            <button
              key={r.page_title}
              onClick={() => void loadWorkByPage(r.page_title)}
              className="flex w-full items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left transition hover:border-slate-400 hover:bg-slate-50"
            >
              <div className="min-w-0">
                <p className="font-medium text-slate-900">{r.title}</p>
                {r.composer && (
                  <p className="text-sm text-slate-600">{r.composer}</p>
                )}
              </div>
              <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                Select
              </span>
            </button>
          ))}
        </div>
      )}

      {!loadingWork &&
        !selectedWork &&
        searched &&
        !searching &&
        results.length === 0 &&
        !error && (
          <p className="mt-8 text-center text-sm text-slate-500">
            No matching works found on IMSLP. Try a shorter search term.
          </p>
        )}

      {/* Edition Detail Popup Modal */}
      {activeEdition && selectedWork && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setActiveEdition(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                  {[activeEdition.section, activeEdition.subsection]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <h3 className="mt-0.5 text-lg font-bold text-slate-900">
                  {selectedWork.metadata.title}
                </h3>
                {selectedWork.metadata.composer && (
                  <p className="text-sm text-slate-600">
                    {selectedWork.metadata.composer}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveEdition(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-5 border-t border-slate-100 pt-4 sm:flex-row">
              {activeEdition.thumbnail_url && !thumbFailed && (
                <div className="shrink-0 sm:w-44">
                  <img
                    src={activeEdition.thumbnail_url}
                    alt="First page preview"
                    onError={() => setThumbFailed(true)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 object-contain shadow-xs"
                  />
                </div>
              )}

              <dl className="flex-1 space-y-2.5 text-sm">
                {activeEdition.editor && (
                  <div>
                    <dt className="text-xs font-semibold text-slate-400">
                      Editor
                    </dt>
                    <dd className="text-slate-900">{activeEdition.editor}</dd>
                  </div>
                )}
                {activeEdition.publisher && (
                  <div>
                    <dt className="text-xs font-semibold text-slate-400">
                      Publisher Info
                    </dt>
                    <dd className="text-slate-900">
                      {activeEdition.publisher}
                    </dd>
                  </div>
                )}
                {activeEdition.copyright && (
                  <div>
                    <dt className="text-xs font-semibold text-slate-400">
                      Copyright
                    </dt>
                    <dd className="text-slate-700">
                      {activeEdition.copyright}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="space-y-1.5 text-xs font-semibold text-slate-400">
                    <span>Files ({activeEdition.files.length})</span>
                    <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-normal text-slate-600">
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={optimizeOnImport}
                          onChange={(e) =>
                            setOptimizeOnImport(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        <span>Optimize PDF for fast reading</span>
                      </label>
                      {optimizeOnImport && (
                        <>
                          <label className="ml-5 flex cursor-pointer items-center gap-1.5 text-slate-600">
                            <input
                              type="checkbox"
                              checked={convertToBw}
                              onChange={(e) => {
                                const next = e.target.checked;
                                setConvertToBw(next);
                                setBoolPref(PREF_OPTIMIZE_BW, next);
                              }}
                              className="accent-amber-500"
                            />
                            <span>
                              Convert all pages to black &amp; white (smallest
                              file, best for scans)
                            </span>
                          </label>
                          <label
                            className={`ml-5 flex items-center gap-1.5 ${
                              driveConnected
                                ? "cursor-pointer text-slate-600"
                                : "cursor-not-allowed text-slate-400"
                            }`}
                          >
                            <input
                              type="checkbox"
                              disabled={!driveConnected}
                              checked={archiveOriginal && driveConnected}
                              onChange={(e) => {
                                const next = e.target.checked;
                                setArchiveOriginal(next);
                                setBoolPref(PREF_ARCHIVE_ORIGINAL, next);
                              }}
                              className="accent-indigo-600"
                            />
                            <span>
                              Also archive original PDF to Google Drive
                              {!driveConnected && " (connect Drive)"}
                            </span>
                          </label>
                        </>
                      )}
                    </div>
                  </dt>
                  <dd className="mt-1.5 space-y-2.5">
                    {activeEdition.files.map((fileEntry) => {
                      const savedRef = savedRefs[fileEntry.file_id];
                      const alreadyInLibrary = savedFileIds.has(
                        fileEntry.file_id
                      );
                      const isSaving = savingFileId === fileEntry.file_id;
                      return (
                        <div
                          key={fileEntry.file_id}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            const f = e.dataTransfer.files[0];
                            if (f) {
                              void handleAttachPdf(activeEdition, fileEntry, f);
                            }
                          }}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-3"
                        >
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-900">
                              {fileEntry.description}
                            </span>
                            <span className="text-slate-400">
                              #{fileEntry.file_id}
                            </span>
                            {fileEntry.pages && (
                              <span className="rounded bg-white px-1.5 py-0.5 text-slate-600">
                                {fileEntry.pages}
                              </span>
                            )}
                            {fileEntry.file_size && (
                              <span className="rounded bg-white px-1.5 py-0.5 text-slate-600">
                                {fileEntry.file_size}
                              </span>
                            )}
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-2">
                            {savedRef ? (
                              <>
                                <span className="flex items-center gap-1 text-xs font-medium text-emerald-700">
                                  <CheckCircle2 className="h-4 w-4" />
                                  Saved to library
                                  {savedRef.keptVector && (
                                    <span className="font-normal text-emerald-600">
                                      (vector PDF kept untouched)
                                    </span>
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveEdition(null);
                                    onOpenEdition(
                                      savedRef.work,
                                      savedRef.edition
                                    );
                                  }}
                                  className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                                >
                                  <BookOpen className="h-3.5 w-3.5" />
                                  Open in Reader
                                </button>
                              </>
                            ) : (
                              <>
                                <a
                                  href={fileEntry.imslp_download_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  1. Open IMSLP Download
                                </a>
                                <label
                                  className={`flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-amber-400 ${
                                    isSaving ? "opacity-60" : ""
                                  }`}
                                >
                                  {isSaving ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Paperclip className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {isSaving
                                      ? saveProgress || "Saving..."
                                      : alreadyInLibrary
                                        ? "2. Attach Another Copy"
                                        : "2. Attach PDF (or drop here)"}
                                  </span>
                                  <input
                                    type="file"
                                    accept="application/pdf,.pdf"
                                    disabled={isSaving}
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) {
                                        void handleAttachPdf(
                                          activeEdition,
                                          fileEntry,
                                          f
                                        );
                                      }
                                      e.target.value = "";
                                    }}
                                  />
                                </label>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </dd>
                </div>
              </dl>
            </div>

            {modalError && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {modalError}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

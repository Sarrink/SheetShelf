import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import type { SaveEditionMetadata, SaveWorkMetadata } from "../App";
import {
  formatMB,
  getBoolPref,
  PREF_ARCHIVE_ORIGINAL,
  PREF_OPTIMIZE_BW,
  setBoolPref,
} from "../lib/format";
import { getImslpWork, searchImslp } from "../lib/imslpApi";
import { optimizePdf } from "../lib/pdfOptimizer";
import type { EditionItem, SearchResult, WorkItem } from "../types";

interface UploadViewProps {
  works: WorkItem[];
  initialTargetWorkId?: string | null;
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

export function UploadView({
  works,
  initialTargetWorkId,
  driveConnected,
  onSaveEdition,
  onOpenEdition,
}: UploadViewProps) {
  const [targetWorkId, setTargetWorkId] = useState<string>(
    initialTargetWorkId || ""
  );

  // IMSLP metadata lookup
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupResults, setLookupResults] = useState<SearchResult[]>([]);
  const [lookingUp, setLookingUp] = useState(false);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [composer, setComposer] = useState("");
  const [opusCatalogue, setOpusCatalogue] = useState("");
  const [keySig, setKeySig] = useState("");
  const [instrumentation, setInstrumentation] = useState("");
  const [yearOfComposition, setYearOfComposition] = useState("");
  const [pieceStyle, setPieceStyle] = useState("");
  const [movements, setMovements] = useState("");
  const [imslpPageTitle, setImslpPageTitle] = useState<string | null>(null);
  const [imslpUrl, setImslpUrl] = useState<string | null>(null);
  const [tags, setTags] = useState("");

  // Edition-specific fields
  const [section, setSection] = useState("");
  const [subsection, setSubsection] = useState("");
  const [editor, setEditor] = useState("");
  const [publisher, setPublisher] = useState("");
  const [description, setDescription] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveLabel, setSaveLabel] = useState("");
  const [optimizeOnImport, setOptimizeOnImport] = useState(true);
  const [convertToBw, setConvertToBw] = useState(() =>
    getBoolPref(PREF_OPTIMIZE_BW)
  );
  const [archiveOriginal, setArchiveOriginal] = useState(() =>
    getBoolPref(PREF_ARCHIVE_ORIGINAL)
  );
  const [error, setError] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<{
    work: WorkItem;
    edition: EditionItem;
    keptVector?: boolean;
  } | null>(null);

  const selectedExistingWork = works.find((w) => w.id === targetWorkId) ?? null;

  async function handleImslpLookup(e: React.FormEvent) {
    e.preventDefault();
    const q = lookupQuery.trim();
    if (!q) return;
    setLookupError(null);
    setLookingUp(true);
    try {
      const data = await searchImslp(q, 8);
      setLookupResults(data.results);
      if (data.results.length === 0) {
        setLookupError("No matching works found on IMSLP.");
      }
    } catch (err) {
      setLookupError(
        err instanceof Error
          ? err.message
          : "Could not reach IMSLP search backend."
      );
    } finally {
      setLookingUp(false);
    }
  }

  async function applyImslpWork(result: SearchResult) {
    setLookupError(null);
    setLoadingMeta(true);
    try {
      const details = await getImslpWork(result.page_title);
      const m = details.metadata;
      setTitle(m.title);
      setComposer(m.composer || "");
      setOpusCatalogue(m.opus_catalogue || "");
      setKeySig(m.key || "");
      setInstrumentation(m.instrumentation || "");
      setYearOfComposition(m.year_of_composition || "");
      setPieceStyle(m.piece_style || "");
      setMovements(m.movements || "");
      setImslpPageTitle(m.page_title);
      setImslpUrl(m.imslp_url);
      if (m.piece_style && !tags) {
        setTags(m.piece_style.toLowerCase());
      }
      setLookupResults([]);
      // If a matching piece already exists in the library, offer/select it automatically
      const existing = works.find(
        (w) =>
          w.imslpPageTitle &&
          w.imslpPageTitle.toLowerCase() === m.page_title.toLowerCase()
      );
      if (existing) {
        setTargetWorkId(existing.id);
      }
    } catch (err) {
      setLookupError(
        err instanceof Error ? err.message : "Failed to fetch IMSLP metadata."
      );
    } finally {
      setLoadingMeta(false);
    }
  }

  function handleFile(next: File) {
    setFile(next);
    setSavedResult(null);
    setError(null);
    if (!title && !selectedExistingWork) {
      setTitle(next.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Please select a PDF file.");
      return;
    }
    setSaving(true);
    setSaveLabel("Reading...");
    setError(null);
    try {
      const rawBuffer = await file.arrayBuffer();
      let readingBuffer = rawBuffer;
      let didOptimize = false;
      let keptVector = false;
      if (optimizeOnImport) {
        setSaveLabel("Optimizing PDF...");
        const optimized = await optimizePdf(
          rawBuffer,
          { convertToBw },
          (cur, total) => setSaveLabel(`Optimizing page ${cur} of ${total}...`)
        );
        readingBuffer = optimized.buffer;
        didOptimize = true;
        keptVector = optimized.skippedVector;
      }
      const originalToArchive =
        didOptimize && !keptVector && archiveOriginal && driveConnected
          ? rawBuffer
          : null;
      setSaveLabel(
        originalToArchive ? "Saving & archiving original..." : "Saving..."
      );
      const workMeta: SaveWorkMetadata = selectedExistingWork
        ? {
            title: selectedExistingWork.title,
            composer: selectedExistingWork.composer,
            opusCatalogue: selectedExistingWork.opusCatalogue,
            key: selectedExistingWork.key,
            movements: selectedExistingWork.movements,
            yearOfComposition: selectedExistingWork.yearOfComposition,
            instrumentation: selectedExistingWork.instrumentation,
            pieceStyle: selectedExistingWork.pieceStyle,
            imslpPageTitle: selectedExistingWork.imslpPageTitle,
            imslpUrl: selectedExistingWork.imslpUrl,
            tags: selectedExistingWork.tags,
          }
        : {
            title: title.trim() || file.name,
            composer: composer.trim() || null,
            opusCatalogue: opusCatalogue.trim() || null,
            key: keySig.trim() || null,
            movements: movements.trim() || null,
            yearOfComposition: yearOfComposition.trim() || null,
            instrumentation: instrumentation.trim() || null,
            pieceStyle: pieceStyle.trim() || null,
            imslpPageTitle,
            imslpUrl,
            tags: tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean),
          };

      const saved = await onSaveEdition(
        workMeta,
        {
          section: section.trim() || null,
          subsection: subsection.trim() || null,
          description: description.trim() || file.name.replace(/\.pdf$/i, ""),
          editor: editor.trim() || null,
          publisher: publisher.trim() || null,
          imslpFileId: null,
          optimized: didOptimize || undefined,
        },
        readingBuffer,
        selectedExistingWork ? selectedExistingWork.id : null,
        originalToArchive
      );
      setSavedResult({ ...saved, keptVector });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save PDF.");
    } finally {
      setSaving(false);
      setSaveLabel("");
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <h2 className="text-xl font-bold text-slate-900">
        Upload Sheet Music PDF
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Upload a PDF from any source—optionally pull basic work metadata from
        IMSLP or attach it to an existing piece in your library.
      </p>

      {/* IMSLP Quick Metadata Lookup */}
      <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-800">
          <Sparkles className="h-3.5 w-3.5" />
          Auto-fill metadata from IMSLP (optional)
        </div>
        <form onSubmit={handleImslpLookup} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              placeholder="Search IMSLP to auto-fill title, composer, opus, key..."
              className="w-full rounded-xl border border-amber-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-amber-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={lookingUp || loadingMeta || !lookupQuery.trim()}
            className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {(lookingUp || loadingMeta) && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}
            Lookup
          </button>
        </form>

        {lookupError && (
          <p className="mt-2 text-xs text-red-700">{lookupError}</p>
        )}

        {lookupResults.length > 0 && (
          <div className="mt-2.5 max-h-56 divide-y divide-amber-100 overflow-y-auto rounded-xl border border-amber-200 bg-white">
            {lookupResults.map((r) => (
              <button
                key={r.page_title}
                type="button"
                onClick={() => void applyImslpWork(r)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-amber-50"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">
                    {r.title}
                  </p>
                  {r.composer && (
                    <p className="truncate text-xs text-slate-500">
                      {r.composer}
                    </p>
                  )}
                </div>
                <span className="shrink-0 text-xs font-medium text-amber-700">
                  Fill
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-4 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) handleFile(f);
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center transition hover:border-slate-400 hover:bg-slate-100"
        >
          <Upload className="h-7 w-7 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-700">
            {file ? file.name : "Drop a PDF here or click to browse"}
          </p>
          {file && (
            <p className="mt-0.5 text-xs text-slate-500">
              {formatMB(file.size)}
            </p>
          )}
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
          />
        </label>

        {works.length > 0 && (
          <label className="block">
            <span className="text-xs font-medium text-slate-600">
              Save into
            </span>
            <select
              value={targetWorkId}
              onChange={(e) => setTargetWorkId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">+ Create a new piece</option>
              {works.map((w) => (
                <option key={w.id} value={w.id}>
                  Add edition to: {w.title}
                  {w.composer ? ` (${w.composer})` : ""}
                </option>
              ))}
            </select>
          </label>
        )}

        {!selectedExistingWork && (
          <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400 sm:col-span-2">
              Piece Metadata
            </p>
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                Title *
              </span>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Nocturne in C-sharp minor"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">
                Composer
              </span>
              <input
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder="e.g. Chopin, Frédéric"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">
                Opus / Catalogue
              </span>
              <input
                value={opusCatalogue}
                onChange={(e) => setOpusCatalogue(e.target.value)}
                placeholder="e.g. Op. posth."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Key</span>
              <input
                value={keySig}
                onChange={(e) => setKeySig(e.target.value)}
                placeholder="e.g. C# minor"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">
                Instrumentation
              </span>
              <input
                value={instrumentation}
                onChange={(e) => setInstrumentation(e.target.value)}
                placeholder="e.g. piano"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">
                Tags (comma-separated)
              </span>
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="practice, audition, duet"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
        )}

        <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-400 sm:col-span-2">
            Edition Details (optional)
          </p>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Editor</span>
            <input
              value={editor}
              onChange={(e) => setEditor(e.target.value)}
              placeholder="e.g. Urtext / Joachim"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">
              Publisher Info
            </span>
            <input
              value={publisher}
              onChange={(e) => setPublisher(e.target.value)}
              placeholder="e.g. G. Henle Verlag"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Section</span>
            <input
              value={section}
              onChange={(e) => setSection(e.target.value)}
              placeholder="e.g. Parts, Full Scores"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">
              Part / Subsection
            </span>
            <input
              value={subsection}
              onChange={(e) => setSubsection(e.target.value)}
              placeholder="e.g. Violin Solo"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-medium text-slate-600">
              Description
            </span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Complete Part (annotated scan)"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        {savedResult && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            <span className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-4 w-4" />
              Saved under "{savedResult.work.title}"!
              {savedResult.keptVector && (
                <span className="font-normal text-emerald-700">
                  (vector PDF kept untouched)
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() =>
                onOpenEdition(savedResult.work, savedResult.edition)
              }
              className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800"
            >
              Open in Reader
            </button>
          </div>
        )}

        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={optimizeOnImport}
              onChange={(e) => setOptimizeOnImport(e.target.checked)}
              className="accent-amber-500"
            />
            <span>Optimize PDF for fast reading</span>
          </label>
          {optimizeOnImport && (
            <>
              <label className="ml-5 flex cursor-pointer items-center gap-2 text-slate-600">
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
                  Convert all pages to black &amp; white (smallest file, best
                  for scans)
                </span>
              </label>
              <label
                className={`ml-5 flex items-center gap-2 ${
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

        <button
          type="submit"
          disabled={saving || !file}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? saveLabel || "Saving..." : "Save Edition to Library"}
        </button>
      </form>
    </div>
  );
}

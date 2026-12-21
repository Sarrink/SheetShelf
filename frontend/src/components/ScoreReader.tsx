import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Highlighter,
  Layers,
  Loader2,
  Maximize2,
  MoveHorizontal,
  MoveVertical,
  Pen,
  Plus,
  RectangleVertical,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { exportAnnotatedPdf } from "../lib/pdfExport";
import type {
  AnnotationTool,
  EditionItem,
  InkStroke,
  PageAnnotations,
  ScoreAnnotations,
  TextNote,
  WorkItem,
} from "../types";
import { AnnotationLayer } from "./AnnotationLayer";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ScoreReaderProps {
  work: WorkItem;
  edition: EditionItem;
  pdfBuffer: ArrayBuffer;
  initialAnnotations: ScoreAnnotations;
  onSaveAnnotations: (annotations: ScoreAnnotations) => Promise<void>;
  onClose: () => void;
}

const PEN_COLORS = ["#111827", "#dc2626", "#2563eb", "#16a34a", "#f59e0b"];
const HIGHLIGHT_COLORS = ["#facc15", "#86efac", "#93c5fd", "#fca5a5"];

interface RenderedPageProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  pageAnnotations: PageAnnotations;
  visibleLayerIds: Set<string>;
  activeLayerId: string;
  tool: AnnotationTool;
  color: string;
  strokeSize: number;
  palmRejection: boolean;
  onAddStroke: (pageNumber: number, stroke: InkStroke) => void;
  onRemoveStroke: (pageNumber: number, strokeId: string) => void;
  onAddNote: (pageNumber: number, note: TextNote) => void;
  onUpdateNote: (pageNumber: number, noteId: string, text: string) => void;
  onRemoveNote: (pageNumber: number, noteId: string) => void;
}

function PdfPageView({
  pdfDoc,
  pageNumber,
  scale,
  pageAnnotations,
  visibleLayerIds,
  activeLayerId,
  tool,
  color,
  strokeSize,
  palmRejection,
  onAddStroke,
  onRemoveStroke,
  onAddNote,
  onUpdateNote,
  onRemoveNote,
}: RenderedPageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null
  );

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    (async () => {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      setSize({
        width: Math.floor(viewport.width),
        height: Math.floor(viewport.height),
      });

      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
      } catch {
        // Render cancelled when turning pages or zooming rapidly
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div className="relative shrink-0 overflow-hidden rounded-lg bg-white shadow-md">
      <canvas ref={canvasRef} className="block" />
      {size && (
        <AnnotationLayer
          width={size.width}
          height={size.height}
          pageAnnotations={pageAnnotations}
          visibleLayerIds={visibleLayerIds}
          activeLayerId={activeLayerId}
          tool={tool}
          color={color}
          strokeSize={strokeSize}
          palmRejection={palmRejection}
          onAddStroke={(s) => onAddStroke(pageNumber, s)}
          onRemoveStroke={(id) => onRemoveStroke(pageNumber, id)}
          onAddNote={(n) => onAddNote(pageNumber, n)}
          onUpdateNote={(id, text) => onUpdateNote(pageNumber, id, text)}
          onRemoveNote={(id) => onRemoveNote(pageNumber, id)}
        />
      )}
    </div>
  );
}

export function ScoreReader({
  work,
  edition,
  pdfBuffer,
  initialAnnotations,
  onSaveAnnotations,
  onClose,
}: ScoreReaderProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [twoPage, setTwoPage] = useState(false);
  const [separateCover, setSeparateCover] = useState(true);
  const [fitMode, setFitMode] = useState<"page" | "width" | "height" | "custom">("page");
  const [customScale, setCustomScale] = useState(1);
  const [pageSize, setPageSize] = useState<{ width: number; height: number } | null>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: typeof window !== "undefined" ? window.innerWidth : 1024,
    height: typeof window !== "undefined" ? window.innerHeight - 120 : 720,
  });
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [tool, setTool] = useState<AnnotationTool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0]);
  const [strokeSize, setStrokeSize] = useState(0.0028);
  const [palmRejection, setPalmRejection] = useState(true);

  const [annotations, setAnnotations] =
    useState<ScoreAnnotations>(initialAnnotations);
  const [history, setHistory] = useState<ScoreAnnotations[]>([]);
  const [activeLayerId, setActiveLayerId] = useState(
    initialAnnotations.layers[0]?.id || "default"
  );
  const [showLayers, setShowLayers] = useState(false);
  const [newLayerName, setNewLayerName] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty">(
    "saved"
  );
  const [exporting, setExporting] = useState(false);
  const saveTimerRef = useRef<number | null>(null);

  // Load PDF once from a sliced copy (PDF.js worker may detach the passed buffer).
  useEffect(() => {
    let cancelled = false;
    let loaded: pdfjsLib.PDFDocumentProxy | null = null;
    (async () => {
      const task = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
      loaded = await task.promise;
      if (cancelled) {
        await loaded.destroy();
        return;
      }
      setPdfDoc(loaded);
      setNumPages(loaded.numPages);
      const firstPage = await loaded.getPage(1);
      const vp = firstPage.getViewport({ scale: 1 });
      setPageSize({ width: vp.width, height: vp.height });
    })();
    return () => {
      cancelled = true;
      if (loaded) void loaded.destroy();
    };
  }, [pdfBuffer]);

  // Observe viewport container size so fit modes respond to resizes and rotation
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Debounced annotation persistence
  const scheduleSave = useCallback(
    (next: ScoreAnnotations) => {
      setSaveState("dirty");
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(async () => {
        setSaveState("saving");
        try {
          await onSaveAnnotations(next);
          setSaveState("saved");
        } catch {
          setSaveState("dirty");
        }
      }, 600);
    },
    [onSaveAnnotations]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const mutateAnnotations = useCallback(
    (updater: (prev: ScoreAnnotations) => ScoreAnnotations) => {
      setAnnotations((prev) => {
        setHistory((h) => [...h.slice(-24), prev]);
        const next = {
          ...updater(prev),
          updatedAt: new Date().toISOString(),
        };
        scheduleSave(next);
        return next;
      });
    },
    [scheduleSave]
  );

  function getPageAnn(ann: ScoreAnnotations, page: number): PageAnnotations {
    return ann.pages[page] ?? { strokes: [], notes: [] };
  }

  const handleAddStroke = useCallback(
    (page: number, stroke: InkStroke) => {
      mutateAnnotations((prev) => {
        const cur = getPageAnn(prev, page);
        return {
          ...prev,
          pages: {
            ...prev.pages,
            [page]: { ...cur, strokes: [...cur.strokes, stroke] },
          },
        };
      });
    },
    [mutateAnnotations]
  );

  const handleRemoveStroke = useCallback(
    (page: number, strokeId: string) => {
      mutateAnnotations((prev) => {
        const cur = getPageAnn(prev, page);
        const filtered = cur.strokes.filter((s) => s.id !== strokeId);
        if (filtered.length === cur.strokes.length) return prev;
        return {
          ...prev,
          pages: {
            ...prev.pages,
            [page]: { ...cur, strokes: filtered },
          },
        };
      });
    },
    [mutateAnnotations]
  );

  const handleAddNote = useCallback(
    (page: number, note: TextNote) => {
      mutateAnnotations((prev) => {
        const cur = getPageAnn(prev, page);
        return {
          ...prev,
          pages: {
            ...prev.pages,
            [page]: { ...cur, notes: [...cur.notes, note] },
          },
        };
      });
    },
    [mutateAnnotations]
  );

  const handleUpdateNote = useCallback(
    (page: number, noteId: string, text: string) => {
      setAnnotations((prev) => {
        const cur = getPageAnn(prev, page);
        const next: ScoreAnnotations = {
          ...prev,
          updatedAt: new Date().toISOString(),
          pages: {
            ...prev.pages,
            [page]: {
              ...cur,
              notes: cur.notes.map((n) =>
                n.id === noteId ? { ...n, text } : n
              ),
            },
          },
        };
        scheduleSave(next);
        return next;
      });
    },
    [scheduleSave]
  );

  const handleRemoveNote = useCallback(
    (page: number, noteId: string) => {
      mutateAnnotations((prev) => {
        const cur = getPageAnn(prev, page);
        return {
          ...prev,
          pages: {
            ...prev.pages,
            [page]: {
              ...cur,
              notes: cur.notes.filter((n) => n.id !== noteId),
            },
          },
        };
      });
    },
    [mutateAnnotations]
  );

  function handleUndo() {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setAnnotations(previous);
      scheduleSave(previous);
      return h.slice(0, -1);
    });
  }

  function handleToggleLayer(layerId: string) {
    mutateAnnotations((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === layerId ? { ...l, visible: !l.visible } : l
      ),
    }));
  }

  function handleAddLayer(e: React.FormEvent) {
    e.preventDefault();
    const name = newLayerName.trim();
    if (!name) return;
    const id = crypto.randomUUID();
    mutateAnnotations((prev) => ({
      ...prev,
      layers: [...prev.layers, { id, name, visible: true }],
    }));
    setActiveLayerId(id);
    setNewLayerName("");
  }

  const visiblePages = useMemo(() => {
    if (!numPages) return [];
    if (!twoPage) return [currentPage];
    if (separateCover) {
      if (currentPage === 1) return [1];
      const left = currentPage % 2 === 0 ? currentPage : currentPage - 1;
      return left + 1 <= numPages ? [left, left + 1] : [left];
    }
    const left = currentPage % 2 === 1 ? currentPage : currentPage - 1;
    return left + 1 <= numPages ? [left, left + 1] : [left];
  }, [numPages, twoPage, separateCover, currentPage]);

  // Keyboard & Bluetooth page-turner pedal navigation
  const goPrev = useCallback(() => {
    if (visiblePages.length === 0) return;
    const first = visiblePages[0];
    if (first <= 1) return;
    if (!twoPage) {
      setCurrentPage(first - 1);
    } else if (separateCover && first === 2) {
      setCurrentPage(1);
    } else {
      setCurrentPage(Math.max(1, first - 2));
    }
  }, [visiblePages, twoPage, separateCover]);

  const goNext = useCallback(() => {
    if (visiblePages.length === 0) return;
    const last = visiblePages[visiblePages.length - 1];
    if (last >= numPages) return;
    setCurrentPage(last + 1);
  }, [visiblePages, numPages]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goPrev();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const visibleLayerIds = useMemo(
    () => new Set(annotations.layers.filter((l) => l.visible).map((l) => l.id)),
    [annotations.layers]
  );

  const effectiveScale = useMemo(() => {
    if (!pageSize) return 1;
    const count = Math.max(1, visiblePages.length);
    const padX = containerSize.width >= 640 ? 48 : 32;
    const padY = containerSize.height >= 640 ? 48 : 32;
    const gap = count > 1 ? 16 : 0;
    const availW = Math.max(200, containerSize.width - padX - gap);
    const availH = Math.max(200, containerSize.height - padY);
    const scaleW = availW / (pageSize.width * count);
    const scaleH = availH / pageSize.height;

    if (fitMode === "width") return Math.max(0.35, Math.min(4, scaleW));
    if (fitMode === "height") return Math.max(0.35, Math.min(4, scaleH));
    if (fitMode === "page") return Math.max(0.35, Math.min(4, Math.min(scaleW, scaleH)));
    return customScale;
  }, [pageSize, visiblePages.length, containerSize, fitMode, customScale]);

  const activeColor = tool === "highlighter" ? highlightColor : penColor;
  const palette = tool === "highlighter" ? HIGHLIGHT_COLORS : PEN_COLORS;

  async function handleExport() {
    setExporting(true);
    try {
      await exportAnnotatedPdf(
        pdfBuffer,
        annotations,
        `${work.title}-annotated.pdf`
      );
    } finally {
      setExporting(false);
    }
  }

  async function handleBack() {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      await onSaveAnnotations(annotations);
    }
    onClose();
  }

  return (
    <div className="flex h-screen flex-col bg-slate-200">
      {/* Top Toolbar */}
      <div className="z-30 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2 shadow-xs">
        <div className="flex min-w-0 items-center gap-2">
          <button
            onClick={handleBack}
            className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Library</span>
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-slate-900">
              {work.title}
            </h2>
            <p className="truncate text-[11px] text-slate-500">
              {[work.composer, edition.editor || edition.description || edition.subsection]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>

        {/* Drawing & Navigation Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
            {(
              [
                ["pan", Hand, "Pan / Scroll"],
                ["pen", Pen, "Pen"],
                ["highlighter", Highlighter, "Highlighter"],
                ["eraser", Eraser, "Eraser"],
                ["text", Type, "Text / Fingering"],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                onClick={() => setTool(id)}
                title={label}
                className={`rounded-md p-1.5 transition ${
                  tool === id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>

          {(tool === "pen" || tool === "highlighter" || tool === "text") && (
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1">
              {palette.map((c) => (
                <button
                  key={c}
                  onClick={() =>
                    tool === "highlighter"
                      ? setHighlightColor(c)
                      : setPenColor(c)
                  }
                  style={{ backgroundColor: c }}
                  className={`h-4 w-4 rounded-full border transition ${
                    activeColor === c
                      ? "scale-125 border-slate-900"
                      : "border-white"
                  }`}
                  title={`Color ${c}`}
                />
              ))}
              {tool !== "text" && (
                <input
                  type="range"
                  min={0.0014}
                  max={0.007}
                  step={0.0004}
                  value={strokeSize}
                  onChange={(e) => setStrokeSize(parseFloat(e.target.value))}
                  className="ml-1 w-14 accent-slate-900"
                  title="Stroke thickness"
                />
              )}
            </div>
          )}

          <button
            onClick={() => setPalmRejection((v) => !v)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
              palmRejection
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-slate-200 bg-white text-slate-600"
            }`}
            title="Ignore touch when drawing with a stylus (Surface Pen / Apple Pencil / S-Pen)"
          >
            Stylus Only: {palmRejection ? "ON" : "OFF"}
          </button>

          <button
            onClick={handleUndo}
            disabled={history.length === 0}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
          </button>

          <div className="relative">
            <button
              onClick={() => setShowLayers((v) => !v)}
              className={`rounded-lg p-1.5 ${
                showLayers
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
              title="Annotation Layers"
            >
              <Layers className="h-4 w-4" />
            </button>
            {showLayers && (
              <div className="absolute right-0 top-full z-40 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
                <p className="mb-2 text-xs font-bold text-slate-700">
                  Annotation Layers
                </p>
                <div className="space-y-1.5">
                  {annotations.layers.map((layer) => (
                    <div
                      key={layer.id}
                      className={`flex items-center justify-between rounded-lg px-2 py-1 text-xs ${
                        activeLayerId === layer.id
                          ? "bg-slate-100 font-semibold text-slate-900"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <button
                        onClick={() => setActiveLayerId(layer.id)}
                        className="flex-1 truncate text-left"
                      >
                        {layer.name}
                      </button>
                      <button
                        onClick={() => handleToggleLayer(layer.id)}
                        className="ml-2 text-slate-500 hover:text-slate-900"
                        title={layer.visible ? "Hide layer" : "Show layer"}
                      >
                        {layer.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleAddLayer} className="mt-2.5 flex gap-1">
                  <input
                    value={newLayerName}
                    onChange={(e) => setNewLayerName(e.target.value)}
                    placeholder="New layer..."
                    className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-slate-900 p-1 text-white hover:bg-slate-800"
                    title="Add layer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
            <button
              onClick={() => setTwoPage((v) => !v)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-white hover:text-slate-900"
              title={twoPage ? "Switch to single page view" : "Switch to two-page spread"}
            >
              {twoPage ? (
                <RectangleVertical className="h-4 w-4" />
              ) : (
                <Columns2 className="h-4 w-4" />
              )}
            </button>
            {twoPage && (
              <button
                onClick={() => setSeparateCover((v) => !v)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  separateCover
                    ? "bg-amber-100 text-amber-900"
                    : "text-slate-600 hover:bg-white"
                }`}
                title="Show page 1 (cover) separately in two-page view"
              >
                Cover
              </button>
            )}
          </div>

          <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
            <button
              onClick={() => setFitMode("page")}
              className={`rounded-md p-1.5 transition ${
                fitMode === "page"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
              title="Fit whole page"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setFitMode("width")}
              className={`rounded-md p-1.5 transition ${
                fitMode === "width"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
              title="Fit width"
            >
              <MoveHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setFitMode("height")}
              className={`rounded-md p-1.5 transition ${
                fitMode === "height"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
              title="Fit height"
            >
              <MoveVertical className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
            <button
              onClick={() => {
                setFitMode("custom");
                setCustomScale(Math.max(0.35, effectiveScale - 0.15));
              }}
              className="rounded p-1 text-slate-600 hover:bg-white"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-9 px-1 text-center text-[11px] font-medium text-slate-700">
              {Math.round(effectiveScale * 100)}%
            </span>
            <button
              onClick={() => {
                setFitMode("custom");
                setCustomScale(Math.min(4, effectiveScale + 0.15));
              }}
              className="rounded p-1 text-slate-600 hover:bg-white"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            onClick={handleExport}
            disabled={exporting}
            className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            title="Export PDF with visible annotations baked in"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">Export</span>
          </button>

          <span className="hidden text-[11px] text-slate-500 sm:inline">
            {saveState === "saving"
              ? "Saving..."
              : saveState === "dirty"
                ? "Unsaved"
                : "Saved"}
          </span>
        </div>
      </div>

      {/* Main Virtualized PDF Viewport */}
      <div
        ref={containerRef}
        className="flex flex-1 items-start justify-center gap-4 overflow-auto p-4 sm:p-6"
      >
        {!pdfDoc ? (
          <div className="flex items-center gap-2 py-20 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin" />
            Rendering score...
          </div>
        ) : (
          visiblePages.map((p) => (
            <PdfPageView
              key={p}
              pdfDoc={pdfDoc}
              pageNumber={p}
              scale={effectiveScale}
              pageAnnotations={annotations.pages[p] ?? { strokes: [], notes: [] }}
              visibleLayerIds={visibleLayerIds}
              activeLayerId={activeLayerId}
              tool={tool}
              color={activeColor}
              strokeSize={strokeSize}
              palmRejection={palmRejection}
              onAddStroke={handleAddStroke}
              onRemoveStroke={handleRemoveStroke}
              onAddNote={handleAddNote}
              onUpdateNote={handleUpdateNote}
              onRemoveNote={handleRemoveNote}
            />
          ))
        )}
      </div>

      {/* Bottom Page Navigation Bar */}
      <div className="z-20 flex items-center justify-center gap-4 border-t border-slate-300 bg-white px-4 py-2">
        <button
          onClick={goPrev}
          disabled={(visiblePages[0] ?? 1) <= 1}
          className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" />
          Prev
        </button>
        <span className="text-sm font-medium text-slate-700">
          Page{" "}
          {visiblePages.length === 2
            ? `${visiblePages[0]}–${visiblePages[1]}`
            : (visiblePages[0] ?? currentPage)}{" "}
          of {numPages || "—"}
        </span>
        <button
          onClick={goNext}
          disabled={(visiblePages[visiblePages.length - 1] ?? numPages) >= numPages}
          className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Next
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

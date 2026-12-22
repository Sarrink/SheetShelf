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
import { getPdfBuffer } from "../lib/localDb";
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
  initialAnnotations: ScoreAnnotations;
  onSaveAnnotations: (annotations: ScoreAnnotations) => Promise<void>;
  onClose: () => void;
}

const PEN_COLORS = ["#111827", "#dc2626", "#2563eb", "#16a34a", "#f59e0b"];
const HIGHLIGHT_COLORS = ["#facc15", "#86efac", "#93c5fd", "#fca5a5"];
const MAX_CACHED_PAGES = 8;
const MAX_RENDER_PIXELS = 4_000_000;
const READER_PREFS_KEY = "sheetshelf:readerPrefs";
const LAST_PAGES_KEY = "sheetshelf:lastPages";

type FitMode = "page" | "width" | "height" | "custom";

interface ReaderPrefs {
  twoPage: boolean;
  separateCover: boolean;
  fitMode: FitMode;
  customScale: number;
  palmRejection: boolean;
}

const DEFAULT_READER_PREFS: ReaderPrefs = {
  twoPage: false,
  separateCover: true,
  fitMode: "page",
  customScale: 1,
  palmRejection: true,
};

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = window.localStorage.getItem(READER_PREFS_KEY);
    if (!raw) return DEFAULT_READER_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    return {
      twoPage:
        typeof parsed.twoPage === "boolean"
          ? parsed.twoPage
          : DEFAULT_READER_PREFS.twoPage,
      separateCover:
        typeof parsed.separateCover === "boolean"
          ? parsed.separateCover
          : DEFAULT_READER_PREFS.separateCover,
      fitMode:
        parsed.fitMode === "page" ||
        parsed.fitMode === "width" ||
        parsed.fitMode === "height" ||
        parsed.fitMode === "custom"
          ? parsed.fitMode
          : DEFAULT_READER_PREFS.fitMode,
      customScale:
        typeof parsed.customScale === "number" &&
        parsed.customScale >= 0.35 &&
        parsed.customScale <= 4
          ? parsed.customScale
          : DEFAULT_READER_PREFS.customScale,
      palmRejection:
        typeof parsed.palmRejection === "boolean"
          ? parsed.palmRejection
          : DEFAULT_READER_PREFS.palmRejection,
    };
  } catch {
    return DEFAULT_READER_PREFS;
  }
}

function saveReaderPrefs(prefs: ReaderPrefs): void {
  try {
    window.localStorage.setItem(READER_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function loadLastPage(editionId: string): number {
  try {
    const raw = window.localStorage.getItem(LAST_PAGES_KEY);
    if (!raw) return 1;
    const map = JSON.parse(raw) as Record<string, number>;
    const p = map[editionId];
    return typeof p === "number" && Number.isInteger(p) && p >= 1 ? p : 1;
  } catch {
    return 1;
  }
}

function saveLastPage(editionId: string, page: number): void {
  try {
    const raw = window.localStorage.getItem(LAST_PAGES_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[editionId] = page;
    window.localStorage.setItem(LAST_PAGES_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function getSpreadPages(
  page: number,
  numPages: number,
  twoPage: boolean,
  separateCover: boolean
): number[] {
  if (!numPages || page < 1 || page > numPages) return [];
  if (!twoPage) return [page];
  if (separateCover) {
    if (page === 1) return [1];
    const left = page % 2 === 0 ? page : page - 1;
    return left + 1 <= numPages ? [left, left + 1] : [left];
  }
  const left = page % 2 === 1 ? page : page - 1;
  return left + 1 <= numPages ? [left, left + 1] : [left];
}

interface CachedPageBitmap {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
}

function getCacheKey(pageNumber: number, scale: number): string {
  return `${pageNumber}@${Math.round(scale * 100)}`;
}

function computeSafeDpr(vpWidth: number, vpHeight: number): number {
  const nativeDpr = Math.min(window.devicePixelRatio || 1, 2);
  const maxDprForBudget = Math.sqrt(
    MAX_RENDER_PIXELS / Math.max(1, vpWidth * vpHeight)
  );
  return Math.max(1, Math.min(nativeDpr, maxDprForBudget));
}

function disposeBitmap(entry: CachedPageBitmap) {
  entry.canvas.width = 0;
  entry.canvas.height = 0;
}

interface RenderedPageProps {
  pageNumber: number;
  scale: number;
  fallbackSize: { width: number; height: number } | null;
  acquireRenderedPage: (
    pageNumber: number,
    scale: number
  ) => Promise<CachedPageBitmap | null>;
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
  pageNumber,
  scale,
  fallbackSize,
  acquireRenderedPage,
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
    fallbackSize
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const bitmap = await acquireRenderedPage(pageNumber, scale);
      if (cancelled || !bitmap) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      // Single-frame blit from offscreen canvas: no white flash during zoom/turn!
      if (
        canvas.width !== bitmap.pixelWidth ||
        canvas.height !== bitmap.pixelHeight
      ) {
        canvas.width = bitmap.pixelWidth;
        canvas.height = bitmap.pixelHeight;
      }
      canvas.style.width = `${bitmap.width}px`;
      canvas.style.height = `${bitmap.height}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap.canvas, 0, 0);
      }

      setSize((prev) =>
        prev && prev.width === bitmap.width && prev.height === bitmap.height
          ? prev
          : { width: bitmap.width, height: bitmap.height }
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [pageNumber, scale, acquireRenderedPage]);

  const handleAddStroke = useCallback(
    (s: InkStroke) => onAddStroke(pageNumber, s),
    [onAddStroke, pageNumber]
  );
  const handleRemoveStroke = useCallback(
    (id: string) => onRemoveStroke(pageNumber, id),
    [onRemoveStroke, pageNumber]
  );
  const handleAddNote = useCallback(
    (n: TextNote) => onAddNote(pageNumber, n),
    [onAddNote, pageNumber]
  );
  const handleUpdateNote = useCallback(
    (id: string, text: string) => onUpdateNote(pageNumber, id, text),
    [onUpdateNote, pageNumber]
  );
  const handleRemoveNote = useCallback(
    (id: string) => onRemoveNote(pageNumber, id),
    [onRemoveNote, pageNumber]
  );

  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-lg bg-white shadow-md"
      style={
        !size && fallbackSize
          ? {
              width: Math.floor(fallbackSize.width * scale),
              height: Math.floor(fallbackSize.height * scale),
            }
          : undefined
      }
    >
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
          onAddStroke={handleAddStroke}
          onRemoveStroke={handleRemoveStroke}
          onAddNote={handleAddNote}
          onUpdateNote={handleUpdateNote}
          onRemoveNote={handleRemoveNote}
        />
      )}
    </div>
  );
}

export function ScoreReader({
  work,
  edition,
  initialAnnotations,
  onSaveAnnotations,
  onClose,
}: ScoreReaderProps) {
  const initialPrefs = useMemo(() => loadReaderPrefs(), []);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(() =>
    loadLastPage(edition.id)
  );
  const [twoPage, setTwoPage] = useState(initialPrefs.twoPage);
  const [separateCover, setSeparateCover] = useState(
    initialPrefs.separateCover
  );
  const [fitMode, setFitMode] = useState<FitMode>(initialPrefs.fitMode);
  const [customScale, setCustomScale] = useState(initialPrefs.customScale);
  const [pageSize, setPageSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [containerSize, setContainerSize] = useState<{
    width: number;
    height: number;
  }>({ width: 0, height: 0 });
  const [containerMeasured, setContainerMeasured] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Bounded LRU cache of rendered offscreen canvases (cleared on unmount)
  const pageCacheRef = useRef<Map<string, CachedPageBitmap>>(new Map());
  const inFlightRef = useRef<Map<string, Promise<CachedPageBitmap | null>>>(
    new Map()
  );
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);

  const [tool, setTool] = useState<AnnotationTool>("pen");
  const [penColor, setPenColor] = useState(PEN_COLORS[0]);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0]);
  const [strokeSize, setStrokeSize] = useState(0.0028);
  const [palmRejection, setPalmRejection] = useState(
    initialPrefs.palmRejection
  );

  // Persist reading mode preferences locally per device
  useEffect(() => {
    saveReaderPrefs({
      twoPage,
      separateCover,
      fitMode,
      customScale,
      palmRejection,
    });
  }, [twoPage, separateCover, fitMode, customScale, palmRejection]);

  // Persist last viewed page locally per edition
  useEffect(() => {
    if (currentPage >= 1 && (numPages === 0 || currentPage <= numPages)) {
      saveLastPage(edition.id, currentPage);
    }
  }, [edition.id, currentPage, numPages]);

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

  // Adopt newer remote annotations fetched in the background if user hasn't edited locally
  useEffect(() => {
    setAnnotations((prev) => {
      if (
        saveState === "saved" &&
        history.length === 0 &&
        initialAnnotations.scoreId === prev.scoreId &&
        initialAnnotations.updatedAt > prev.updatedAt
      ) {
        return initialAnnotations;
      }
      return prev;
    });
  }, [initialAnnotations, saveState, history.length]);

  const clearPageCache = useCallback(() => {
    for (const entry of pageCacheRef.current.values()) {
      disposeBitmap(entry);
    }
    pageCacheRef.current.clear();
    inFlightRef.current.clear();
  }, []);

  // Load PDF straight from IndexedDB inside the reader (avoids keeping a giant buffer in React state
  // and passes a fresh Uint8Array to PDF.js worker without an extra slice copy).
  useEffect(() => {
    let cancelled = false;
    let loaded: pdfjsLib.PDFDocumentProxy | null = null;
    clearPageCache();
    setLoadError(null);

    (async () => {
      try {
        const buffer = await getPdfBuffer(edition.id);
        if (cancelled) return;
        if (!buffer) {
          setLoadError("PDF file is missing from local storage.");
          return;
        }
        const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        loaded = await task.promise;
        if (cancelled) {
          await loaded.destroy();
          return;
        }
        pdfDocRef.current = loaded;
        setPdfDoc(loaded);
        setNumPages(loaded.numPages);
        setCurrentPage((prev) => Math.max(1, Math.min(prev, loaded!.numPages)));
        const firstPage = await loaded.getPage(1);
        if (cancelled) return;
        const vp = firstPage.getViewport({ scale: 1 });
        setPageSize({ width: vp.width, height: vp.height });
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to open PDF."
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      pdfDocRef.current = null;
      clearPageCache();
      if (loaded) void loaded.destroy();
    };
  }, [edition.id, clearPageCache]);

  // Observe viewport container size so fit modes respond to resizes and rotation
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setContainerSize({ width: el.clientWidth, height: el.clientHeight });
        setContainerMeasured(true);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render or retrieve a page bitmap from the bounded LRU cache
  const acquireRenderedPage = useCallback(
    (pageNumber: number, scale: number): Promise<CachedPageBitmap | null> => {
      const doc = pdfDocRef.current;
      if (!doc || pageNumber < 1 || pageNumber > doc.numPages) {
        return Promise.resolve(null);
      }

      const key = getCacheKey(pageNumber, scale);
      const cache = pageCacheRef.current;
      const existing = cache.get(key);
      if (existing) {
        // Refresh LRU position
        cache.delete(key);
        cache.set(key, existing);
        return Promise.resolve(existing);
      }

      const inFlight = inFlightRef.current.get(key);
      if (inFlight) return inFlight;

      const promise = (async (): Promise<CachedPageBitmap | null> => {
        try {
          const page = await doc.getPage(pageNumber);
          if (pdfDocRef.current !== doc) return null;

          const viewport = page.getViewport({ scale });
          const dpr = computeSafeDpr(viewport.width, viewport.height);
          const cssW = Math.floor(viewport.width);
          const cssH = Math.floor(viewport.height);
          const pxW = Math.floor(viewport.width * dpr);
          const pxH = Math.floor(viewport.height * dpr);

          const offscreen = document.createElement("canvas");
          offscreen.width = pxW;
          offscreen.height = pxH;
          const ctx = offscreen.getContext("2d", { alpha: false });
          if (!ctx) return null;

          // Fill white background (alpha: false avoids compositing cost)
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, pxW, pxH);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          const task = page.render({ canvasContext: ctx, viewport });
          await task.promise;

          if (pdfDocRef.current !== doc) {
            offscreen.width = 0;
            offscreen.height = 0;
            return null;
          }

          const entry: CachedPageBitmap = {
            canvas: offscreen,
            width: cssW,
            height: cssH,
            pixelWidth: pxW,
            pixelHeight: pxH,
          };

          // Enforce LRU cap (important for iPadOS Safari canvas memory limit)
          cache.set(key, entry);
          while (cache.size > MAX_CACHED_PAGES) {
            const oldestKey = cache.keys().next().value as string | undefined;
            if (!oldestKey) break;
            const oldest = cache.get(oldestKey);
            if (oldest) disposeBitmap(oldest);
            cache.delete(oldestKey);
          }

          return entry;
        } catch {
          return null;
        } finally {
          inFlightRef.current.delete(key);
        }
      })();

      inFlightRef.current.set(key, promise);
      return promise;
    },
    []
  );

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

  const visiblePages = useMemo(
    () => getSpreadPages(currentPage, numPages, twoPage, separateCover),
    [numPages, twoPage, separateCover, currentPage]
  );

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

  const computeScaleForCount = useCallback(
    (count: number): number | null => {
      if (!pageSize || !containerMeasured) return null;
      const safeCount = Math.max(1, count);
      const padX = containerSize.width >= 640 ? 48 : 32;
      const padY = containerSize.height >= 640 ? 48 : 32;
      const gap = safeCount > 1 ? 16 : 0;
      const availW = Math.max(200, containerSize.width - padX - gap);
      const availH = Math.max(200, containerSize.height - padY);
      const scaleW = availW / (pageSize.width * safeCount);
      const scaleH = availH / pageSize.height;

      if (fitMode === "width") return Math.max(0.35, Math.min(4, scaleW));
      if (fitMode === "height") return Math.max(0.35, Math.min(4, scaleH));
      if (fitMode === "page") {
        return Math.max(0.35, Math.min(4, Math.min(scaleW, scaleH)));
      }
      return customScale;
    },
    [pageSize, containerMeasured, containerSize, fitMode, customScale]
  );

  const effectiveScale = useMemo(
    () => computeScaleForCount(visiblePages.length),
    [computeScaleForCount, visiblePages.length]
  );

  // Background pre-rendering of adjacent spreads at their exact target scale.
  // Waits for visible pages first so they always render with priority, and never
  // aborts mid-loop when individual visible pages finish rendering.
  useEffect(() => {
    if (!pdfDoc || !effectiveScale || visiblePages.length === 0) return;
    let cancelled = false;

    const first = visiblePages[0];
    const last = visiblePages[visiblePages.length - 1];
    const targets: { page: number; scale: number }[] = [];

    if (last < numPages) {
      const nextSpread = getSpreadPages(last + 1, numPages, twoPage, separateCover);
      const nextScale = computeScaleForCount(nextSpread.length) ?? effectiveScale;
      for (const p of nextSpread) {
        targets.push({ page: p, scale: nextScale });
      }
    }

    if (first > 1) {
      const prevSpread = getSpreadPages(first - 1, numPages, twoPage, separateCover);
      const prevScale = computeScaleForCount(prevSpread.length) ?? effectiveScale;
      for (const p of prevSpread) {
        targets.push({ page: p, scale: prevScale });
      }
    }

    const timer = window.setTimeout(async () => {
      await Promise.all(
        visiblePages.map((p) => acquireRenderedPage(p, effectiveScale))
      );
      for (const { page, scale } of targets) {
        if (cancelled) break;
        const key = getCacheKey(page, scale);
        if (pageCacheRef.current.has(key)) continue;
        await acquireRenderedPage(page, scale);
      }
    }, 30);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    pdfDoc,
    effectiveScale,
    visiblePages,
    numPages,
    twoPage,
    separateCover,
    computeScaleForCount,
    acquireRenderedPage,
  ]);

  const activeColor = tool === "highlighter" ? highlightColor : penColor;
  const palette = tool === "highlighter" ? HIGHLIGHT_COLORS : PEN_COLORS;

  async function handleExport() {
    setExporting(true);
    try {
      const pdfBuffer = await getPdfBuffer(edition.id);
      if (!pdfBuffer) return;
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
              {[
                work.composer,
                edition.editor || edition.description || edition.subsection,
              ]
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
              title={
                twoPage
                  ? "Switch to single page view"
                  : "Switch to two-page spread"
              }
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
                const base = effectiveScale ?? 1;
                setFitMode("custom");
                setCustomScale(Math.max(0.35, base - 0.15));
              }}
              className="rounded p-1 text-slate-600 hover:bg-white"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-9 px-1 text-center text-[11px] font-medium text-slate-700">
              {Math.round((effectiveScale ?? 1) * 100)}%
            </span>
            <button
              onClick={() => {
                const base = effectiveScale ?? 1;
                setFitMode("custom");
                setCustomScale(Math.min(4, base + 0.15));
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
        {loadError ? (
          <div className="py-20 text-sm text-red-700">{loadError}</div>
        ) : !pdfDoc || effectiveScale === null ? (
          <div className="flex items-center gap-2 py-20 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin" />
            Rendering score...
          </div>
        ) : (
          visiblePages.map((p) => (
            <PdfPageView
              key={p}
              pageNumber={p}
              scale={effectiveScale}
              fallbackSize={pageSize}
              acquireRenderedPage={acquireRenderedPage}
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
          disabled={
            (visiblePages[visiblePages.length - 1] ?? numPages) >= numPages
          }
          className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Next
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

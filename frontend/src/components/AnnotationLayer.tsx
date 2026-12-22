import { memo, useEffect, useMemo, useRef, useState } from "react";
import { getStroke } from "perfect-freehand";
import type {
  AnnotationTool,
  InkStroke,
  PageAnnotations,
  StrokePoint,
  TextNote,
} from "../types";

interface AnnotationLayerProps {
  width: number;
  height: number;
  pageAnnotations: PageAnnotations;
  visibleLayerIds: Set<string>;
  activeLayerId: string;
  tool: AnnotationTool;
  color: string;
  /** Stroke width in normalized page-width units (e.g. 0.0028). */
  strokeSize: number;
  palmRejection: boolean;
  onAddStroke: (stroke: InkStroke) => void;
  onRemoveStroke: (strokeId: string) => void;
  onAddNote: (note: TextNote) => void;
  onUpdateNote: (noteId: string, text: string) => void;
  onRemoveNote: (noteId: string) => void;
}

function getSvgPathFromStroke(stroke: number[][]): string {
  if (!stroke.length) return "";
  const d = stroke.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...stroke[0], "Q"] as (string | number)[]
  );
  d.push("Z");
  return d.join(" ");
}

function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(
    0,
    Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy))
  );
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestStroke(
  stroke: InkStroke,
  nx: number,
  ny: number,
  radius: number
): boolean {
  const pts = stroke.points;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    if (Math.hypot(nx - x1, ny - y1) <= radius) return true;
    if (i > 0) {
      const [x0, y0] = pts[i - 1];
      if (distanceToSegment(nx, ny, x0, y0, x1, y1) <= radius) return true;
    }
  }
  return false;
}

function renderStrokePath(
  stroke: InkStroke,
  width: number,
  height: number
): string {
  const isHighlighter = stroke.tool === "highlighter";
  const pxPoints = stroke.points.map(([x, y, p]) => [x * width, y * height, p]);
  const outline = getStroke(pxPoints, {
    size: Math.max(2, stroke.size * width * (isHighlighter ? 2.6 : 1)),
    thinning: isHighlighter ? 0 : 0.45,
    smoothing: 0.55,
    streamline: 0.5,
    simulatePressure: stroke.points.every((p) => p[2] === 0.5),
  });
  return getSvgPathFromStroke(outline);
}

export const AnnotationLayer = memo(function AnnotationLayer({
  width,
  height,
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
}: AnnotationLayerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draftPoints, setDraftPoints] = useState<StrokePoint[] | null>(null);
  const [draftTool, setDraftTool] = useState<"pen" | "highlighter">("pen");
  const draftPointsRef = useRef<StrokePoint[] | null>(null);
  const draftToolRef = useRef<"pen" | "highlighter">("pen");
  const rafRef = useRef<number | null>(null);
  const isErasingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const visibleStrokes = useMemo(
    () => pageAnnotations.strokes.filter((s) => visibleLayerIds.has(s.layerId)),
    [pageAnnotations.strokes, visibleLayerIds]
  );

  // Memoize committed stroke SVG paths so drawing a new stroke never re-runs perfect-freehand
  // for existing strokes on the page.
  const committedPaths = useMemo(
    () =>
      visibleStrokes.map((stroke) => ({
        id: stroke.id,
        d: renderStrokePath(stroke, width, height),
        color: stroke.color,
        isHighlighter: stroke.tool === "highlighter",
      })),
    [visibleStrokes, width, height]
  );

  const visibleNotes = useMemo(
    () => pageAnnotations.notes.filter((n) => visibleLayerIds.has(n.layerId)),
    [pageAnnotations.notes, visibleLayerIds]
  );

  function toNormalized(
    e: React.PointerEvent<SVGSVGElement>
  ): StrokePoint | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const pressure =
      e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5;
    return [x, y, pressure];
  }

  function flushDraft() {
    rafRef.current = null;
    const pts = draftPointsRef.current;
    setDraftPoints(pts ? pts.slice() : null);
  }

  function scheduleDraftFlush() {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(flushDraft);
  }

  function eraseAt(nx: number, ny: number) {
    const radius = 0.018;
    for (const stroke of visibleStrokes) {
      if (hitTestStroke(stroke, nx, ny, radius)) {
        onRemoveStroke(stroke.id);
      }
    }
  }

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (tool === "pan") return;
    if (palmRejection && e.pointerType === "touch") return;
    // Ignore right-click
    if (e.button === 2) return;

    const pt = toNormalized(e);
    if (!pt) return;

    // Hardware Surface Pen eraser button / tail (buttons === 32)
    const hardwareEraser = e.pointerType === "pen" && (e.buttons & 32) === 32;

    if (tool === "text" && !hardwareEraser) {
      const note: TextNote = {
        id: crypto.randomUUID(),
        x: pt[0],
        y: pt[1],
        text: "",
        color,
        fontSize: 0.018,
        layerId: activeLayerId,
      };
      onAddNote(note);
      setEditingNoteId(note.id);
      return;
    }

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    if (tool === "eraser" || hardwareEraser) {
      isErasingRef.current = true;
      eraseAt(pt[0], pt[1]);
      return;
    }

    if (tool === "pen" || tool === "highlighter") {
      draftToolRef.current = tool;
      draftPointsRef.current = [pt];
      setDraftTool(tool);
      setDraftPoints([pt]);
    }
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (activePointerIdRef.current !== e.pointerId) return;
    const pt = toNormalized(e);
    if (!pt) return;

    if (isErasingRef.current) {
      eraseAt(pt[0], pt[1]);
      return;
    }

    if (draftPointsRef.current) {
      draftPointsRef.current.push(pt);
      scheduleDraftFlush();
    }
  }

  function handlePointerUp(e: React.PointerEvent<SVGSVGElement>) {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (isErasingRef.current) {
      isErasingRef.current = false;
      return;
    }

    const pts = draftPointsRef.current;
    draftPointsRef.current = null;
    setDraftPoints(null);

    if (pts && pts.length >= 2) {
      onAddStroke({
        id: crypto.randomUUID(),
        tool: draftToolRef.current,
        color,
        size: strokeSize,
        points: pts,
        layerId: activeLayerId,
      });
    } else if (pts && pts.length === 1) {
      // Allow single tap dots (e.g. staccato markings)
      const [x, y, p] = pts[0];
      onAddStroke({
        id: crypto.randomUUID(),
        tool: draftToolRef.current,
        color,
        size: strokeSize,
        points: [
          [x, y, p],
          [Math.min(1, x + 0.0008), Math.min(1, y + 0.0008), p],
        ],
        layerId: activeLayerId,
      });
    }
  }

  const draftPath = useMemo(() => {
    if (!draftPoints || draftPoints.length < 1) return "";
    const fake: InkStroke = {
      id: "draft",
      tool: draftTool,
      color,
      size: strokeSize,
      points: draftPoints,
      layerId: activeLayerId,
    };
    return renderStrokePath(fake, width, height);
  }, [draftPoints, draftTool, color, strokeSize, activeLayerId, width, height]);

  const interactive = tool !== "pan";

  return (
    <div
      className="absolute inset-0 select-none"
      style={{
        width,
        height,
        WebkitTouchCallout: "none",
        pointerEvents: interactive ? "auto" : "none",
      }}
    >
      <svg
        ref={svgRef}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onContextMenu={(e) => e.preventDefault()}
        className={`absolute inset-0 h-full w-full ${
          tool === "pen" || tool === "highlighter"
            ? "cursor-crosshair"
            : tool === "eraser"
              ? "cursor-cell"
              : tool === "text"
                ? "cursor-text"
                : ""
        }`}
        style={{
          touchAction:
            tool === "pan" ? "auto" : palmRejection ? "pan-y pinch-zoom" : "none",
        }}
      >
        {committedPaths.map((stroke) => (
          <path
            key={stroke.id}
            d={stroke.d}
            fill={stroke.color}
            fillOpacity={stroke.isHighlighter ? 0.34 : 0.96}
            style={
              stroke.isHighlighter ? { mixBlendMode: "multiply" } : undefined
            }
          />
        ))}
        {draftPath && (
          <path
            d={draftPath}
            fill={color}
            fillOpacity={draftTool === "highlighter" ? 0.34 : 0.96}
            style={
              draftTool === "highlighter"
                ? { mixBlendMode: "multiply" }
                : undefined
            }
          />
        )}
      </svg>

      {visibleNotes.map((note) => {
        const fontPx = Math.max(10, Math.round(note.fontSize * width));
        const isEditing = editingNoteId === note.id;
        return (
          <div
            key={note.id}
            className="absolute"
            style={{
              left: `${note.x * 100}%`,
              top: `${note.y * 100}%`,
              pointerEvents: "auto",
            }}
          >
            {isEditing ? (
              <div className="flex items-center gap-1 rounded-md border border-slate-400 bg-white/95 p-0.5 shadow-sm">
                <input
                  autoFocus
                  value={note.text}
                  placeholder="Note / fingering"
                  onChange={(e) => onUpdateNote(note.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape") {
                      if (!note.text.trim()) onRemoveNote(note.id);
                      setEditingNoteId(null);
                    }
                  }}
                  onBlur={() => {
                    if (!note.text.trim()) onRemoveNote(note.id);
                    setEditingNoteId(null);
                  }}
                  style={{ color: note.color, fontSize: fontPx }}
                  className="w-36 bg-transparent px-1 font-bold focus:outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (tool === "eraser") {
                    onRemoveNote(note.id);
                  } else {
                    setEditingNoteId(note.id);
                  }
                }}
                style={{ color: note.color, fontSize: fontPx }}
                className="whitespace-nowrap rounded px-0.5 font-bold leading-none hover:bg-amber-100/70"
                title={tool === "eraser" ? "Click to delete" : "Click to edit"}
              >
                {note.text}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
});

// --- IMSLP API types (mirrored from backend/app/models.py) ---

export interface SearchResult {
  page_title: string;
  title: string;
  composer: string | null;
  snippet: string;
  imslp_url: string;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
}

export interface EditionFile {
  file_id: string;
  description: string;
  pages: string | null;
  file_size: string | null;
  imslp_download_url: string;
}

export interface EditionGroup {
  edition_id: string;
  section: string;
  subsection: string | null;
  editor: string | null;
  publisher: string | null;
  copyright: string | null;
  thumbnail_url: string | null;
  files: EditionFile[];
}

export interface WorkMetadata {
  page_title: string;
  title: string;
  composer: string | null;
  opus_catalogue: string | null;
  key: string | null;
  movements: string | null;
  year_of_composition: string | null;
  first_publication: string | null;
  instrumentation: string | null;
  piece_style: string | null;
  imslp_url: string;
}

export interface WorkDetailsResponse {
  metadata: WorkMetadata;
  editions: EditionGroup[];
}

// --- Library types v2 (One WorkItem -> many EditionItems) ---

export interface EditionItem {
  id: string;
  section: string | null;
  subsection: string | null;
  description: string | null;
  editor: string | null;
  publisher: string | null;
  imslpFileId: string | null;
  pageCount?: number;
  fileSize?: number;
  optimized?: boolean;
  pdfDirty?: boolean;
  driveFileId?: string;
  driveOriginalFileId?: string;
  originalFileSize?: number;
  driveAnnotationFileId?: string;
  addedAt: string;
  lastOpenedAt?: string;
}

export interface WorkItem {
  id: string;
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
  editions: EditionItem[];
  defaultEditionId?: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string;
}

export interface LibraryIndex {
  version: 2;
  updatedAt: string;
  works: WorkItem[];
}

export function parseLibraryIndex(raw: unknown): LibraryIndex {
  if (!raw || typeof raw !== "object") {
    return createEmptyLibrary();
  }
  const obj = raw as { version?: number; works?: WorkItem[] };
  if (obj.version === 2 && Array.isArray(obj.works)) {
    return obj as LibraryIndex;
  }
  return createEmptyLibrary();
}

// --- Annotation types (normalized 0..1 coordinates per PDF page) ---

/** [x, y, pressure] where x and y are normalized 0..1 relative to page width/height. */
export type StrokePoint = [number, number, number];

export interface InkStroke {
  id: string;
  tool: "pen" | "highlighter";
  color: string;
  /** Stroke width relative to page width (e.g. 0.0025 = ~2px on an 800px wide page). */
  size: number;
  points: StrokePoint[];
  layerId: string;
}

export interface TextNote {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  /** Font size relative to page width (e.g. 0.018). */
  fontSize: number;
  layerId: string;
}

export interface PageAnnotations {
  strokes: InkStroke[];
  notes: TextNote[];
}

export interface AnnotationLayerMeta {
  id: string;
  name: string;
  visible: boolean;
}

export interface ScoreAnnotations {
  scoreId: string;
  version: 1;
  updatedAt: string;
  layers: AnnotationLayerMeta[];
  pages: Record<number, PageAnnotations>;
}

export type AppView = "library" | "imslp" | "upload" | "reader";

export type AnnotationTool = "pan" | "pen" | "highlighter" | "eraser" | "text";

export function createEmptyAnnotations(scoreId: string): ScoreAnnotations {
  return {
    scoreId,
    version: 1,
    updatedAt: new Date().toISOString(),
    layers: [{ id: "default", name: "My Markings", visible: true }],
    pages: {},
  };
}

export function createEmptyLibrary(): LibraryIndex {
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    works: [],
  };
}

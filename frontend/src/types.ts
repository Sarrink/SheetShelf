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
  driveFileId?: string;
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

// Legacy v1 flat schema (for automatic migration)
interface LegacyScoreItem {
  id: string;
  title: string;
  composer: string | null;
  opusCatalogue: string | null;
  key: string | null;
  movements: string | null;
  yearOfComposition: string | null;
  instrumentation: string | null;
  pieceStyle: string | null;
  edition: string | null;
  publisher: string | null;
  editor: string | null;
  imslpPageTitle: string | null;
  imslpUrl: string | null;
  imslpFileId: string | null;
  tags: string[];
  pageCount?: number;
  fileSize?: number;
  driveFileId?: string;
  driveAnnotationFileId?: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string;
}

export function migrateLibraryIndex(raw: unknown): LibraryIndex {
  if (!raw || typeof raw !== "object") {
    return createEmptyLibrary();
  }
  const obj = raw as {
    version?: number;
    updatedAt?: string;
    works?: WorkItem[];
    items?: LegacyScoreItem[];
  };
  if (obj.version === 2 && Array.isArray(obj.works)) {
    return obj as LibraryIndex;
  }
  if (Array.isArray(obj.items)) {
    const workMap = new Map<string, WorkItem>();
    const standalone: WorkItem[] = [];

    for (const item of obj.items) {
      const edition: EditionItem = {
        id: item.id,
        section: null,
        subsection: null,
        description: item.edition,
        editor: item.editor,
        publisher: item.publisher,
        imslpFileId: item.imslpFileId,
        pageCount: item.pageCount,
        fileSize: item.fileSize,
        driveFileId: item.driveFileId,
        driveAnnotationFileId: item.driveAnnotationFileId,
        addedAt: item.createdAt,
        lastOpenedAt: item.lastOpenedAt,
      };

      const groupKey = item.imslpPageTitle?.trim() || null;
      if (groupKey && workMap.has(groupKey)) {
        const existing = workMap.get(groupKey)!;
        existing.editions.push(edition);
        if (item.updatedAt > existing.updatedAt) {
          existing.updatedAt = item.updatedAt;
        }
        if (
          item.lastOpenedAt &&
          (!existing.lastOpenedAt || item.lastOpenedAt > existing.lastOpenedAt)
        ) {
          existing.lastOpenedAt = item.lastOpenedAt;
        }
        continue;
      }

      const work: WorkItem = {
        id: item.id,
        title: item.title,
        composer: item.composer,
        opusCatalogue: item.opusCatalogue,
        key: item.key,
        movements: item.movements,
        yearOfComposition: item.yearOfComposition,
        instrumentation: item.instrumentation,
        pieceStyle: item.pieceStyle,
        imslpPageTitle: item.imslpPageTitle,
        imslpUrl: item.imslpUrl,
        tags: item.tags ?? [],
        editions: [edition],
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        lastOpenedAt: item.lastOpenedAt,
      };

      if (groupKey) {
        workMap.set(groupKey, work);
      } else {
        standalone.push(work);
      }
    }

    return {
      version: 2,
      updatedAt: obj.updatedAt || new Date().toISOString(),
      works: [...workMap.values(), ...standalone],
    };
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

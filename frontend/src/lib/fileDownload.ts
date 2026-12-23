import type { EditionItem, WorkItem } from "../types";
import { getEditionLabel } from "./format";

interface FileSystemWritableFileStreamLike {
  write(data: Blob | BufferSource): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

interface FileSystemFileHandleLike {
  createWritable(): Promise<FileSystemWritableFileStreamLike>;
}

interface SaveFilePickerOptionsLike {
  suggestedName?: string;
  types?: {
    description?: string;
    accept: Record<string, string[]>;
  }[];
}

interface WindowWithFilePicker extends Window {
  showSaveFilePicker?: (
    options?: SaveFilePickerOptionsLike
  ) => Promise<FileSystemFileHandleLike>;
}

/**
 * Formats a clean, filesystem-safe filename for an edition download.
 * Reading copies stay unmarked; archived originals append " (Original)"
 * and flattened annotation exports append " (Annotated)".
 */
export function formatEditionFilename(
  work: WorkItem,
  edition: EditionItem,
  variant: "reading" | "original" | "annotated"
): string {
  const composer = work.composer?.trim() || "";
  const rawTitle = work.title.trim();
  const opus = work.opusCatalogue?.trim() || "";
  const titleWithOpus =
    opus && !rawTitle.toLowerCase().includes(opus.toLowerCase())
      ? rawTitle
        ? `${rawTitle}, ${opus}`
        : opus
      : rawTitle;
  const editionLabel = getEditionLabel(edition, "");

  const rawBase = [composer, titleWithOpus, editionLabel]
    .filter(Boolean)
    .join(" - ");

  let sanitized = rawBase
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "")
    .trim();

  if (sanitized.length > 180) {
    sanitized = sanitized.slice(0, 180).trim().replace(/\.+$/, "").trim();
  }
  if (!sanitized) {
    sanitized = "score";
  }

  const suffix =
    variant === "original"
      ? " (Original)"
      : variant === "annotated"
        ? " (Annotated)"
        : "";
  return `${sanitized}${suffix}.pdf`;
}

/**
 * Opens a native Save As dialog when supported (Chrome/Edge desktop) while
 * the user gesture is active, then fetches and streams the PDF into it.
 * Falls back cleanly to a standard <a download> on other browsers.
 */
export async function savePdfWithDialog(
  filename: string,
  getBuffer: () => Promise<ArrayBuffer>
): Promise<"saved" | "cancelled"> {
  const picker = (window as WindowWithFilePicker).showSaveFilePicker;

  if (typeof picker === "function") {
    let handle: FileSystemFileHandleLike | null = null;
    try {
      handle = await picker({
        suggestedName: filename,
        types: [
          {
            description: "PDF Document",
            accept: { "application/pdf": [".pdf"] },
          },
        ],
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through to standard <a download> for SecurityError or unsupported environments
      handle = null;
    }

    if (handle) {
      const buffer = await getBuffer();
      let writable: FileSystemWritableFileStreamLike | null = null;
      try {
        writable = await handle.createWritable();
        await writable.write(new Blob([buffer], { type: "application/pdf" }));
        await writable.close();
        return "saved";
      } catch (err) {
        if (writable) {
          await writable.abort().catch(() => {});
        }
        throw err;
      }
    }
  }

  const buffer = await getBuffer();
  const blob = new Blob([buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "saved";
}

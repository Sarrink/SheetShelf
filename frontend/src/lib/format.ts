import type { EditionItem } from "../types";

export const PREF_ARCHIVE_ORIGINAL = "sheetshelf:archiveOriginal";
export const PREF_OPTIMIZE_BW = "sheetshelf:optimizeBw";

export function formatMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb < 0.01 && bytes > 0 ? "< 0.01 MB" : `${mb.toFixed(2)} MB`;
}

export function getEditionLabel(
  edition: EditionItem,
  fallback = "Edition"
): string {
  return (
    edition.editor?.trim() ||
    edition.description?.trim() ||
    edition.subsection?.trim() ||
    edition.publisher?.trim() ||
    fallback
  );
}

export function getBoolPref(key: string, fallback = false): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === null) return fallback;
    return val === "1";
  } catch {
    return fallback;
  }
}

export function setBoolPref(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

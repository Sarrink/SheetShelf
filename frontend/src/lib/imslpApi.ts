import type { SearchResponse, WorkDetailsResponse } from "../types";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.BASE_URL ||
  ""
).replace(/\/$/, "");

function apiUrl(path: string, params?: Record<string, string>): string {
  const base = `${API_BASE}${path}`;
  if (!params) return base;
  const qs = new URLSearchParams(params).toString();
  return `${base}?${qs}`;
}

async function fetchJson<T>(url: string, fallbackError: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    let detail = `${fallbackError} (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function searchImslp(
  query: string,
  limit = 20
): Promise<SearchResponse> {
  return fetchJson<SearchResponse>(
    apiUrl("/api/imslp/search", { q: query, limit: String(limit) }),
    "Search failed"
  );
}

export async function getImslpWork(
  pageTitle: string
): Promise<WorkDetailsResponse> {
  return fetchJson<WorkDetailsResponse>(
    apiUrl("/api/imslp/work", { page: pageTitle }),
    "Failed to load work details"
  );
}

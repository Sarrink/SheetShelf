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

export async function checkBackendHealth(): Promise<boolean> {
  try {
    const res = await fetch(apiUrl("/api/health"));
    if (!res.ok) return false;
    const data = (await res.json()) as { status?: string };
    return data.status === "ok";
  } catch {
    return false;
  }
}

export async function searchImslp(
  query: string,
  limit = 20
): Promise<SearchResponse> {
  const res = await fetch(
    apiUrl("/api/imslp/search", { q: query, limit: String(limit) })
  );
  if (!res.ok) {
    let detail = `Search failed (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }
  return (await res.json()) as SearchResponse;
}

export async function getImslpWork(
  pageTitle: string
): Promise<WorkDetailsResponse> {
  const res = await fetch(apiUrl("/api/imslp/work", { page: pageTitle }));
  if (!res.ok) {
    let detail = `Failed to load work details (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }
  return (await res.json()) as WorkDetailsResponse;
}

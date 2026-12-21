"""FastAPI entrypoint for the stateless MusicManager IMSLP backend."""

from __future__ import annotations

import os

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from app.imslp import (
    IMSLPClient,
    IMSLPNotFoundError,
    IMSLPUpstreamError,
    validate_page_title,
)
from app.models import SearchResponse, WorkDetailsResponse

app = FastAPI(
    title="SheetShelf IMSLP API",
    description="Stateless API for searching IMSLP works and extracting structured metadata and edition links.",
    version="0.1.0",
)

_default_origins = "http://localhost:5173,http://127.0.0.1:5173"
allowed_origins = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", _default_origins).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["*"],
)

imslp_client = IMSLPClient()


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/imslp/search", response_model=SearchResponse)
async def search_imslp(
    q: str = Query(..., min_length=1, max_length=200, description="Search query for IMSLP works."),
    limit: int = Query(default=20, ge=1, le=50, description="Maximum number of search results."),
) -> SearchResponse:
    query = q.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Search query must not be empty.")
    try:
        return await imslp_client.search_works(query=query, limit=limit)
    except IMSLPUpstreamError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/imslp/work", response_model=WorkDetailsResponse)
async def get_imslp_work(
    page: str = Query(..., min_length=1, max_length=300, description="IMSLP wiki page title."),
) -> WorkDetailsResponse:
    try:
        validated = validate_page_title(page)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        return await imslp_client.get_work_details(validated)
    except IMSLPNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except IMSLPUpstreamError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

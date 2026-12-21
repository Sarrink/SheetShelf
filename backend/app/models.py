"""Pydantic models for IMSLP search and work metadata responses."""

from pydantic import BaseModel, Field


class SearchResult(BaseModel):
    page_title: str = Field(description="Exact IMSLP wiki page title.")
    title: str = Field(description="Work title without composer suffix.")
    composer: str | None = Field(default=None, description="Composer name if present in title.")
    snippet: str = Field(default="", description="Plain-text search snippet.")
    imslp_url: str = Field(description="Canonical IMSLP wiki URL for this work.")


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResult]


class EditionFile(BaseModel):
    file_id: str = Field(description="Numeric IMSLP file index ID.")
    description: str = Field(description="File link label (e.g. Complete Part).")
    pages: str | None = Field(default=None, description="Page count if listed (e.g. 15 pp.).")
    file_size: str | None = Field(default=None, description="File size if listed (e.g. 1.95MB).")
    imslp_download_url: str = Field(description="Official IMSLP download URL to open in the user's browser.")


class EditionGroup(BaseModel):
    edition_id: str = Field(description="Primary identifier for this edition group (first file ID).")
    section: str = Field(description="Exact IMSLP tab label (e.g. Full Scores, Parts).")
    subsection: str | None = Field(default=None, description="Subheading inside the section (e.g. Violin Solo).")
    editor: str | None = Field(default=None, description="Editor info from edition table.")
    publisher: str | None = Field(default=None, description="Publisher info from edition table.")
    copyright: str | None = Field(default=None, description="Copyright status if listed.")
    thumbnail_url: str | None = Field(default=None, description="Cover or first-page preview thumbnail URL.")
    files: list[EditionFile] = Field(description="One or more downloadable PDF files belonging to this edition.")


class WorkMetadata(BaseModel):
    page_title: str
    title: str
    composer: str | None = None
    opus_catalogue: str | None = None
    key: str | None = None
    movements: str | None = None
    year_of_composition: str | None = None
    first_publication: str | None = None
    instrumentation: str | None = None
    piece_style: str | None = None
    imslp_url: str


class WorkDetailsResponse(BaseModel):
    metadata: WorkMetadata
    editions: list[EditionGroup]

# SheetShelf

A cross-device sheet music library and PDF annotator inspired by Zotero and forScore, using **Google Drive** (`drive.file` scope) as your own storage backend, **IndexedDB** for offline caching, and **IMSLP** for automatic metadata lookup. Vibecoded for personal use. Access at <https://sarrink.xyz/SheetShelf/>.

## Project Structure

- **`backend/` (Python + FastAPI)** — Stateless API for IMSLP search & metadata parsing (no database, no user tokens):
  - `GET /api/health` — Health check.
  - `GET /api/imslp/search?q=...&limit=20` — Searches IMSLP via `api.php` (filters out `#REDIRECT` pages).
  - `GET /api/imslp/work?page=...` — Parses work metadata and sheet music edition links (excludes audio recordings).
  - Because IMSLP gates automated PDF downloads behind a JavaScript verification redirect, the backend returns official `Special:ImagefromIndex/<file_id>` URLs (**Option 2**). A companion browser extension for true 1-click saving can be added later.
- **`frontend/` (React + TypeScript + Vite PWA)** — Sheet music library, IMSLP search & attach flow, manual PDF upload, Google Drive sync, `PDF.js` virtualized reader (single & two-page spread), Surface Pen / Apple Pencil / S-Pen annotation overlay (`perfect-freehand`) with layers & undo, and flattened PDF export (`pdf-lib`).

## Running Locally

### 1. Start the FastAPI Backend

```powershell
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

Interactive API docs: `http://localhost:8000/docs`.

Run backend tests:

```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

### 2. Start the Frontend PWA

In a new PowerShell window (with `fnm` / Node.js LTS installed):

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite automatically proxies `/api/*` requests to `http://127.0.0.1:8000`.

## Enabling Google Drive Sync

The app works immediately in **Local Mode** (IndexedDB) without any Google credentials. To enable cross-device Google Drive sync:

1. Go to the [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Enable the **Google Drive API**.
3. Configure the **OAuth consent screen** (External, Testing mode is fine for personal use) and add the non-sensitive scope:
   - `https://www.googleapis.com/auth/drive.file`
4. Create an **OAuth 2.0 Client ID** (Application type: **Web application**).
5. Add **Authorized JavaScript origins**:
   - `http://localhost:5173` (for local dev)
   - `https://your-domain.com` (for production)
6. Copy `frontend/.env.example` to `frontend/.env` and set:
   ```env
   VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ```
7. Restart `npm run dev` and click **Connect Google Drive** in the app header.

Files are stored in your Google Drive under:
```text
My Drive/SheetShelf/
  library.json
  scores/<score-id>.pdf
  annotations/<score-id>.json
```

## Deploying on a DigitalOcean Droplet (Caddy + FastAPI)

1. Build the frontend: `cd frontend && npm run build` (outputs static files to `frontend/dist/`).
2. Run FastAPI with `uvicorn app.main:app --host 127.0.0.1 --port 8000` (via `systemd` or Docker).
3. Configure Caddy:
   ```caddyfile
   your-domain.com {
       handle /api/* {
           reverse_proxy 127.0.0.1:8000
       }
       handle {
           root * /srv/music-manager/frontend/dist
           try_files {path} /index.html
           file_server
       }
   }
   ```

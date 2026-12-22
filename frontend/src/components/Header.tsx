import {
  Cloud,
  CloudOff,
  HardDrive,
  Library,
  Loader2,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import type { AppView } from "../types";

interface HeaderProps {
  view: AppView;
  onChangeView: (view: AppView) => void;
  googleConfigured: boolean;
  driveConnected: boolean;
  wasConnected?: boolean;
  syncing: boolean;
  onConnectDrive: () => void;
  onDisconnectDrive: () => void;
  onSyncNow: () => void;
  onShowDriveHelp: () => void;
  cachedCount: number;
  onOpenStorage: () => void;
}

export function Header({
  view,
  onChangeView,
  googleConfigured,
  driveConnected,
  wasConnected,
  syncing,
  onConnectDrive,
  onDisconnectDrive,
  onSyncNow,
  onShowDriveHelp,
  cachedCount,
  onOpenStorage,
}: HeaderProps) {
  const navItems: { id: AppView; label: string; icon: typeof Library }[] = [
    { id: "library", label: "Library", icon: Library },
    { id: "imslp", label: "IMSLP Search", icon: Search },
    { id: "upload", label: "Upload PDF", icon: Upload },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={() => onChangeView("library")}
          className="flex items-center gap-2.5 rounded-lg text-left transition hover:opacity-80"
          title="Go to Library"
        >
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="h-8 w-8 rounded-lg" />
          <div>
            <h1 className="text-base font-bold leading-tight text-slate-900">
              SheetShelf
            </h1>
            <p className="hidden text-xs text-slate-500 sm:block">
              Sheet music library &amp; annotator
            </p>
          </div>
        </button>

        <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = view === id;
            return (
              <button
                key={id}
                onClick={() => onChangeView(id)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenStorage}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            title="Manage locally cached PDFs on this device"
          >
            <HardDrive className="h-3.5 w-3.5 text-slate-500" />
            <span className="hidden sm:inline">Storage</span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] font-semibold text-slate-600">
              {cachedCount}
            </span>
          </button>

          {!googleConfigured ? (
            <button
              onClick={onShowDriveHelp}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              title="Click to see how to enable Google Drive sync"
            >
              <HardDrive className="h-3.5 w-3.5 text-slate-500" />
              <span>Local Mode</span>
            </button>
          ) : driveConnected ? (
            <>
              <button
                onClick={onSyncNow}
                disabled={syncing}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                title="Sync library with Google Drive"
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{syncing ? "Syncing..." : "Drive Synced"}</span>
              </button>
              <button
                onClick={onDisconnectDrive}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                title="Sign out of Google Drive"
              >
                <CloudOff className="h-4 w-4" />
              </button>
            </>
          ) : (
            <button
              onClick={onConnectDrive}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>
                {wasConnected ? "Reconnect Drive" : "Connect Google Drive"}
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

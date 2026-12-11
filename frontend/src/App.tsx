import { Component, type ErrorInfo, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { ApiError } from "@/api/client";
import { AppShell } from "@/components/layout/AppShell";
import { LibraryPage } from "@/pages/LibraryPage";
import { MiniPlayerWindow } from "@/pages/MiniPlayerWindow";
import { PlaylistDetailPage } from "@/pages/PlaylistDetailPage";
import { PlaylistsPage } from "@/pages/PlaylistsPage";
import { QueuePage } from "@/pages/QueuePage";
import { SettingsPage } from "@/pages/SettingsPage";
import { ToolsPage } from "@/pages/ToolsPage";

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Flacify UI ErrorBoundary caught:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/10 bg-zinc-900/90 p-6 space-y-3 text-center">
            <h2 className="text-base font-semibold text-white">
              Something went wrong
            </h2>
            <p className="text-xs text-zinc-400 break-words">
              {this.state.error.message || "Unexpected rendering error"}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-black hover:bg-emerald-400 cursor-pointer"
            >
              Recover View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: (failureCount, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          return false;
        }
        return failureCount < 5;
      },
      retryDelay: (attemptIndex) => Math.min(1000 * (attemptIndex + 1), 3000),
      refetchOnWindowFocus: false,
    },
  },
});

function isMiniPlayerTauriWindow(): boolean {
  if (typeof window === "undefined") return false;
  const tauriLabel = (
    window as unknown as {
      __TAURI_INTERNALS__?: {
        metadata?: { currentWindow?: { label?: string } };
      };
    }
  ).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
  if (tauriLabel === "mini") return true;
  return (
    new URLSearchParams(window.location.search).get("window") === "mini" ||
    window.location.pathname === "/mini"
  );
}

export function App() {
  const isMiniWindow = isMiniPlayerTauriWindow();

  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {isMiniWindow ? (
          <MiniPlayerWindow />
        ) : (
          <BrowserRouter>
            <Routes>
              <Route path="/mini" element={<MiniPlayerWindow />} />
              <Route element={<AppShell />}>
                <Route path="/" element={<QueuePage />} />
                <Route path="/playlists" element={<PlaylistsPage />} />
                <Route
                  path="/playlists/:playlistId"
                  element={<PlaylistDetailPage />}
                />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/tools" element={<ToolsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </BrowserRouter>
        )}
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}

export default App;

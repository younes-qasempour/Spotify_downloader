import { useEffect, useRef, useState } from "react";
import {
  Disc3,
  Eye,
  Loader2,
  Maximize2,
  Minus,
  Pause,
  Pin,
  PinOff,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { apiUrl } from "@/api/client";
import { MiniPlayerStudioTabs } from "@/components/player/MiniPlayerStudioTabs";
import { SpectrumVisualizerCanvas } from "@/components/player/SpectrumVisualizerCanvas";
import { QualityBadge } from "@/components/ui/badge";
import {
  exitDesktopMiniPlayer,
  minimizeDesktopWindow,
  resizeDesktopMiniPlayer,
  setDesktopAlwaysOnTop,
  setDesktopMiniOpacity,
  startDesktopResizeDragging,
  startDesktopWindowDragging,
  type DesktopResizeDirection,
} from "@/lib/desktop";
import {
  handleSpotifyPlaybackShortcut,
  isTextInputTarget,
} from "@/lib/spotifyShortcuts";
import { cn, formatDuration } from "@/lib/utils";
import { useAppStore } from "@/stores/appStore";
import { usePlayerStore } from "@/stores/playerStore";

const STORAGE_KEY = "flacify.miniPlayer.v1";
const PREFS_STORAGE_KEY = "flacify.miniPlayer.prefs.v1";

const MIN_WIDTH = 210;
const MAX_WIDTH = 920;
const MIN_HEIGHT = 56;
const MAX_HEIGHT = 900;

export type MiniOnTopMode = "never" | "always" | "while_playing";

interface MiniPlayerPrefs {
  onTopMode: MiniOnTopMode;
  opacity: number;
}

const OPACITY_STEPS = [1, 0.85, 0.7, 0.55] as const;
const ON_TOP_CYCLE: MiniOnTopMode[] = ["never", "always", "while_playing"];
const ON_TOP_LABELS: Record<MiniOnTopMode, string> = {
  never: "On Top: Off",
  always: "On Top: Always",
  while_playing: "On Top: While Playing",
};

function loadMiniPrefs(): MiniPlayerPrefs {
  if (typeof window === "undefined") return { onTopMode: "always", opacity: 1 };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { onTopMode: "always", opacity: 1 };
    const parsed = JSON.parse(raw) as Partial<MiniPlayerPrefs>;
    const mode: MiniOnTopMode =
      parsed.onTopMode === "never" ||
      parsed.onTopMode === "always" ||
      parsed.onTopMode === "while_playing"
        ? parsed.onTopMode
        : "always";
    const op =
      typeof parsed.opacity === "number" &&
      parsed.opacity >= 0.4 &&
      parsed.opacity <= 1
        ? parsed.opacity
        : 1;
    return { onTopMode: mode, opacity: op };
  } catch {
    return { onTopMode: "always", opacity: 1 };
  }
}

function saveMiniPrefs(prefs: MiniPlayerPrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}

export interface MiniPlayerGeometry {
  width: number;
  height: number;
  x: number;
  y: number;
}

const DEFAULT_GEOMETRY: MiniPlayerGeometry = {
  width: 256,
  height: 64,
  x: 32,
  y: 72,
};

const PRESETS = [
  { id: "tiny", label: "Tiny", width: 256, height: 64 },
  { id: "micro", label: "Micro", width: 328, height: 114 },
  { id: "card", label: "Art", width: 320, height: 360 },
  { id: "studio", label: "Studio", width: 420, height: 560 },
] as const;

export function loadSavedMiniGeometry(): MiniPlayerGeometry {
  if (typeof window === "undefined") return DEFAULT_GEOMETRY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_GEOMETRY;
    const parsed = JSON.parse(raw) as Partial<MiniPlayerGeometry>;
    const w = Math.max(
      MIN_WIDTH,
      Math.min(MAX_WIDTH, Number(parsed.width) || DEFAULT_GEOMETRY.width)
    );
    const h = Math.max(
      MIN_HEIGHT,
      Math.min(MAX_HEIGHT, Number(parsed.height) || DEFAULT_GEOMETRY.height)
    );
    const maxX = Math.max(16, window.innerWidth - w - 16);
    const maxY = Math.max(16, window.innerHeight - h - 16);
    const x = Math.max(12, Math.min(maxX, Number(parsed.x) || maxX));
    const y = Math.max(12, Math.min(maxY, Number(parsed.y) || maxY));
    return { width: w, height: h, x, y };
  } catch {
    return DEFAULT_GEOMETRY;
  }
}

function saveMiniGeometry(geo: MiniPlayerGeometry): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(geo));
  } catch {
    // Ignore quota errors
  }
}

interface MiniPlayerProps {
  mode: "desktop" | "web";
  isRemoteWindow?: boolean;
}

export function MiniPlayer({ mode, isRemoteWindow = false }: MiniPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [geo, setGeo] = useState<MiniPlayerGeometry>(() => loadSavedMiniGeometry());
  const [measuredSize, setMeasuredSize] = useState({
    width: geo.width,
    height: geo.height,
  });

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const currentTimeSec = usePlayerStore((s) => s.currentTimeSec);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeatMode = usePlayerStore((s) => s.repeatMode);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const seek = usePlayerStore((s) => s.seek);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);

  const setMiniPlayerOpen = useAppStore((s) => s.setMiniPlayerOpen);
  const ambientColor = useAppStore((s) => s.ambientColor);

  const [prefs, setPrefs] = useState<MiniPlayerPrefs>(() => loadMiniPrefs());
  const [hovered, setHovered] = useState(false);
  const [statusPill, setStatusPill] = useState<string | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const showStatusPill = (text: string) => {
    setStatusPill(text);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusPill(null);
      statusTimerRef.current = null;
    }, 1400);
  };

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const cycleOnTopMode = () => {
    setPrefs((prev) => {
      const idx = ON_TOP_CYCLE.indexOf(prev.onTopMode);
      const nextMode = ON_TOP_CYCLE[(idx + 1) % ON_TOP_CYCLE.length];
      const next = { ...prev, onTopMode: nextMode };
      saveMiniPrefs(next);
      showStatusPill(ON_TOP_LABELS[nextMode]);
      return next;
    });
  };

  const cycleOpacity = () => {
    setPrefs((prev) => {
      const idx = OPACITY_STEPS.findIndex(
        (v) => Math.abs(v - prev.opacity) < 0.02
      );
      const nextOp = OPACITY_STEPS[(idx + 1) % OPACITY_STEPS.length];
      const next = { ...prev, opacity: nextOp };
      saveMiniPrefs(next);
      showStatusPill(`Opacity: ${Math.round(nextOp * 100)}%`);
      return next;
    });
  };

  const isDesktop = mode === "desktop";

  useEffect(() => {
    saveMiniGeometry(geo);
  }, [geo]);

  // Measure live dimensions so layout transitions cleanly between Micro / Art / Studio
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) {
        setMeasuredSize({ width: w, height: h });
        if (isDesktop) {
          setGeo((prev) =>
            prev.width === w && prev.height === h
              ? prev
              : { ...prev, width: w, height: h }
          );
        }
      }
    };

    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    updateSize();
    return () => observer.disconnect();
  }, [isDesktop]);

  // Sync PotPlayer-style Always-on-Top mode ("never" | "always" | "while_playing")
  useEffect(() => {
    if (!isDesktop) return;
    const effectiveOnTop =
      prefs.onTopMode === "always" ||
      (prefs.onTopMode === "while_playing" && isPlaying);
    void setDesktopAlwaysOnTop(effectiveOnTop);
  }, [isDesktop, prefs.onTopMode, isPlaying]);

  // Sync native Win32 window opacity (auto-restores to 100% on hover like PotPlayer)
  useEffect(() => {
    if (!isDesktop) return;
    const effectiveOpacity = hovered ? 1 : prefs.opacity;
    void setDesktopMiniOpacity(effectiveOpacity);
  }, [isDesktop, prefs.opacity, hovered]);

  const effectiveDuration = durationSec || currentTrack?.durationSec || 0;
  const progressPct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTimeSec / effectiveDuration) * 100))
      : 0;

  const tier: "tiny" | "micro" | "card" | "studio" =
    measuredSize.height < 96
      ? "tiny"
      : measuredSize.height < 220
        ? "micro"
        : measuredSize.height < 410
          ? "card"
          : "studio";

  // Keep viewport anchored at (0, 0) on mount and tier switches
  useEffect(() => {
    window.scrollTo(0, 0);
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [tier]);

  // Keyboard shortcuts inside Mini Player (Escape closes; Spotify playback shortcuts when in dedicated window)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextInputTarget(e.target)) return;

      if (e.key === "Escape") {
        e.preventDefault();
        if (isRemoteWindow) void exitDesktopMiniPlayer();
        else useAppStore.getState().setMiniPlayerOpen(false);
        return;
      }

      if (isRemoteWindow) {
        handleSpotifyPlaybackShortcut(e);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isRemoteWindow]);

  const applyPreset = (w: number, h: number) => {
    if (isDesktop) {
      setGeo((prev) => ({ ...prev, width: w, height: h }));
      void resizeDesktopMiniPlayer(w, h);
    } else {
      const maxX = Math.max(12, window.innerWidth - w - 12);
      const maxY = Math.max(12, window.innerHeight - h - 12);
      setGeo((prev) => ({
        width: w,
        height: h,
        x: Math.max(12, Math.min(maxX, prev.x)),
        y: Math.max(12, Math.min(maxY, prev.y)),
      }));
    }
  };

  // Web floating drag & desktop window drag
  const handleWebHeaderDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, a")) return;
    if (isDesktop) {
      void startDesktopWindowDragging();
      return;
    }
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initGeo = { ...geo };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const maxX = Math.max(8, window.innerWidth - initGeo.width - 8);
      const maxY = Math.max(8, window.innerHeight - initGeo.height - 8);
      setGeo((prev) => ({
        ...prev,
        x: Math.max(8, Math.min(maxX, initGeo.x + dx)),
        y: Math.max(8, Math.min(maxY, initGeo.y + dy)),
      }));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleEdgeResizeDown =
    (dir: DesktopResizeDirection) => (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      if (isDesktop) {
        void startDesktopResizeDragging(dir);
        return;
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const init = { ...geo };

      const hasW = dir.includes("West");
      const hasE = dir.includes("East");
      const hasN = dir.includes("North");
      const hasS = dir.includes("South");

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;

        let nextW = init.width;
        let nextH = init.height;
        let nextX = init.x;
        let nextY = init.y;

        if (hasE) {
          nextW = Math.max(
            MIN_WIDTH,
            Math.min(window.innerWidth - init.x - 8, init.width + dx)
          );
        } else if (hasW) {
          const proposedW = Math.max(
            MIN_WIDTH,
            Math.min(init.x + init.width - 8, init.width - dx)
          );
          nextX = init.x + (init.width - proposedW);
          nextW = proposedW;
        }

        if (hasS) {
          nextH = Math.max(
            MIN_HEIGHT,
            Math.min(window.innerHeight - init.y - 8, init.height + dy)
          );
        } else if (hasN) {
          const proposedH = Math.max(
            MIN_HEIGHT,
            Math.min(init.y + init.height - 8, init.height - dy)
          );
          nextY = init.y + (init.height - proposedH);
          nextH = proposedH;
        }

        setGeo({ width: nextW, height: nextH, x: nextX, y: nextY });
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

  const handleVolumeWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    setVolume((muted ? 0 : volume) + delta);
  };

  const coverSrc = currentTrack?.coverUrl
    ? currentTrack.coverUrl.startsWith("http")
      ? currentTrack.coverUrl
      : apiUrl(currentTrack.coverUrl)
    : "";

  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    setCoverFailed(false);
  }, [coverSrc]);

  const [r, g, b] = ambientColor;

  const artSize = Math.max(
    68,
    Math.min(184, measuredSize.height - 216, measuredSize.width - 72)
  );

  const renderScrubber = (trackHeightClass: string, ariaLabel: string) => (
    <div className="flex items-center gap-2">
      <span className="w-8 text-right text-[10px] font-mono tabular-nums text-zinc-400">
        {formatDuration(currentTimeSec, false)}
      </span>
      <div className="group relative flex-1 h-4 flex items-center">
        <div
          className={cn(
            "w-full rounded-full bg-white/14 overflow-hidden transition-[height] duration-150 group-hover:h-1.5",
            trackHeightClass
          )}
        >
          <div
            className="h-full bg-emerald-bright rounded-full transition-[width] duration-75"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        {currentTrack && effectiveDuration > 0 && (
          <div
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_8px_rgba(30,215,96,0.95)] opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100 transition-all duration-150"
            style={{ left: `calc(${progressPct}% - 5px)` }}
          />
        )}
        <input
          type="range"
          min={0}
          max={effectiveDuration || 100}
          step={0.5}
          value={currentTimeSec}
          disabled={!currentTrack || effectiveDuration <= 0}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label={ariaLabel}
          className="absolute inset-0 w-full opacity-0 cursor-pointer"
        />
      </div>
      <span className="w-8 text-[10px] font-mono tabular-nums text-zinc-400">
        {formatDuration(effectiveDuration, false)}
      </span>
    </div>
  );

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={
        isDesktop
          ? undefined
          : {
              width: geo.width,
              height: geo.height,
              left: geo.x,
              top: geo.y,
            }
      }
      className={cn(
        "flex flex-col overflow-hidden bg-panel text-zinc-100 select-none",
        isDesktop
          ? "fixed inset-0 h-full w-full border border-white/[0.12]"
          : "fixed z-50 rounded-2xl border border-white/15 shadow-[0_24px_70px_-10px_rgba(0,0,0,0.9)]"
      )}
    >
      {/* Dynamic Ambient Artwork Backdrop */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(420px circle at 18% 0%, rgba(${r}, ${g}, ${b}, 0.24), rgba(9, 10, 15, 0.96) 72%)`,
        }}
      />

      {/* Brief Mode Status Pill (PotPlayer On-Top / Opacity feedback) */}
      {statusPill && (
        <div className="pointer-events-none absolute left-1/2 top-1.5 z-40 -translate-x-1/2 rounded-full border border-emerald-500/35 bg-zinc-950/95 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300 shadow-lg whitespace-nowrap">
          {statusPill}
        </div>
      )}

      {/* 8-Direction Resize Handles */}
      {(
        [
          ["North", "inset-x-3 top-0 h-1 cursor-ns-resize"],
          ["South", "inset-x-3 bottom-0 h-1.5 cursor-ns-resize"],
          ["West", "inset-y-3 left-0 w-1.5 cursor-ew-resize"],
          ["East", "inset-y-3 right-0 w-1.5 cursor-ew-resize"],
          ["NorthWest", "top-0 left-0 h-3 w-3 cursor-nwse-resize"],
          ["NorthEast", "top-0 right-0 h-3 w-3 cursor-nesw-resize"],
          ["SouthWest", "bottom-0 left-0 h-3 w-3 cursor-nesw-resize"],
          ["SouthEast", "bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize"],
        ] as Array<[DesktopResizeDirection, string]>
      ).map(([dir, posCls]) => (
        <div
          key={dir}
          onPointerDown={handleEdgeResizeDown(dir)}
          className={cn("absolute z-40", posCls)}
        />
      ))}

      {/* Subtle Bottom-Right Resize Grip */}
      <div className="pointer-events-none absolute bottom-1 right-1 z-30 flex items-end justify-end opacity-40">
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 text-zinc-400">
          <path
            d="M9 1L1 9M9 5L5 9"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Header / Drag Region (Hidden in Ultra-Tiny mode to maximize space) */}
      {tier !== "tiny" && (
        <div
          data-tauri-drag-region={isDesktop ? true : undefined}
          onPointerDown={handleWebHeaderDrag}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest("button, input, a")) return;
            if (isRemoteWindow) void exitDesktopMiniPlayer();
            else setMiniPlayerOpen(false);
          }}
          className="relative z-20 flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-white/[0.08] bg-black/40 px-2 cursor-grab active:cursor-grabbing"
        >
          <div
            data-tauri-drag-region={isDesktop ? true : undefined}
            className="flex items-center gap-1.5 min-w-0"
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full shrink-0",
                isPlaying
                  ? "bg-emerald-bright shadow-[0_0_8px_rgba(30,215,96,0.9)] animate-pulse"
                  : "bg-zinc-500"
              )}
            />

            {/* Size Presets (single compact cycle button when window is narrow so icons never overlap) */}
            {measuredSize.width < 305 ? (
              <button
                type="button"
                onClick={() => {
                  const idx = PRESETS.findIndex((p) => p.id === tier);
                  const next = PRESETS[(idx + 1) % PRESETS.length];
                  applyPreset(next.width, next.height);
                }}
                className="rounded-md bg-emerald-500/20 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/30 transition-colors cursor-pointer whitespace-nowrap"
                title="Click to cycle Mini Player size (Tiny → Micro → Art → Studio)"
              >
                {PRESETS.find((p) => p.id === tier)?.label ?? "Mini"} ▾
              </button>
            ) : (
              <div className="flex items-center gap-0.5 rounded-md bg-white/[0.05] p-0.5 border border-white/[0.07] overflow-hidden">
                {PRESETS.map((p) => {
                  const active = p.id === tier;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.width, p.height)}
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap",
                        active
                          ? "bg-emerald-500/25 text-emerald-300"
                          : "text-zinc-400 hover:text-zinc-200"
                      )}
                      title={`${p.label} (${p.width}×${p.height})`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {isDesktop ? (
              <>
                <button
                  type="button"
                  onClick={cycleOnTopMode}
                  className={cn(
                    "relative h-6 w-6 flex items-center justify-center rounded-md transition-colors cursor-pointer",
                    prefs.onTopMode === "always"
                      ? "text-emerald-300 bg-emerald-500/20"
                      : prefs.onTopMode === "while_playing"
                        ? "text-sky-300 bg-sky-500/20"
                        : "text-zinc-400 hover:bg-white/10 hover:text-white"
                  )}
                  title={`${ON_TOP_LABELS[prefs.onTopMode]} — Click to cycle: Off → Always → While Playing`}
                  aria-label="Cycle Always on Top Mode"
                >
                  {prefs.onTopMode === "never" ? (
                    <PinOff className="h-3.5 w-3.5" />
                  ) : (
                    <Pin className="h-3.5 w-3.5" />
                  )}
                  {prefs.onTopMode === "while_playing" && (
                    <span
                      className={cn(
                        "absolute right-0.5 bottom-0.5 h-1.5 w-1.5 rounded-full",
                        isPlaying ? "bg-sky-400" : "bg-zinc-500"
                      )}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={cycleOpacity}
                  className={cn(
                    "h-6 w-6 flex items-center justify-center rounded-md transition-colors cursor-pointer",
                    prefs.opacity < 1
                      ? "text-amber-300 bg-amber-500/15"
                      : "text-zinc-400 hover:bg-white/10 hover:text-white"
                  )}
                  title={`Window Opacity: ${Math.round(prefs.opacity * 100)}% (Click to cycle)`}
                  aria-label="Cycle Window Opacity"
                >
                  <Eye className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void minimizeDesktopWindow()}
                  className="h-6 w-6 flex items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                  title="Minimize"
                  aria-label="Minimize Window"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
              </>
            ) : null}

            <button
              type="button"
              onClick={() => {
                if (isRemoteWindow) void exitDesktopMiniPlayer();
                else setMiniPlayerOpen(false);
              }}
              className="h-6 w-6 flex items-center justify-center rounded-md text-zinc-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              title="Close Mini Player"
              aria-label="Close Mini Player"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area by Size Tier */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden">
        {tier === "tiny" ? (
          /* ULTRA-TINY STRIP TIER (< 96px height, down to 210x56) */
          <div
            data-tauri-drag-region={isDesktop ? true : undefined}
            onPointerDown={handleWebHeaderDrag}
            onWheel={handleVolumeWheel}
            className="group/tiny relative flex-1 min-h-0 flex items-center justify-between gap-2 px-2.5 pb-1 cursor-grab active:cursor-grabbing"
          >
            {/* Left: Compact Cover + Track Info */}
            <div className="flex items-center gap-2 min-w-0 flex-1 pointer-events-none">
              <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-elevated border border-white/10 shadow">
                {coverSrc && !coverFailed ? (
                  <img
                    src={coverSrc}
                    alt={currentTrack?.title || "Cover"}
                    onError={() => setCoverFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-zinc-500">
                    <Disc3
                      className={cn(
                        "h-4 w-4",
                        isPlaying && "animate-spin text-emerald-400"
                      )}
                    />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-white leading-tight">
                  {currentTrack ? currentTrack.title : "Ready to Play"}
                </div>
                <div className="truncate text-[10px] text-zinc-400 leading-tight mt-0.5">
                  {currentTrack ? currentTrack.artist : "Flacify Mini"}
                </div>
              </div>
            </div>

            {/* Right: Compact Transport Controls */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={prevTrack}
                disabled={!currentTrack}
                className="rounded-md p-1 text-zinc-300 hover:text-white disabled:opacity-40 cursor-pointer"
                title="Previous (Ctrl+Left)"
              >
                <SkipBack className="h-3.5 w-3.5 fill-current" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                disabled={!currentTrack}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-black hover:scale-105 active:scale-95 transition-transform disabled:opacity-40 cursor-pointer shadow"
                title={isPlaying ? "Pause (Space)" : "Play (Space)"}
              >
                {isBuffering ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
                )}
              </button>
              <button
                type="button"
                onClick={nextTrack}
                disabled={!currentTrack}
                className="rounded-md p-1 text-zinc-300 hover:text-white disabled:opacity-40 cursor-pointer"
                title="Next (Ctrl+Right)"
              >
                <SkipForward className="h-3.5 w-3.5 fill-current" />
              </button>
            </div>

            {/* Top-Right Compact Utility Overlay (PotPlayer Pin, Opacity, Expand, Close) */}
            <div className="absolute right-1 top-0.5 z-30 flex items-center gap-0.5 rounded-md bg-zinc-950/85 px-1 py-0.5 border border-white/10 opacity-0 group-hover/tiny:opacity-100 transition-opacity">
              {isDesktop && (
                <>
                  <button
                    type="button"
                    onClick={cycleOnTopMode}
                    className={cn(
                      "relative h-5 w-5 flex items-center justify-center rounded transition-colors cursor-pointer",
                      prefs.onTopMode === "always"
                        ? "text-emerald-300 bg-emerald-500/20"
                        : prefs.onTopMode === "while_playing"
                          ? "text-sky-300 bg-sky-500/20"
                          : "text-zinc-400 hover:text-white"
                    )}
                    title={`${ON_TOP_LABELS[prefs.onTopMode]} (Click to cycle)`}
                  >
                    {prefs.onTopMode === "never" ? (
                      <PinOff className="h-3 w-3" />
                    ) : (
                      <Pin className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={cycleOpacity}
                    className={cn(
                      "h-5 w-5 flex items-center justify-center rounded transition-colors cursor-pointer",
                      prefs.opacity < 1
                        ? "text-amber-300 bg-amber-500/20"
                        : "text-zinc-400 hover:text-white"
                    )}
                    title={`Opacity: ${Math.round(prefs.opacity * 100)}%`}
                  >
                    <Eye className="h-3 w-3" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => applyPreset(PRESETS[1].width, PRESETS[1].height)}
                className="h-5 w-5 flex items-center justify-center rounded text-zinc-400 hover:text-white cursor-pointer"
                title="Expand to Micro (328×114)"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isRemoteWindow) void exitDesktopMiniPlayer();
                  else setMiniPlayerOpen(false);
                }}
                className="h-5 w-5 flex items-center justify-center rounded text-zinc-400 hover:text-red-300 cursor-pointer"
                title="Close Mini Player"
              >
                <X className="h-3 w-3" />
              </button>
            </div>

            {/* Bottom Edge Interactive Scrubber Bar */}
            <div className="group/bar absolute inset-x-0 bottom-0 h-2 flex items-end">
              <div className="w-full h-[3px] group-hover/bar:h-[5px] bg-white/12 transition-[height]">
                <div
                  className="h-full bg-emerald-bright"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={effectiveDuration || 100}
                step={0.5}
                value={currentTimeSec}
                disabled={!currentTrack || effectiveDuration <= 0}
                onChange={(e) => seek(Number(e.target.value))}
                aria-label="Seek"
                className="absolute inset-0 w-full opacity-0 cursor-pointer"
              />
            </div>
          </div>
        ) : tier === "micro" ? (
          /* MICRO STRIP TIER (96..219px height) */
          <div className="flex-1 min-h-0 flex flex-col justify-between px-3 py-2 overflow-hidden">
            <div className="flex items-center justify-between gap-2.5 min-w-0 flex-1">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-elevated border border-white/10 shadow-md">
                  {coverSrc && !coverFailed ? (
                    <img
                      src={coverSrc}
                      alt={currentTrack?.title || "Cover"}
                      onError={() => setCoverFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Disc3
                        className={cn(
                          "h-5 w-5",
                          isPlaying && "animate-spin text-emerald-400"
                        )}
                      />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-sm font-semibold text-white">
                      {currentTrack ? currentTrack.title : "Ready to Play"}
                    </span>
                    {currentTrack?.qualityBadge && measuredSize.width >= 300 && (
                      <QualityBadge
                        badge={currentTrack.qualityBadge}
                        className="shrink-0 text-[9px] px-1.5 py-0"
                      />
                    )}
                  </div>
                  <div className="truncate text-xs text-zinc-400">
                    {currentTrack ? currentTrack.artist : "Select any track"}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={prevTrack}
                  disabled={!currentTrack}
                  className="rounded-lg p-1.5 text-zinc-300 hover:text-white disabled:opacity-40 cursor-pointer"
                  title="Previous"
                >
                  <SkipBack className="h-4 w-4 fill-current" />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!currentTrack}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:scale-105 active:scale-95 transition-transform disabled:opacity-40 cursor-pointer shadow"
                  title={isPlaying ? "Pause (Space)" : "Play (Space)"}
                >
                  {isBuffering ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current translate-x-[1px]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={nextTrack}
                  disabled={!currentTrack}
                  className="rounded-lg p-1.5 text-zinc-300 hover:text-white disabled:opacity-40 cursor-pointer"
                  title="Next"
                >
                  <SkipForward className="h-4 w-4 fill-current" />
                </button>
              </div>
            </div>

            {/* Bottom edge scrubber */}
            <div className="shrink-0 pt-1">
              {renderScrubber("h-1", "Seek")}
            </div>
          </div>
        ) : (
          /* ART CARD (230..419px) OR STUDIO DECK (>= 420px) */
          <>
            <div
              className={cn(
                "flex flex-col",
                tier === "card"
                  ? "flex-1 min-h-0 justify-between px-3.5 pt-2.5 pb-3 gap-2 overflow-hidden"
                  : "shrink-0 px-3.5 pt-2.5 pb-2.5 gap-2.5"
              )}
            >
              {/* Artwork + Title/Spectrum Row */}
              <div
                onWheel={handleVolumeWheel}
                className={cn(
                  "flex items-center",
                  tier === "card"
                    ? "flex-1 min-h-0 flex-col justify-center gap-2 overflow-hidden"
                    : "gap-3"
                )}
              >
                <div
                  style={
                    tier === "card"
                      ? { width: artSize, height: artSize }
                      : undefined
                  }
                  className={cn(
                    "relative overflow-hidden rounded-2xl bg-elevated border border-white/10 shadow-xl shrink-0",
                    tier === "studio" && "h-[72px] w-[72px]"
                  )}
                >
                  {coverSrc && !coverFailed ? (
                    <img
                      src={coverSrc}
                      alt={currentTrack?.title || "Album Art"}
                      onError={() => setCoverFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Disc3
                        className={cn(
                          "h-9 w-9",
                          isPlaying && "animate-spin text-emerald-400"
                        )}
                      />
                    </div>
                  )}
                  {tier === "card" && artSize >= 96 && (
                    <div className="absolute inset-x-2 bottom-1.5 h-7 opacity-90">
                      <SpectrumVisualizerCanvas isPlaying={isPlaying} barCount={22} />
                    </div>
                  )}
                </div>

                <div
                  className={cn(
                    "min-w-0 w-full",
                    tier === "card" ? "shrink-0 text-center" : "flex-1"
                  )}
                >
                  <div
                    className={cn(
                      "flex items-center gap-2 min-w-0",
                      tier === "card" && "justify-center"
                    )}
                  >
                    <h2 className="text-sm font-bold text-white truncate">
                      {currentTrack ? currentTrack.title : "Ready to Play"}
                    </h2>
                    {currentTrack?.qualityBadge && measuredSize.width >= 300 && (
                      <QualityBadge
                        badge={currentTrack.qualityBadge}
                        className="shrink-0 text-[9px] px-1.5 py-0"
                      />
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 truncate mt-0.5">
                    {currentTrack
                      ? currentTrack.artist
                      : "Pick any downloaded track from Library"}
                  </p>

                  {tier === "studio" && (
                    <div className="mt-2 h-6 w-full">
                      <SpectrumVisualizerCanvas isPlaying={isPlaying} barCount={28} />
                    </div>
                  )}
                </div>
              </div>

              {/* Scrubber */}
              <div className="shrink-0">
                {renderScrubber("h-1.5", "Seek track position")}
              </div>

              {/* Transport + Volume */}
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleShuffle}
                    className={cn(
                      "rounded-lg p-1.5 transition-colors cursor-pointer",
                      shuffle
                        ? "text-emerald-bright bg-emerald-500/15"
                        : "text-zinc-400 hover:text-white"
                    )}
                    title="Shuffle"
                  >
                    <Shuffle className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={prevTrack}
                    disabled={!currentTrack}
                    className="rounded-lg p-1.5 text-zinc-300 hover:text-white disabled:opacity-40 cursor-pointer"
                    title="Previous"
                  >
                    <SkipBack className="h-4 w-4 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    disabled={!currentTrack}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:scale-105 active:scale-95 transition-transform disabled:opacity-40 cursor-pointer shadow-lg"
                    title={isPlaying ? "Pause (Space)" : "Play (Space)"}
                  >
                    {isBuffering ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : isPlaying ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 fill-current translate-x-[1px]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={nextTrack}
                    disabled={!currentTrack}
                    className="rounded-lg p-1.5 text-zinc-300 hover:text-white disabled:opacity-40 cursor-pointer"
                    title="Next"
                  >
                    <SkipForward className="h-4 w-4 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={cycleRepeat}
                    className={cn(
                      "rounded-lg p-1.5 transition-colors cursor-pointer",
                      repeatMode !== "off"
                        ? "text-emerald-bright bg-emerald-500/15"
                        : "text-zinc-400 hover:text-white"
                    )}
                    title={`Repeat: ${repeatMode}`}
                  >
                    {repeatMode === "one" ? (
                      <Repeat1 className="h-3.5 w-3.5" />
                    ) : (
                      <Repeat className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {/* Volume Strip (scroll wheel also adjusts) */}
                <div
                  onWheel={handleVolumeWheel}
                  className="flex items-center gap-1.5 shrink-0"
                  title="Volume (Scroll wheel adjusts)"
                >
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="rounded-md p-1 text-zinc-400 hover:text-white cursor-pointer"
                    aria-label={muted ? "Unmute" : "Mute"}
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="h-3.5 w-3.5 text-zinc-500" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    aria-label="Mini player volume"
                    className="hidden min-[330px]:block w-16 accent-emerald-500 cursor-pointer h-1"
                  />
                </div>
              </div>
            </div>

            {tier === "studio" && <MiniPlayerStudioTabs />}
          </>
        )}
      </div>
    </div>
  );
}

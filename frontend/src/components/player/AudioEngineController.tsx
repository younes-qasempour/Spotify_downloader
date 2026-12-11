import { useEffect, useRef } from "react";
import { apiUrl } from "@/api/client";
import { api } from "@/api/endpoints";
import { audioEngine } from "@/lib/audioEngine";
import {
  emitToDesktopWindow,
  isDesktopApp,
  listenDesktopEvent,
  listenDesktopMediaControls,
  setDesktopTaskbarPlaybackState,
} from "@/lib/desktop";
import { handleSpotifyPlaybackShortcut } from "@/lib/spotifyShortcuts";
import { useAppStore } from "@/stores/appStore";
import { usePlayerStore } from "@/stores/playerStore";

export function AudioEngineController() {
  const wsStatus = useAppStore((s) => s.wsStatus);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const reloadNonce = usePlayerStore((s) => s.reloadNonce);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const seekRequest = usePlayerStore((s) => s.seekRequest);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const volumeHydrated = usePlayerStore((s) => s.volumeHydrated);
  const eq = usePlayerStore((s) => s.eq);

  const loadedKeyRef = useRef<string>("");
  const lastSeekSeqRef = useRef<number>(0);
  const volumePersistInitializedRef = useRef(false);
  const eqHydratedRef = useRef(false);
  const volumeConfigHydratedRef = useRef(false);

  // Hydrate initial EQ settings & saved player volume from backend config (retries on WS connect)
  useEffect(() => {
    if (eqHydratedRef.current && volumeConfigHydratedRef.current) return;
    let active = true;

    if (!eqHydratedRef.current) {
      void api.tools
        .getEq()
        .then((res) => {
          if (!active) return;
          eqHydratedRef.current = true;
          usePlayerStore
            .getState()
            .hydrateEq(res.config, res.presets, res.frequencies);
          audioEngine.applyEqualizer(res.config);
        })
        .catch(() => {
          // Ignore if backend is still booting; retries when wsStatus === "connected"
        });
    }

    if (!volumeConfigHydratedRef.current) {
      void api.settings
        .get()
        .then((res) => {
          if (!active) return;
          volumeConfigHydratedRef.current = true;
          const pct = Number(res.config.ui?.player_volume ?? 100);
          if (Number.isFinite(pct)) {
            usePlayerStore.getState().hydrateVolume(pct / 100);
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [wsStatus]);

  // Wire HTML5 audio element listeners -> Zustand store
  useEffect(() => {
    const audio = audioEngine.audio;

    const onTimeUpdate = () => {
      const nextTime = audio.currentTime || 0;
      const st = usePlayerStore.getState();
      if (Math.abs(nextTime - st.currentTimeSec) >= 0.2 || nextTime === 0) {
        st.setCurrentTime(nextTime);
      }
      if (st.isBuffering && (!audio.paused || audio.readyState >= 3)) {
        st.setBuffering(false);
      }
    };
    const onDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        usePlayerStore.getState().setDuration(audio.duration);
      }
    };
    const onPlaying = () => {
      const st = usePlayerStore.getState();
      st.setBuffering(false);
      st.setAudioError(null);
      if (!st.isPlaying) st.setPlaying(true);
    };
    const onPause = () => {
      const st = usePlayerStore.getState();
      if (st.isBuffering) st.setBuffering(false);
      if (!audio.ended && st.isPlaying && audio.src) {
        st.setPlaying(false);
      }
    };
    const onWaiting = () => {
      if (!audio.paused && audio.readyState < 3) {
        usePlayerStore.getState().setBuffering(true);
      }
    };
    const onCanPlay = () => {
      usePlayerStore.getState().setBuffering(false);
    };
    const onSeeked = () => {
      if (audio.paused || audio.readyState >= 3) {
        usePlayerStore.getState().setBuffering(false);
      }
    };
    const onEnded = () => {
      const st = usePlayerStore.getState();
      if (st.repeatMode === "one") {
        audio.currentTime = 0;
        void audioEngine.play().catch(() => {});
        return;
      }
      st.nextTrack();
    };
    const onError = () => {
      if (!audio.getAttribute("src")) return;
      const st = usePlayerStore.getState();
      st.setBuffering(false);
      st.setPlaying(false);
      st.setAudioError("Could not decode or stream audio file.");
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onDurationChange);
    audio.addEventListener("durationchange", onDurationChange);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("canplaythrough", onCanPlay);
    audio.addEventListener("seeked", onSeeked);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onDurationChange);
      audio.removeEventListener("durationchange", onDurationChange);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("canplaythrough", onCanPlay);
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, []);

  // Load new track audio source + update OS MediaSession metadata
  useEffect(() => {
    if (!currentTrack) {
      loadedKeyRef.current = "";
      audioEngine.releaseSource();
      if ("mediaSession" in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = "none";
      }
      return;
    }

    const nextKey = `${currentTrack.id}|${reloadNonce}`;
    if (loadedKeyRef.current !== nextKey) {
      loadedKeyRef.current = nextKey;
      const rawUrl = apiUrl(currentTrack.audioUrl);
      const srcUrl =
        reloadNonce > 0
          ? `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}v=${reloadNonce}`
          : rawUrl;
      audioEngine.loadAndPlay(srcUrl, usePlayerStore.getState().isPlaying);
    }

    if ("mediaSession" in navigator) {
      const cover = currentTrack.coverUrl
        ? currentTrack.coverUrl.startsWith("http")
          ? currentTrack.coverUrl
          : apiUrl(currentTrack.coverUrl)
        : undefined;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || "",
        artwork: cover
          ? [{ src: cover, sizes: "512x512", type: "image/jpeg" }]
          : [],
      });
    }
  }, [currentTrack, reloadNonce]);

  // Register MediaSession hardware / OS media key handlers
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => usePlayerStore.getState().setPlaying(true));
    ms.setActionHandler("pause", () =>
      usePlayerStore.getState().setPlaying(false)
    );
    ms.setActionHandler("previoustrack", () =>
      usePlayerStore.getState().prevTrack()
    );
    ms.setActionHandler("nexttrack", () =>
      usePlayerStore.getState().nextTrack()
    );
    ms.setActionHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        usePlayerStore.getState().seek(details.seekTime);
      }
    });
    ms.setActionHandler("seekbackward", (details) => {
      const offset = details.seekOffset ?? 10;
      const cur = usePlayerStore.getState().currentTimeSec;
      usePlayerStore.getState().seek(Math.max(0, cur - offset));
    });
    ms.setActionHandler("seekforward", (details) => {
      const offset = details.seekOffset ?? 10;
      const cur = usePlayerStore.getState().currentTimeSec;
      usePlayerStore.getState().seek(cur + offset);
    });
  }, []);

  // Sync play/pause transitions to audioEngine
  useEffect(() => {
    if (!currentTrack) return;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    }
    if (isPlaying) {
      if (audioEngine.audio.paused && audioEngine.audio.getAttribute("src")) {
        void audioEngine.play().catch((err) => {
          usePlayerStore
            .getState()
            .setAudioError(
              err instanceof Error ? err.message : "Playback blocked by browser."
            );
          usePlayerStore.getState().setPlaying(false);
        });
      }
    } else if (!audioEngine.audio.paused) {
      audioEngine.pause();
    }
  }, [currentTrack, isPlaying]);

  // Apply explicit seek requests
  useEffect(() => {
    if (!seekRequest || seekRequest.seq === lastSeekSeqRef.current) return;
    lastSeekSeqRef.current = seekRequest.seq;
    audioEngine.seek(seekRequest.timeSec);
  }, [seekRequest]);

  // Sync volume + persist ui.player_volume with debounce
  useEffect(() => {
    audioEngine.setVolume(volume, muted);
    if (!volumeHydrated) return;
    if (!volumePersistInitializedRef.current) {
      volumePersistInitializedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void api.settings
        .patch({ "ui.player_volume": Math.round((muted ? 0 : volume) * 100) })
        .catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [muted, volume, volumeHydrated]);

  // Apply zero-latency live 10-band Web Audio DSP on EQ updates
  useEffect(() => {
    if (eq.enabled) {
      audioEngine.ensureGraph();
    }
    audioEngine.applyEqualizer(eq);
  }, [eq]);

  // Global Spotify Desktop playback shortcuts (capture phase so Space never clicks focused buttons)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      handleSpotifyPlaybackShortcut(e);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Windows Taskbar Thumbnail Toolbar controls (Previous / Play-Pause / Next)
  useEffect(() => {
    let active = true;
    let cleanup = () => {};
    void listenDesktopMediaControls({
      onPrev: () => usePlayerStore.getState().prevTrack(),
      onToggle: () => usePlayerStore.getState().togglePlay(),
      onNext: () => usePlayerStore.getState().nextTrack(),
    }).then((fn) => {
      if (active) cleanup = fn;
      else fn();
    });
    return () => {
      active = false;
      cleanup();
    };
  }, []);

  useEffect(() => {
    void setDesktopTaskbarPlaybackState(isPlaying, Boolean(currentTrack)).catch(
      () => {}
    );
  }, [isPlaying, currentTrack]);

  // Multi-window Mini Player sync: push diffs to "mini" (avoid re-sending 5k+ queue on every tick)
  useEffect(() => {
    if (!isDesktopApp()) return;

    let lastQueue: unknown = null;
    let lastTrackId: string | null = null;
    let lastPlaying = false;
    let lastBuffering = false;
    let lastVol = -1;
    let lastMuted = false;
    let lastShuffle = false;
    let lastRepeat = "";
    let lastIndex = -1;
    let lastTickMs = 0;

    const pushFullState = () => {
      const st = usePlayerStore.getState();
      lastQueue = st.queue;
      lastTrackId = st.currentTrack?.id ?? null;
      lastPlaying = st.isPlaying;
      lastBuffering = st.isBuffering;
      lastVol = st.volume;
      lastMuted = st.muted;
      lastShuffle = st.shuffle;
      lastRepeat = st.repeatMode;
      lastIndex = st.currentIndex;
      lastTickMs = performance.now();
      void emitToDesktopWindow("mini", "flacify://player-state", {
        currentTrack: st.currentTrack,
        queue: st.queue,
        currentIndex: st.currentIndex,
        isPlaying: st.isPlaying,
        isBuffering: st.isBuffering,
        currentTimeSec: st.currentTimeSec,
        durationSec: st.durationSec,
        volume: st.volume,
        muted: st.muted,
        shuffle: st.shuffle,
        repeatMode: st.repeatMode,
      }).catch(() => {});
    };

    const pushDiffState = () => {
      if (!useAppStore.getState().miniPlayerOpen) return;
      const st = usePlayerStore.getState();
      const trackId = st.currentTrack?.id ?? null;
      const queueChanged = st.queue !== lastQueue;
      const metaChanged =
        queueChanged ||
        trackId !== lastTrackId ||
        st.isPlaying !== lastPlaying ||
        st.isBuffering !== lastBuffering ||
        st.volume !== lastVol ||
        st.muted !== lastMuted ||
        st.shuffle !== lastShuffle ||
        st.repeatMode !== lastRepeat ||
        st.currentIndex !== lastIndex;

      if (metaChanged) {
        lastTrackId = trackId;
        lastPlaying = st.isPlaying;
        lastBuffering = st.isBuffering;
        lastVol = st.volume;
        lastMuted = st.muted;
        lastShuffle = st.shuffle;
        lastRepeat = st.repeatMode;
        lastIndex = st.currentIndex;
        lastTickMs = performance.now();
        const payload: Record<string, unknown> = {
          currentTrack: st.currentTrack,
          currentIndex: st.currentIndex,
          isPlaying: st.isPlaying,
          isBuffering: st.isBuffering,
          currentTimeSec: st.currentTimeSec,
          durationSec: st.durationSec,
          volume: st.volume,
          muted: st.muted,
          shuffle: st.shuffle,
          repeatMode: st.repeatMode,
        };
        if (queueChanged) {
          lastQueue = st.queue;
          payload.queue = st.queue;
        }
        void emitToDesktopWindow("mini", "flacify://player-state", payload).catch(
          () => {}
        );
        return;
      }

      const now = performance.now();
      if (now - lastTickMs >= 250) {
        lastTickMs = now;
        void emitToDesktopWindow("mini", "flacify://player-state", {
          currentTimeSec: st.currentTimeSec,
          durationSec: st.durationSec,
        }).catch(() => {});
      }
    };

    const unsubStore = usePlayerStore.subscribe(pushDiffState);

    let active = true;
    let unlistenReady = () => {};
    let unlistenAction = () => {};

    void listenDesktopEvent("flacify://mini-ready", () => {
      pushFullState();
    }).then((fn) => {
      if (active) unlistenReady = fn;
      else fn();
    });

    void listenDesktopEvent<{ type: string; value?: unknown }>(
      "flacify://player-action",
      (action) => {
        if (!action) return;
        const st = usePlayerStore.getState();
        switch (action.type) {
          case "togglePlay":
            st.togglePlay();
            break;
          case "nextTrack":
            st.nextTrack();
            break;
          case "prevTrack":
            st.prevTrack();
            break;
          case "seek":
            if (typeof action.value === "number") st.seek(action.value);
            break;
          case "setVolume":
            if (typeof action.value === "number") st.setVolume(action.value);
            break;
          case "toggleMute":
            st.toggleMute();
            break;
          case "toggleShuffle":
            st.toggleShuffle();
            break;
          case "cycleRepeat":
            st.cycleRepeat();
            break;
          case "playQueueIndex":
            if (typeof action.value === "number")
              st.playQueueIndex(action.value);
            break;
        }
      }
    ).then((fn) => {
      if (active) unlistenAction = fn;
      else fn();
    });

    return () => {
      active = false;
      unsubStore();
      unlistenReady();
      unlistenAction();
    };
  }, []);

  return null;
}

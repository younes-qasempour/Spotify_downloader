import { useEffect } from "react";
import type { PlayerTrack } from "@/api/types";
import { MiniPlayer } from "@/components/player/MiniPlayer";
import {
  emitToDesktopWindow,
  listenDesktopEvent,
} from "@/lib/desktop";
import { type RepeatMode, usePlayerStore } from "@/stores/playerStore";

export interface SyncedPlayerState {
  currentTrack: PlayerTrack | null;
  queue: PlayerTrack[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTimeSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
}

export function MiniPlayerWindow() {
  useEffect(() => {
    const sendAction = (type: string, value?: unknown) => {
      void emitToDesktopWindow("main", "flacify://player-action", {
        type,
        value,
      }).catch(() => {});
    };

    // Override local store actions in the dedicated Mini Player window so all
    // playback commands are executed by the single audio engine in "main".
    usePlayerStore.setState({
      togglePlay: () => sendAction("togglePlay"),
      nextTrack: () => sendAction("nextTrack"),
      prevTrack: () => sendAction("prevTrack"),
      seek: (timeSec: number) => sendAction("seek", timeSec),
      setVolume: (vol: number) => sendAction("setVolume", vol),
      toggleMute: () => sendAction("toggleMute"),
      toggleShuffle: () => sendAction("toggleShuffle"),
      cycleRepeat: () => sendAction("cycleRepeat"),
      playQueueIndex: (index: number) => sendAction("playQueueIndex", index),
    });

    let active = true;
    let unlisten = () => {};
    void listenDesktopEvent<Partial<SyncedPlayerState>>(
      "flacify://player-state",
      (payload) => {
        if (!active || !payload) return;
        const patch: Partial<SyncedPlayerState> = {};
        if ("currentTrack" in payload) patch.currentTrack = payload.currentTrack;
        if ("queue" in payload && payload.queue) patch.queue = payload.queue;
        if ("currentIndex" in payload && payload.currentIndex !== undefined)
          patch.currentIndex = payload.currentIndex;
        if ("isPlaying" in payload && payload.isPlaying !== undefined)
          patch.isPlaying = payload.isPlaying;
        if ("isBuffering" in payload && payload.isBuffering !== undefined)
          patch.isBuffering = payload.isBuffering;
        if ("currentTimeSec" in payload && payload.currentTimeSec !== undefined)
          patch.currentTimeSec = payload.currentTimeSec;
        if ("durationSec" in payload && payload.durationSec !== undefined)
          patch.durationSec = payload.durationSec;
        if ("volume" in payload && payload.volume !== undefined)
          patch.volume = payload.volume;
        if ("muted" in payload && payload.muted !== undefined)
          patch.muted = payload.muted;
        if ("shuffle" in payload && payload.shuffle !== undefined)
          patch.shuffle = payload.shuffle;
        if ("repeatMode" in payload && payload.repeatMode !== undefined)
          patch.repeatMode = payload.repeatMode;
        usePlayerStore.setState(patch);
      }
    ).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });

    void emitToDesktopWindow("main", "flacify://mini-ready", {}).catch(
      () => {}
    );

    return () => {
      active = false;
      unlisten();
    };
  }, []);

  return <MiniPlayer mode="desktop" isRemoteWindow />;
}

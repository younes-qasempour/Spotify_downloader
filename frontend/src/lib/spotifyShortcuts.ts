import { usePlayerStore } from "@/stores/playerStore";

export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

/**
 * Standard Spotify Desktop keyboard shortcuts:
 * - Space: Play / Pause
 * - Ctrl+Right / Ctrl+Left: Next / Previous track
 * - Ctrl+Up / Ctrl+Down: Volume Up / Down
 * - Ctrl+Shift+Down / Ctrl+Shift+Up: Mute / Max volume
 * - Ctrl+S: Toggle Shuffle
 * - Ctrl+R: Cycle Repeat
 * - Shift+Right / Shift+Left: Seek +5s / -5s
 */
export function handleSpotifyPlaybackShortcut(e: KeyboardEvent): boolean {
  if (isTextInputTarget(e.target)) return false;

  const st = usePlayerStore.getState();
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  // Space -> Play / Pause (never let Space trigger a focused button like Maximize)
  if (e.code === "Space" && !ctrl && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    e.stopPropagation();
    if (
      document.activeElement instanceof HTMLElement &&
      !isTextInputTarget(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    if (st.currentTrack) {
      st.togglePlay();
    }
    return true;
  }

  // Ctrl+Right -> Next track
  if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowRight") {
    e.preventDefault();
    if (st.currentTrack) st.nextTrack();
    return true;
  }

  // Ctrl+Left -> Previous track
  if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowLeft") {
    e.preventDefault();
    if (st.currentTrack) st.prevTrack();
    return true;
  }

  // Ctrl+Shift+Down -> Mute / Unmute
  if (ctrl && e.shiftKey && !e.altKey && e.key === "ArrowDown") {
    e.preventDefault();
    st.toggleMute();
    return true;
  }

  // Ctrl+Shift+Up -> Max Volume
  if (ctrl && e.shiftKey && !e.altKey && e.key === "ArrowUp") {
    e.preventDefault();
    st.setVolume(1);
    return true;
  }

  // Ctrl+Up -> Volume Up
  if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowUp") {
    e.preventDefault();
    st.setVolume(Math.min(1, (st.muted ? 0 : st.volume) + 0.05));
    return true;
  }

  // Ctrl+Down -> Volume Down
  if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowDown") {
    e.preventDefault();
    st.setVolume(Math.max(0, (st.muted ? 0 : st.volume) - 0.05));
    return true;
  }

  // Ctrl+S -> Toggle Shuffle
  if (ctrl && !e.shiftKey && !e.altKey && key === "s") {
    e.preventDefault();
    st.toggleShuffle();
    return true;
  }

  // Ctrl+R -> Cycle Repeat
  if (ctrl && !e.shiftKey && !e.altKey && key === "r") {
    e.preventDefault();
    st.cycleRepeat();
    return true;
  }

  // Shift+Right / Shift+Left -> Seek +/- 5s
  if (
    !ctrl &&
    e.shiftKey &&
    !e.altKey &&
    (e.key === "ArrowRight" || e.key === "ArrowLeft")
  ) {
    const dur = st.durationSec || st.currentTrack?.durationSec || 0;
    if (!st.currentTrack || dur <= 0) return false;
    e.preventDefault();
    const delta = e.key === "ArrowRight" ? 5 : -5;
    st.seek(Math.max(0, Math.min(dur, st.currentTimeSec + delta)));
    return true;
  }

  return false;
}

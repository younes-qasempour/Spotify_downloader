import { isTauriEnvironment } from "@/api/client";

export interface DialogFilter {
  name: string;
  extensions: string[];
}

export function isDesktopApp(): boolean {
  return isTauriEnvironment();
}

export async function pickDirectory(
  title = "Select Folder",
  defaultPath?: string
): Promise<string | null> {
  if (!isDesktopApp()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: true,
    multiple: false,
    title,
    defaultPath: defaultPath?.trim() || undefined,
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickFile(
  title = "Select File",
  filters?: DialogFilter[],
  defaultPath?: string
): Promise<string | null> {
  if (!isDesktopApp()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: false,
    multiple: false,
    title,
    filters,
    defaultPath: defaultPath?.trim() || undefined,
  });
  return typeof selected === "string" ? selected : null;
}

export async function saveFile(
  title = "Save File",
  defaultPath?: string,
  filters?: DialogFilter[]
): Promise<string | null> {
  if (!isDesktopApp()) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const selected = await save({
    title,
    defaultPath: defaultPath?.trim() || undefined,
    filters,
  });
  return typeof selected === "string" ? selected : null;
}

export async function minimizeDesktopWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeDesktopWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().toggleMaximize();
}

export async function closeDesktopWindow(): Promise<void> {
  if (!isDesktopApp()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().close();
}

export async function hideDesktopToTray(): Promise<void> {
  if (!isDesktopApp()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().hide();
}

export async function isDesktopWindowMaximized(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().isMaximized();
}

export type DesktopResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

export async function enterDesktopMiniPlayer(
  width: number,
  height: number,
  alwaysOnTop: boolean
): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("enter_mini_player", {
    width,
    height,
    alwaysOnTop,
  });
}

export async function exitDesktopMiniPlayer(): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("exit_mini_player");
}

export async function resizeDesktopMiniPlayer(
  width: number,
  height: number
): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("resize_mini_player", { width, height });
}

export async function setDesktopAlwaysOnTop(pinned: boolean): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_mini_always_on_top", { pinned });
}

export async function setDesktopMiniOpacity(opacity: number): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_mini_opacity", { opacity });
}

export async function startDesktopResizeDragging(
  direction: DesktopResizeDirection
): Promise<void> {
  if (!isDesktopApp()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().startResizeDragging(direction);
}

export async function startDesktopWindowDragging(): Promise<void> {
  if (!isDesktopApp()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().startDragging();
}

export async function quitDesktopApp(): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("quit_app");
}

export async function listenDesktopMiniPlayerToggle(
  handler: () => void
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen("flacify://toggle-mini-player", () => {
    handler();
  });
}

export async function listenDesktopMiniPlayerExit(
  handler: () => void
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen("flacify://exit-mini-player", () => {
    handler();
  });
}

export async function listenDesktopCloseRequest(
  handler: () => void
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen("flacify://request-close", () => {
    handler();
  });
}

export async function setDesktopTaskbarPlaybackState(
  isPlaying: boolean,
  hasTrack: boolean
): Promise<void> {
  if (!isDesktopApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_taskbar_playback_state", { isPlaying, hasTrack });
}

export async function listenDesktopMediaControls(handlers: {
  onPrev: () => void;
  onToggle: () => void;
  onNext: () => void;
}): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisteners = await Promise.all([
    listen("flacify://media-prev", () => handlers.onPrev()),
    listen("flacify://media-toggle", () => handlers.onToggle()),
    listen("flacify://media-next", () => handlers.onNext()),
  ]);
  return () => {
    for (const unlisten of unlisteners) unlisten();
  };
}

export async function emitToDesktopWindow(
  targetLabel: string,
  event: string,
  payload?: unknown
): Promise<void> {
  if (!isDesktopApp()) return;
  const { emitTo } = await import("@tauri-apps/api/event");
  await emitTo(targetLabel, event, payload);
}

export async function listenDesktopEvent<T = unknown>(
  event: string,
  handler: (payload: T) => void
): Promise<() => void> {
  if (!isDesktopApp()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (ev) => {
    handler(ev.payload);
  });
}

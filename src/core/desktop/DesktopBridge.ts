/**
 * DesktopBridge.ts - Typed interface & safe fallback helpers for Arscity Hybrid Desktop (Electron) vs Web Browser.
 * Keeps 100% Web compatibility when `window.arscityDesktop` is absent.
 */

export type FpsCapOption = 60 | 120 | 144 | 0;

export interface DesktopPathsInfo {
  rootDir: string;
  savesDir: string;
  modsDir: string;
  picturesDir?: string;
  gpuShaderCacheDir?: string;
}

export interface DesktopRuntimeInfo {
  isDesktop: boolean;
  platform: string;
  arch: string;
  appVersion: string;
  electronVersion: string;
  gpuSwitches: string[];
  gpuShaderCacheDir?: string;
  modsHotReloadActive?: boolean;
  fpsCap: FpsCapOption;
  isFullscreen: boolean;
  paths: DesktopPathsInfo;
}

export interface NativeSaveEntry {
  id: string;
  name: string;
  filePath: string;
  updatedAt: number;
  buildingCount: number;
  roadCount: number;
  lotCount: number;
  sizeBytes: number;
}

export interface DesktopModGlbEntry {
  category: string;
  key: string;
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface DesktopModsChangedPayload {
  mods: DesktopModGlbEntry[];
  changedFile?: string;
  timestamp: number;
}

export interface SaveScreenshotResult {
  success: boolean;
  filePath?: string;
  fileName?: string;
  folderPath?: string;
  sizeBytes?: number;
  error?: string;
}

export interface ArscityDesktopAPI {
  isDesktop: true;
  platform: string;
  arch: string;
  versions: {
    electron: string;
    chrome: string;
    node: string;
  };
  getInfo(): Promise<DesktopRuntimeInfo>;
  getFullscreen(): Promise<boolean>;
  setFullscreen(enabled: boolean): Promise<boolean>;
  toggleFullscreen(): Promise<boolean>;
  onFullscreenChanged(callback: (isFullscreen: boolean) => void): () => void;
  getFpsCap(): Promise<FpsCapOption>;
  setFpsCap(cap: FpsCapOption): Promise<{ cap: FpsCapOption; restartRequiredForUnlimited: boolean }>;
  getPaths(): Promise<DesktopPathsInfo>;
  openProjectFolder(): Promise<{ ok: boolean; path: string; error?: string }>;
  openSavesFolder?: () => Promise<{ ok: boolean; path: string; error?: string }>;
  openModsFolder(): Promise<{ ok: boolean; path: string; error?: string }>;
  openScreenshotsFolder?: () => Promise<{ ok: boolean; path: string; error?: string }>;
  saveScreenshot?: (
    dataUrl: string,
    options?: { prefix?: string; openInExplorer?: boolean }
  ) => Promise<SaveScreenshotResult>;
  listNativeSaves(): Promise<NativeSaveEntry[]>;
  saveNativeCity(
    id: string,
    name: string,
    jsonString: string
  ): Promise<{ success: boolean; filePath?: string; error?: string }>;
  loadNativeCity(
    id: string
  ): Promise<{ success: boolean; data?: string; filePath?: string; recoveredFromBackup?: boolean; error?: string }>;
  deleteNativeCity(id: string): Promise<{ success: boolean; error?: string }>;
  listModGlbs(): Promise<DesktopModGlbEntry[]>;
  readModGlb(relativePath: string): Promise<ArrayBuffer | null>;
  onModsChanged?: (callback: (payload: DesktopModsChangedPayload) => void) => () => void;
  quitApp?: () => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    arscityDesktop?: ArscityDesktopAPI;
  }
}

export function getDesktopBridge(): ArscityDesktopAPI | null {
  if (typeof window === 'undefined') return null;
  const api = window.arscityDesktop;
  return api && api.isDesktop === true ? api : null;
}

export function isDesktopApp(): boolean {
  return getDesktopBridge() !== null;
}

export function getRuntimeModeLabel(): 'Desktop App' | 'Web Browser' {
  return isDesktopApp() ? 'Desktop App' : 'Web Browser';
}

export function normalizeFpsCapOption(value: unknown): FpsCapOption {
  const n = Number(value);
  if (n === 60 || n === 120 || n === 144 || n === 0) return n;
  return 0;
}

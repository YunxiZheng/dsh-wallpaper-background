/**
 * Scene-wallpaper recording.
 *
 * Wallpaper Engine's `scene` wallpapers are rendered by its own engine — the
 * format is a game-like scene package, not a media file, so no browser or
 * plugin can draw it directly. Wallpaper Engine does offer a supported escape
 * hatch: `-control openWallpaper -playInWindow` opens the real scene in a
 * window rendered by Wallpaper Engine itself.
 *
 * This module uses that window once per wallpaper: it raises the window
 * borderless and topmost over the whole primary display, records the desktop
 * with ffmpeg (gdigrab), closes the window, and caches a short H.264 loop. The
 * browser then gets a genuine animated rendering of the scene, at the price of
 * a one-time full-screen capture (roughly 15 seconds).
 *
 * The recorder is optional: without Wallpaper Engine running or without ffmpeg
 * on the machine, the catalog keeps the preview image and the settings page
 * explains what is missing.
 *
 * @module
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Length of one cached scene loop. */
export const SCENE_RECORD_DURATION_MS = 12000;
/** Where cached scene loops live. */
export const SCENE_CACHE_DIR = path.join(os.homedir(), '.dsh', 'wallpaper-engine-cache', 'scenes');

/** A recording failure with a stable code the settings page can localize. */
export class SceneRecordError extends Error {
  /**
   * @param {string} code - machine-readable reason.
   * @param {string} message - developer-facing detail.
   */
  constructor(code, message) {
    super(message);
    this.name = 'SceneRecordError';
    this.code = code;
  }
}

/**
 * Cache locations for one wallpaper.
 * @param {string} id - catalog id.
 * @returns {{video: string, meta: string}} absolute paths.
 */
export function sceneCachePaths(id) {
  return {
    video: path.join(SCENE_CACHE_DIR, id + '.mp4'),
    meta: path.join(SCENE_CACHE_DIR, id + '.json')
  };
}

/**
 * Return the cached loop for a scene wallpaper, when it matches the wallpaper's
 * current source mtime.
 * @param {{id: string, sourceMtime?: number, updatedAt?: number}} entry - catalog entry.
 * @returns {Promise<string | undefined>} absolute video path.
 */
export async function readSceneCache(entry) {
  const paths = sceneCachePaths(entry.id);
  try {
    const info = await stat(paths.video);
    if (!info.isFile() || info.size < 1024) return undefined;
    const metadata = JSON.parse(await readFile(paths.meta, 'utf8'));
    const expected = entry.sourceMtime ?? entry.updatedAt ?? 0;
    if (typeof metadata.sourceMtime === 'number' && Math.abs(metadata.sourceMtime - expected) > 1) return undefined;
    return paths.video;
  } catch {
    return undefined;
  }
}

/** @type {string | undefined} */
let ffmpegPath;
/** @type {boolean | undefined} */
let ffmpegChecked;

/**
 * Locate an ffmpeg executable without installing anything.
 * @returns {Promise<string | undefined>} executable path or command name.
 */
export async function findFfmpeg() {
  if (ffmpegChecked === true) return ffmpegPath;
  ffmpegChecked = true;
  const candidates = [
    process.env.FFMPEG_PATH,
    'ffmpeg',
    'ffmpeg.exe',
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'ffmpeg', 'bin', 'ffmpeg.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'ffmpeg', 'ffmpeg', 'bin', 'ffmpeg.exe'),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    try {
      await execFileAsync(candidate, ['-version'], { windowsHide: true, timeout: 5000 });
      ffmpegPath = candidate;
      return candidate;
    } catch {
      /* try the next candidate */
    }
  }
  return undefined;
}

/**
 * Whether Wallpaper Engine's background process is running. `-control` commands
 * require it; the recorder never launches the full application on its own.
 * @returns {Promise<boolean>} true when wallpaper64/32 is running.
 */
export async function isWallpaperEngineRunning() {
  for (const image of ['wallpaper64.exe', 'wallpaper32.exe']) {
    try {
      const { stdout } = await execFileAsync('tasklist.exe', ['/FI', 'IMAGENAME eq ' + image, '/NH'], {
        windowsHide: true,
        timeout: 5000,
        encoding: 'utf8'
      });
      if (stdout.toLowerCase().includes(image)) return true;
    } catch {
      /* tasklist is always available on Windows; ignore a failed probe */
    }
  }
  return false;
}

/**
 * @param {string} file - absolute path.
 * @returns {Promise<boolean>} whether it exists.
 */
async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Locate the Wallpaper Engine launcher for a detected install.
 * @param {string} engineRoot - the `wallpaper_engine` directory.
 * @returns {Promise<string | undefined>} executable path.
 */
async function findWallpaperExe(engineRoot) {
  for (const name of ['wallpaper64.exe', 'wallpaper32.exe']) {
    const candidate = path.join(engineRoot, name);
    if (await exists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * PowerShell that finds the play-in-window by title, maximizes it, makes it
 * topmost at the physical display size, and focuses it. Running DPI-aware is
 * what makes `GetSystemMetrics` return physical pixels on a scaled display.
 * @param {string} windowName - unique play-in-window title.
 * @returns {Promise<void>} resolves after the window is raised.
 */
async function raiseWindow(windowName) {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class DshWeWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr handle, int command);
}
"@
[DshWeWin]::SetProcessDPIAware() | Out-Null
$width = [DshWeWin]::GetSystemMetrics(0)
$height = [DshWeWin]::GetSystemMetrics(1)
$window = $null
for ($i = 0; $i -lt 60; $i++) {
  $window = Get-Process wallpaper64, wallpaper32 -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowTitle -eq '${windowName}' } |
    Select-Object -First 1
  if ($null -ne $window) { break }
  Start-Sleep -Milliseconds 200
}
if ($null -eq $window) { Write-Output 'not-found'; exit 1 }
[DshWeWin]::ShowWindow($window.MainWindowHandle, 3) | Out-Null
[DshWeWin]::SetWindowPos($window.MainWindowHandle, [IntPtr](-1), 0, 0, $width, $height, 0x0040) | Out-Null
[DshWeWin]::SetForegroundWindow($window.MainWindowHandle) | Out-Null
Write-Output 'ok'
`;
  try {
    await execFileAsync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      timeout: 20000,
      encoding: 'utf8'
    });
  } catch (error) {
    throw new SceneRecordError('scene-window-timeout', error instanceof Error ? error.message : String(error));
  }
}

/**
 * Wait without rejecting early; the caller's signal stops the surrounding work.
 * @param {number} ms - delay in milliseconds.
 * @returns {Promise<void>} resolves after the delay.
 */
function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Ask Wallpaper Engine to close one play-in-window.
 * @param {string} wallpaperExe - Wallpaper Engine executable.
 * @param {string} windowName - play-in-window title.
 * @returns {Promise<void>} resolves after the attempt.
 */
async function closeSceneWindow(wallpaperExe, windowName) {
  try {
    await execFileAsync(wallpaperExe, ['-control', 'closeWallpaper', '-location', windowName], {
      windowsHide: true,
      timeout: 10000
    });
  } catch {
    /* the window is already gone, or Wallpaper Engine exited */
  }
}

/**
 * Record one scene wallpaper into the cache.
 * @param {import('./scan.js').WallpaperRecord} entry - scene catalog entry.
 * @param {{durationMs?: number, signal?: AbortSignal}} [options] - test duration and cancellation.
 * @returns {Promise<{videoFile: string}>} the cached loop.
 */
export async function recordScene(entry, options = {}) {
  if (typeof entry.engineRoot !== 'string' || entry.engineRoot === '') {
    throw new SceneRecordError('engine-missing', 'the Wallpaper Engine installation path is unknown');
  }
  if (typeof entry.projectFile !== 'string' || !(await exists(entry.projectFile))) {
    throw new SceneRecordError('engine-missing', 'the wallpaper project.json is missing');
  }
  const ffmpeg = await findFfmpeg();
  if (ffmpeg === undefined) {
    throw new SceneRecordError(
      'ffmpeg-missing',
      'ffmpeg was not found; install it with "winget install Gyan.FFmpeg" or set FFMPEG_PATH'
    );
  }
  if (!(await isWallpaperEngineRunning())) {
    throw new SceneRecordError('we-not-running', 'start Wallpaper Engine (tray) before recording a scene');
  }
  const wallpaperExe = await findWallpaperExe(entry.engineRoot);
  if (wallpaperExe === undefined) {
    throw new SceneRecordError('engine-missing', 'wallpaper64.exe / wallpaper32.exe was not found');
  }

  const durationMs = options.durationMs ?? SCENE_RECORD_DURATION_MS;
  const windowName = 'DSHWE-' + entry.id + '-' + Date.now().toString(36);
  const paths = sceneCachePaths(entry.id);
  await mkdir(SCENE_CACHE_DIR, { recursive: true });
  const temporary = path.join(SCENE_CACHE_DIR, entry.id + '.tmp-' + process.pid + '.mp4');
  let opened = false;

  try {
    await execFileAsync(
      wallpaperExe,
      [
        '-control',
        'openWallpaper',
        '-file',
        entry.projectFile,
        '-playInWindow',
        windowName,
        '-width',
        '3840',
        '-height',
        '2160',
        '-x',
        '0',
        '-y',
        '0',
        '-borderless'
      ],
      { windowsHide: true, timeout: 20000, signal: options.signal }
    );
    opened = true;
    await raiseWindow(windowName);
    // Let the scene load its textures and settle before the loop starts.
    await delay(2500);
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'gdigrab',
        '-framerate',
        '30',
        '-draw_mouse',
        '0',
        '-i',
        'desktop',
        '-t',
        String(durationMs / 1000),
        '-vf',
        'scale=1920:-2:flags=lanczos',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-an',
        temporary
      ],
      {
        windowsHide: true,
        timeout: durationMs + 180000,
        signal: options.signal,
        maxBuffer: 8 * 1024 * 1024
      }
    );
    await rename(temporary, paths.video);
    await writeFile(
      paths.meta,
      JSON.stringify(
        {
          sourceMtime: entry.sourceMtime ?? entry.updatedAt ?? 0,
          recordedAt: Date.now(),
          durationMs,
          width: 1920,
          engineRoot: entry.engineRoot
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
    return { videoFile: paths.video };
  } finally {
    if (opened) await closeSceneWindow(wallpaperExe, windowName);
    await rm(temporary, { force: true }).catch(() => {});
  }
}

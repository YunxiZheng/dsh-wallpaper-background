/**
 * Wallpaper Engine discovery and local media serving.
 *
 * Wallpaper Engine keeps everything on disk:
 *  - subscribed Workshop items under `<SteamLibrary>/steamapps/workshop/content/431960/<id>/`;
 *  - user projects under `<wallpaper_engine>/projects/myprojects/…`;
 *  - stock projects under `<wallpaper_engine>/projects/defaultprojects/…`.
 *
 * Every project root carries a `project.json` describing `type`, `file`,
 * `preview`, `title` and `tags`. This module turns those directories into a
 * catalog of wallpapers and serves the referenced bytes to the browser with
 * HTTP Range support (video seeking and seamless looping need it).
 *
 * Nothing here guesses paths from user input: the browser only ever names a
 * catalog id, and every file comes from the scan result.
 *
 * @module
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { readSceneCache } from './scene.js';

const execFileAsync = promisify(execFile);

/** Steam application id of Wallpaper Engine, used as the Workshop content folder. */
export const WALLPAPER_ENGINE_APP_ID = '431960';

/** Video containers Wallpaper Engine can play through its video renderer. */
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv', '.mkv', '.avi']);
/** Raster formats accepted for a preview still or an animated preview. */
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif']);
/** Preference order when a project names no preview and the directory has several. */
const PREVIEW_PRIORITY = ['.gif', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.avif'];

/** MIME types for the file extensions this plugin can serve. */
const MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac'
};

/**
 * MIME type for one file path.
 * @param {string} file - absolute path.
 * @returns {string} content type, or a generic binary type.
 */
export function mimeTypeFor(file) {
  return MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** Render order of wallpaper types in the picker: moving pictures first. */
const TYPE_ORDER = { video: 0, web: 1, scene: 2, application: 3, other: 4 };

/**
 * @typedef {object} WallpaperRecord
 * @property {string} id - stable hash of the project directory.
 * @property {string} dir - absolute project directory.
 * @property {'workshop'|'local'} source - where the project lives.
 * @property {string} type - normalized `project.json` type.
 * @property {string} title - display title.
 * @property {string[]} tags - creator tags.
 * @property {string} contentRating - creator content rating.
 * @property {string} [workshopId] - Workshop published file id.
 * @property {string} [mainFile] - absolute path of the animated media, when usable.
 * @property {string} [previewFile] - absolute path of the preview still/animation.
 * @property {string} [previewMime] - MIME type of the preview.
 * @property {boolean} animatedPreview - whether the preview is an animated GIF.
 * @property {string} [webFile] - absolute entry file of a web wallpaper.
 * @property {string} [webEntry] - project-relative entry path with `/` separators.
 * @property {string} projectFile - absolute `project.json` path.
 * @property {string} [engineRoot] - Wallpaper Engine install that owns the project.
 * @property {string} [sceneVideoFile] - cached H.264 loop recorded by Wallpaper Engine.
 * @property {number} [sceneVideoMtime] - cached loop mtime for cache-busting URLs.
 * @property {number} sourceMtime - newest mtime of project.json and its main file.
 * @property {number} updatedAt - project.json mtime in milliseconds.
 */

/**
 * @typedef {object} Catalog
 * @property {boolean} ok
 * @property {number} scannedAt - epoch milliseconds.
 * @property {object} engine - detection summary for the settings page.
 * @property {WallpaperRecord[]} entries - every usable wallpaper.
 * @property {Array<{path: string, message: string}>} errors - non-fatal scan problems.
 */

/**
 * Normalize a possibly escaped Windows path from Steam's VDF text.
 * @param {string} value - raw path token.
 * @returns {string} an absolute path.
 */
function normalizePath(value) {
  const unescaped = value.replace(/\\\\/g, '\\').trim();
  return path.resolve(unescaped);
}

/**
 * Case-insensitive directory identity, so the same Steam library discovered
 * twice contributes its workshop items once.
 * @param {string} value - absolute path.
 * @returns {string} comparison key.
 */
function pathKey(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

/**
 * Whether a path exists and is a regular file.
 * @param {string} file - absolute path.
 * @returns {Promise<boolean>} true for a readable regular file.
 */
async function isFile(file) {
  try {
    const info = await stat(file);
    return info.isFile();
  } catch {
    return false;
  }
}

/**
 * Whether a path exists and is a directory.
 * @param {string} dir - absolute path.
 * @returns {Promise<boolean>} true for a directory.
 */
async function isDirectory(dir) {
  try {
    const info = await stat(dir);
    return info.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolve a path named inside `project.json`, refusing to escape the project
 * directory. Project files are untrusted input from the Workshop.
 * @param {string} dir - project directory.
 * @param {string} relative - path as written in project.json.
 * @returns {string | null} absolute path inside `dir`, or null when it escapes.
 */
function insideProject(dir, relative) {
  if (typeof relative !== 'string' || relative === '') return null;
  const resolved = path.resolve(dir, relative.replace(/\//g, path.sep));
  const relativeToProject = path.relative(dir, resolved);
  if (relativeToProject === '' || relativeToProject.startsWith('..') || path.isAbsolute(relativeToProject)) return null;
  return resolved;
}

/**
 * Read the Steam root from the registry. Steam records `SteamPath` per user and
 * `InstallPath` per machine; either is enough to find `libraryfolders.vdf`.
 * @returns {Promise<string[]>} candidate Steam roots, best first.
 */
async function registrySteamRoots() {
  const roots = [];
  const queries = [
    ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
    ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath']
  ];
  for (const [key, name] of queries) {
    try {
      const { stdout } = await execFileAsync('reg.exe', ['query', key, '/v', name], {
        encoding: 'buffer',
        windowsHide: true,
        timeout: 3000
      });
      const text = Buffer.from(stdout).toString('utf8');
      const match = new RegExp(name + '\\s+REG_SZ\\s+(.+?)\\s*$', 'im').exec(text);
      if (match !== null) {
        const candidate = normalizePath(match[1]);
        if (!roots.some((root) => pathKey(root) === pathKey(candidate))) roots.push(candidate);
      }
    } catch {
      /* a missing registry value is normal on machines without Steam */
    }
  }
  return roots;
}

/**
 * Conventional Steam install directories, used when the registry read fails.
 * @returns {string[]} candidate Steam roots.
 */
function conventionalSteamRoots() {
  const roots = [];
  for (const variable of ['ProgramFiles(x86)', 'ProgramFiles', 'ProgramW6432']) {
    const base = process.env[variable];
    if (typeof base === 'string' && base !== '') roots.push(path.join(base, 'Steam'));
  }
  return roots;
}

/**
 * Parse every library path recorded by Steam. Both the modern
 * `config/libraryfolders.vdf` and the older per-library copy are read, because
 * Steam versions disagree about which one is authoritative.
 * @param {string} steamRoot - Steam installation directory.
 * @returns {Promise<string[]>} absolute library roots.
 */
async function steamLibraryRoots(steamRoot) {
  const libraries = [];
  for (const file of [path.join(steamRoot, 'config', 'libraryfolders.vdf'), path.join(steamRoot, 'steamapps', 'libraryfolders.vdf')]) {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(/"path"\s+"([^"]+)"/g)) {
      const library = normalizePath(match[1]);
      if (!libraries.some((known) => pathKey(known) === pathKey(library))) libraries.push(library);
    }
  }
  // The Steam root itself is always a library even when the file is missing.
  if (!libraries.some((known) => pathKey(known) === pathKey(steamRoot))) libraries.push(path.resolve(steamRoot));
  return libraries;
}

/**
 * Normalize the type named by a project. Wallpaper Engine has used both
 * lowercase and capitalized values across versions.
 * @param {unknown} value - `project.json` type.
 * @returns {string} a lowercase type.
 */
function normalizeType(value) {
  const type = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return type === '' ? 'other' : type;
}

/**
 * Find a preview file when the project does not name a usable one.
 * @param {string} dir - project directory.
 * @returns {Promise<string | undefined>} absolute preview path.
 */
async function fallbackPreview(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const images = entries
    .filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(dir, entry.name));
  const named = images.find((file) => path.basename(file, path.extname(file)).toLowerCase() === 'preview');
  if (named !== undefined) return named;
  let best;
  let bestRank = PREVIEW_PRIORITY.length;
  for (const file of images) {
    const rank = PREVIEW_PRIORITY.indexOf(path.extname(file).toLowerCase());
    if (rank >= 0 && rank < bestRank) {
      best = file;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * Find the first video file in a project, used when `project.json` names a
 * missing or non-video file.
 * @param {string} dir - project directory.
 * @returns {Promise<string | undefined>} absolute video path.
 */
async function fallbackVideo(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) return path.join(dir, entry.name);
  }
  return undefined;
}

/**
 * Find the entry document of a web wallpaper when `project.json` does not name
 * a usable one. Wallpaper Engine runs the page named by `file`; `index.html`
 * is the conventional fallback.
 * @param {string} dir - project directory.
 * @returns {Promise<string | undefined>} absolute HTML path.
 */
async function fallbackWebEntry(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const html = entries.filter((entry) => entry.isFile() && /\.html?$/i.test(entry.name));
  const index = html.find((entry) => entry.name.toLowerCase() === 'index.html' || entry.name.toLowerCase() === 'index.htm');
  if (index !== undefined) return path.join(dir, index.name);
  if (html.length > 0) return path.join(dir, html[0].name);
  return undefined;
}

/**
 * Build one catalog record from a project directory.
 * @param {string} dir - absolute project directory.
 * @param {'workshop'|'local'} source - where it lives.
 * @param {string} [folderId] - Workshop published file id.
 * @returns {Promise<WallpaperRecord | null>} the record, or null when unusable.
 */
async function readProject(dir, source, folderId) {
  let document;
  try {
    const text = await readFile(path.join(dir, 'project.json'), 'utf8');
    document = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (document === null || typeof document !== 'object') return null;

  const type = normalizeType(document.type);
  const title = typeof document.title === 'string' && document.title.trim() !== ''
    ? document.title.trim()
    : source === 'workshop' && folderId !== undefined
      ? 'Workshop ' + folderId
      : path.basename(dir);

  const namedFile = insideProject(dir, document.file);
  const namedPreview = insideProject(dir, document.preview);

  let previewFile;
  if (namedPreview !== null && (await isFile(namedPreview))) previewFile = namedPreview;
  if (previewFile === undefined) previewFile = await fallbackPreview(dir);

  let mainFile;
  if (type === 'video') {
    if (namedFile !== null && VIDEO_EXTENSIONS.has(path.extname(namedFile).toLowerCase()) && (await isFile(namedFile))) {
      mainFile = namedFile;
    } else {
      mainFile = await fallbackVideo(dir);
    }
  }

  let webFile;
  if (type === 'web') {
    if (namedFile !== null && /\.html?$/i.test(namedFile) && (await isFile(namedFile))) webFile = namedFile;
    else webFile = await fallbackWebEntry(dir);
  }

  if (previewFile === undefined && mainFile === undefined && webFile === undefined) return null;

  const previewMime = previewFile === undefined ? undefined : MIME_TYPES[path.extname(previewFile).toLowerCase()];
  const previewExtension = previewFile === undefined ? '' : path.extname(previewFile).toLowerCase();
  const projectFile = path.join(dir, 'project.json');

  let updatedAt = 0;
  try {
    updatedAt = (await stat(projectFile)).mtimeMs;
  } catch {
    updatedAt = Date.now();
  }

  // A cached scene loop is invalidated when the project or its scene package
  // changes, not only when project.json does.
  let sourceMtime = updatedAt;
  const sourceCandidates = [mainFile, webFile, type === 'scene' ? namedFile : undefined, type === 'scene' ? path.join(dir, 'scene.pkg') : undefined];
  for (const candidate of sourceCandidates) {
    if (typeof candidate !== 'string') continue;
    try {
      const info = await stat(candidate);
      if (info.isFile() && info.mtimeMs > sourceMtime) sourceMtime = info.mtimeMs;
    } catch {
      /* a missing optional file simply does not extend the mtime */
    }
  }

  return {
    id: createHash('sha1').update(pathKey(path.resolve(dir))).digest('hex').slice(0, 16),
    dir: path.resolve(dir),
    source,
    type,
    title,
    tags: Array.isArray(document.tags)
      ? [...new Set(document.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter((tag) => tag !== ''))].slice(0, 12)
      : [],
    contentRating: typeof document.contentrating === 'string' ? document.contentrating : '',
    ...(source === 'workshop' && folderId !== undefined ? { workshopId: folderId } : {}),
    ...(mainFile === undefined ? {} : { mainFile }),
    ...(webFile === undefined ? {} : { webFile, webEntry: path.relative(dir, webFile).split(path.sep).join('/') }),
    ...(previewFile === undefined ? {} : { previewFile, previewMime: previewMime ?? 'image/jpeg', animatedPreview: previewExtension === '.gif' }),
    projectFile,
    sourceMtime,
    updatedAt
  };
}

/**
 * Enumerate Workshop items for Wallpaper Engine inside one Steam library.
 * @param {string} library - library root (the directory that holds `steamapps`).
 * @returns {Promise<WallpaperRecord[]>} usable records.
 */
async function scanWorkshopLibrary(library) {
  const root = path.join(library, 'steamapps', 'workshop', 'content', WALLPAPER_ENGINE_APP_ID);
  let items;
  try {
    items = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const records = [];
  for (const item of items) {
    if (!item.isDirectory()) continue;
    const dir = path.join(root, item.name);
    const record = await readProject(dir, 'workshop', item.name);
    if (record !== null) records.push(record);
  }
  return records;
}

/**
 * Walk a Wallpaper Engine project tree. A directory that itself contains
 * `project.json` is one wallpaper, so the walk stops there; otherwise it
 * descends a few levels (creators nest their projects freely).
 * @param {string} dir - directory to inspect.
 * @param {number} depth - remaining depth.
 * @param {string[]} out - collected project directories.
 * @returns {Promise<void>} after the subtree is walked.
 */
async function collectProjectDirs(dir, depth, out) {
  if (depth < 0) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  if (entries.some((entry) => entry.name === 'project.json' && entry.isFile())) {
    out.push(dir);
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'templates') continue;
    await collectProjectDirs(path.join(dir, entry.name), depth - 1, out);
  }
}

/**
 * Scan the local projects of one Wallpaper Engine installation.
 * @param {string} engineRoot - the `wallpaper_engine` install directory.
 * @returns {Promise<WallpaperRecord[]>} usable records.
 */
async function scanLocalProjects(engineRoot) {
  const projectsRoot = path.join(engineRoot, 'projects');
  const dirs = [];
  for (const folder of ['myprojects', 'defaultprojects']) {
    await collectProjectDirs(path.join(projectsRoot, folder), 4, dirs);
  }
  const records = [];
  for (const dir of dirs) {
    const record = await readProject(dir, 'local');
    if (record !== null) records.push(record);
  }
  return records;
}

/**
 * Read the wallpaper directories currently assigned to monitors, so the
 * conversation background can start as the same wallpaper the desktop shows.
 * Wallpaper Engine records `general.wallpaperconfig.selectedwallpapers` per
 * Windows user, keyed by monitor.
 * @param {string} engineRoot - the `wallpaper_engine` install directory.
 * @returns {Promise<string[]>} project directories, best effort.
 */
async function readActiveWallpaperDirs(engineRoot) {
  let document;
  try {
    const text = await readFile(path.join(engineRoot, 'config.json'), 'utf8');
    document = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  if (document === null || typeof document !== 'object') return [];
  const dirs = [];
  for (const user of Object.values(document)) {
    if (user === null || typeof user !== 'object') continue;
    const config = user.general?.wallpaperconfig;
    const selected = config?.selectedwallpapers;
    if (selected === null || typeof selected !== 'object') continue;
    for (const monitor of Object.values(selected)) {
      if (monitor === null || typeof monitor !== 'object' || typeof monitor.file !== 'string') continue;
      // The recorded file is the project.json / scene.pkg / wallpaper asset; the
      // catalog is keyed by its containing project directory.
      const normalized = path.resolve(monitor.file.replace(/\//g, path.sep));
      const dir = path.extname(normalized) === '' ? normalized : path.dirname(normalized);
      if (!dirs.some((known) => pathKey(known) === pathKey(dir))) dirs.push(dir);
    }
  }
  return dirs;
}

/**
 * Discover every installed wallpaper.
 * @param {{extraRoots?: string[]}} [options] - extra Steam or
 *   `wallpaper_engine` roots to inspect in addition to automatic detection.
 * @returns {Promise<Catalog>} the scan result.
 */
export async function scanWallpapers(options = {}) {
  const errors = [];
  const found = new Map();

  const steamRoots = [];
  for (const candidate of [...(await registrySteamRoots()), ...conventionalSteamRoots(), ...(options.extraRoots ?? [])]) {
    const resolved = path.resolve(candidate);
    if (steamRoots.some((root) => pathKey(root) === pathKey(resolved))) continue;
    // Conventional candidates include paths that do not exist on this machine;
    // only confirmed installs contribute libraries and workshop roots.
    if (await isDirectory(resolved)) steamRoots.push(resolved);
  }

  const libraries = [];
  for (const steamRoot of steamRoots) {
    for (const library of await steamLibraryRoots(steamRoot)) {
      if (!libraries.some((known) => pathKey(known) === pathKey(library))) libraries.push(library);
    }
  }

  const enginePaths = [];
  for (const library of libraries) {
    const engineRoot = path.join(library, 'steamapps', 'common', 'wallpaper_engine');
    let entries = [];
    try {
      entries = await scanWorkshopLibrary(library);
    } catch (error) {
      errors.push({ path: library, message: error instanceof Error ? error.message : String(error) });
    }
    for (const record of entries) found.set(record.id, record);

    try {
      const info = await stat(engineRoot);
      if (info.isDirectory() && !enginePaths.some((known) => pathKey(known) === pathKey(engineRoot))) enginePaths.push(engineRoot);
    } catch {
      /* this library has no Wallpaper Engine install */
    }
  }

  for (const engineRoot of enginePaths) {
    try {
      for (const record of await scanLocalProjects(engineRoot)) found.set(record.id, record);
    } catch (error) {
      errors.push({ path: engineRoot, message: error instanceof Error ? error.message : String(error) });
    }
  }

  const entries = [...found.values()].sort((a, b) => {
    const rank = (TYPE_ORDER[a.type] ?? TYPE_ORDER.other) - (TYPE_ORDER[b.type] ?? TYPE_ORDER.other);
    if (rank !== 0) return rank;
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });

  const primaryEngineRoot = enginePaths[0];
  for (const entry of entries) {
    if (primaryEngineRoot !== undefined) entry.engineRoot = primaryEngineRoot;
    if (entry.type === 'scene') {
      const cached = await readSceneCache(entry);
      if (cached !== undefined) {
        entry.sceneVideoFile = cached;
        try {
          entry.sceneVideoMtime = (await stat(cached)).mtimeMs;
        } catch {
          entry.sceneVideoMtime = 0;
        }
      }
    }
  }

  const currentWallpaperIds = [];
  for (const engineRoot of enginePaths) {
    for (const dir of await readActiveWallpaperDirs(engineRoot)) {
      const active = entries.find((entry) => pathKey(entry.dir) === pathKey(dir));
      if (active !== undefined && !currentWallpaperIds.includes(active.id)) currentWallpaperIds.push(active.id);
    }
  }

  return {
    ok: true,
    scannedAt: Date.now(),
    engine: {
      installed: enginePaths.length > 0,
      steamRoots,
      libraries,
      projectRoots: enginePaths,
      workshopRoots: libraries.map((library) => path.join(library, 'steamapps', 'workshop', 'content', WALLPAPER_ENGINE_APP_ID)),
      currentWallpaperIds
    },
    entries,
    errors: errors.slice(0, 20)
  };
}

/**
 * Build the browser-facing catalog. Absolute paths stay on the Host; the
 * browser addresses a wallpaper only through `id` and a media kind.
 * @param {Catalog} catalog - internal scan result.
 * @returns {object} JSON-serializable catalog for the client.
 */
export function publicCatalog(catalog) {
  return {
    ok: true,
    scannedAt: catalog.scannedAt,
    engine: catalog.engine,
    wallpapers: catalog.entries.map((entry) => {
      const kind =
        entry.webFile !== undefined
          ? 'web'
          : entry.mainFile !== undefined
            ? 'video'
            : entry.type === 'scene'
              ? 'scene'
              : 'image';
      return {
        id: entry.id,
        title: entry.title,
        type: entry.type,
        source: entry.source,
        tags: entry.tags,
        contentRating: entry.contentRating,
        ...(entry.workshopId === undefined ? {} : { workshopId: entry.workshopId }),
        kind,
        previewUrl: entry.previewFile === undefined ? null : mediaPath(entry.id, 'preview'),
        videoUrl: entry.mainFile === undefined ? null : mediaPath(entry.id, 'video'),
        sceneVideoUrl: entry.sceneVideoFile === undefined ? null : sceneMediaPath(entry.id, entry.sceneVideoMtime),
        webUrl: entry.webFile === undefined || entry.webEntry === undefined ? null : webPath(entry.id, entry.webEntry),
        recordable: entry.type === 'scene' && entry.engineRoot !== undefined,
        animatedPreview: entry.animatedPreview === true,
        updatedAt: entry.updatedAt
      };
    }),
    errors: catalog.errors
  };
}

/**
 * Relative URL of one media resource.
 * @param {string} id - catalog id.
 * @param {'preview'|'video'} kind - media kind.
 * @returns {string} path served by this plugin's authenticated route.
 */
function mediaPath(id, kind) {
  return '/api/wallpaper-engine/file?id=' + encodeURIComponent(id) + '&kind=' + kind;
}

/**
 * Relative URL of one cached scene loop. The mtime keeps a re-recording from
 * being served from the previous cache entry.
 * @param {string} id - catalog id.
 * @param {number} [mtime] - cache file mtime in milliseconds.
 * @returns {string} authenticated media URL.
 */
function sceneMediaPath(id, mtime) {
  const version = typeof mtime === 'number' && mtime > 0 ? '&v=' + Math.round(mtime) : '';
  return '/api/wallpaper-engine/scene/media?id=' + encodeURIComponent(id) + version;
}

/**
 * Relative URL of a web wallpaper's entry document.
 * @param {string} id - catalog id.
 * @param {string} entry - project-relative entry path.
 * @returns {string} static web route URL.
 */
function webPath(id, entry) {
  const segments = entry.split('/').map((segment) => encodeURIComponent(segment));
  return '/wallpaper-engine/web/' + encodeURIComponent(id) + '/' + segments.join('/');
}

/**
 * Parse one `Range` header against a known total size.
 * @param {string} header - the raw Range header.
 * @param {number} size - total file size in bytes.
 * @returns {{start: number, end: number} | null} a satisfiable range, or null.
 */
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd === '' ? size - 1 : Number(rawEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

/**
 * Stream one file to the browser with Range support.
 * @param {Request} request - incoming authenticated fetch request.
 * @param {string} file - absolute file path.
 * @returns {Promise<Response>} the HTTP response.
 */
export async function serveFile(request, file) {
  if (typeof file !== 'string') {
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  let info;
  try {
    info = await stat(file);
  } catch {
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  if (!info.isFile()) return new Response('Not found', { status: 404 });

  const size = info.size;
  const type = mimeTypeFor(file);
  const headers = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
    'x-content-type-options': 'nosniff'
  };

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: { ...headers, 'content-length': String(size) } });
  }

  const rangeHeader = request.headers.get('range');
  if (rangeHeader !== null) {
    const range = parseRange(rangeHeader, size);
    if (range === null) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, 'content-range': 'bytes */' + size }
      });
    }
    const length = range.end - range.start + 1;
    const stream = Readable.toWeb(createReadStream(file, { start: range.start, end: range.end }));
    return new Response(stream, {
      status: 206,
      headers: {
        ...headers,
        'content-range': 'bytes ' + range.start + '-' + range.end + '/' + size,
        'content-length': String(length)
      }
    });
  }

  const stream = Readable.toWeb(createReadStream(file));
  return new Response(stream, {
    status: 200,
    headers: { ...headers, 'content-length': String(size) }
  });
}

/**
 * Stream one wallpaper file to the browser with Range support.
 * @param {Request} request - incoming authenticated fetch request.
 * @param {WallpaperRecord} entry - catalog record that owns the file.
 * @param {'preview'|'video'} kind - which file to serve.
 * @returns {Promise<Response>} the HTTP response.
 */
export async function serveWallpaperMedia(request, entry, kind) {
  const file = kind === 'video' ? entry.mainFile : entry.previewFile;
  if (file === undefined) {
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return serveFile(request, file);
}

/**
 * Host half of the wallpaper-engine bundle.
 *
 * The Host owns everything the browser must not: filesystem discovery of the
 * local Wallpaper Engine installation and the wallpapers' bytes.
 *
 *  - `GET /api/wallpaper-engine/catalog` returns the detected wallpapers as
 *    JSON, with relative URLs for their preview, video, web entry and cached
 *    scene loop.
 *  - `GET|HEAD /api/wallpaper-engine/file?id=…&kind=preview|video` streams a
 *    wallpaper file with Range support.
 *  - `GET /wallpaper-engine/web/<id>/<path>` serves a web wallpaper's own
 *    files; it runs in a sandboxed iframe, authenticated by the Connection
 *    service like every other route.
 *  - `POST /api/wallpaper-engine/scene/record?id=…` starts a one-time scene
 *    capture, `GET …/scene/status` reports it, and `GET …/scene/media` streams
 *    the cached loop.
 *
 * The browser never names a filesystem path; it names a catalog id, so no
 * request can reach outside the scanned projects.
 *
 * @module
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { mimeTypeFor, publicCatalog, scanWallpapers, serveFile, serveWallpaperMedia } from './scan.js';
import { recordScene, SceneRecordError } from './scene.js';

/** This plugin needs the Connection service, which supplies browser authentication. */
export const inject = ['connection'];

/** Catalog endpoint. */
const CATALOG_PATH = '/api/wallpaper-engine/catalog';
/** Video / preview endpoint. */
const FILE_PATH = '/api/wallpaper-engine/file';
/** Scene recording control endpoints. */
const SCENE_RECORD_PATH = '/api/wallpaper-engine/scene/record';
const SCENE_STATUS_PATH = '/api/wallpaper-engine/scene/status';
const SCENE_MEDIA_PATH = '/api/wallpaper-engine/scene/media';
/** Web wallpaper static route prefix. */
const WEB_PREFIX = '/wallpaper-engine/web';
/** A scan older than this is refreshed on the next catalog request. */
const CATALOG_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * @param {string} message - failure reason.
 * @param {number} [status] - HTTP status.
 * @returns {Response} JSON error response.
 */
function errorResponse(message, status = 500) {
  return Response.json({ ok: false, error: message }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * Send a tiny plain-text response through a Node HTTP response.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {number} status - HTTP status.
 * @param {string} text - body.
 * @returns {void}
 */
function textResponse(res, status, text) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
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
 * Stream one file through a Node HTTP response with Range and CORS support.
 * Web wallpaper documents run in an opaque-origin iframe, so permissive CORS
 * lets their own scripts load sibling assets without exposing anything else.
 * @param {import('node:http').IncomingMessage} req - request.
 * @param {import('node:http').ServerResponse} res - response.
 * @param {string} file - absolute file path.
 * @param {{size: number, isFile: () => boolean}} info - stat result.
 * @returns {void}
 */
function streamNodeFile(req, res, file, info) {
  if (!info.isFile()) {
    textResponse(res, 404, 'Not found');
    return;
  }
  const headers = {
    'content-type': mimeTypeFor(file),
    'cache-control': 'private, max-age=60',
    'x-content-type-options': 'nosniff',
    'access-control-allow-origin': '*',
    'accept-ranges': 'bytes'
  };
  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string') {
    const range = parseRange(rangeHeader, info.size);
    if (range === null) {
      res.writeHead(416, { ...headers, 'content-range': 'bytes */' + info.size });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      'content-range': 'bytes ' + range.start + '-' + range.end + '/' + info.size,
      'content-length': String(range.end - range.start + 1)
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file, { start: range.start, end: range.end })
      .on('error', () => res.destroy())
      .pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': String(info.size) });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}

/**
 * Mount the catalog, media, web wallpaper and scene-capture surfaces.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 */
export function apply(ctx) {
  /** @type {import('./scan.js').Catalog | null} */
  let catalog = null;
  /** @type {Map<string, import('./scan.js').WallpaperRecord>} */
  let index = new Map();
  /** @type {Promise<import('./scan.js').Catalog> | null} */
  let inFlight = null;
  /** @type {{id: string, state: string, code: string, message: string, startedAt: number}} */
  let sceneJob = { id: '', state: 'idle', code: '', message: '', startedAt: 0 };
  const lifetime = new AbortController();

  ctx.effect(
    () => () => {
      lifetime.abort();
    },
    'wallpaper-engine: stop a scene capture on unload'
  );

  /**
   * Return the current catalog, scanning when absent or stale.
   * @param {boolean} force - ignore the cached scan.
   * @returns {Promise<import('./scan.js').Catalog>} the scan result.
   */
  async function ensureCatalog(force) {
    if (force) {
      catalog = null;
      index = new Map();
    }
    if (catalog !== null && Date.now() - catalog.scannedAt < CATALOG_MAX_AGE_MS) return catalog;
    if (inFlight === null) {
      inFlight = scanWallpapers()
        .then((result) => {
          catalog = result;
          index = new Map(result.entries.map((entry) => [entry.id, entry]));
          return result;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  /**
   * Start one scene capture without blocking the request. The settings page
   * polls the status endpoint while the screen is occupied.
   * @param {import('./scan.js').WallpaperRecord} entry - scene wallpaper.
   * @returns {void}
   */
  function startSceneCapture(entry) {
    sceneJob = { id: entry.id, state: 'recording', code: '', message: '', startedAt: Date.now() };
    void recordScene(entry, { signal: lifetime.signal })
      .then((result) => {
        entry.sceneVideoFile = result.videoFile;
        sceneJob = { id: entry.id, state: 'ready', code: '', message: '', startedAt: sceneJob.startedAt };
      })
      .catch((error) => {
        const code =
          error instanceof SceneRecordError ? error.code : error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'record-failed';
        sceneJob = {
          id: entry.id,
          state: code === 'cancelled' ? 'idle' : 'error',
          code,
          message: error instanceof Error ? error.message : String(error),
          startedAt: sceneJob.startedAt
        };
      });
  }

  // Warm the scan during activation. Failure is reported by the route later,
  // and must not prevent the plugin itself from activating.
  void ensureCatalog(false).catch(() => {});

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: CATALOG_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const url = new URL(request.url);
          try {
            const result = await ensureCatalog(url.searchParams.get('refresh') === '1');
            return Response.json(publicCatalog(result), { headers: { 'cache-control': 'no-store' } });
          } catch (error) {
            return errorResponse(error instanceof Error ? error.message : String(error));
          }
        }
      }),
    'wallpaper-engine: catalog route'
  );

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: FILE_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const url = new URL(request.url);
          const id = url.searchParams.get('id') ?? '';
          const kind = url.searchParams.get('kind') === 'video' ? 'video' : 'preview';
          try {
            await ensureCatalog(false);
            const entry = index.get(id);
            if (entry === undefined) {
              return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
            }
            return await serveWallpaperMedia(request, entry, kind);
          } catch (error) {
            return new Response(error instanceof Error ? error.message : String(error), { status: 500 });
          }
        }
      }),
    'wallpaper-engine: media route'
  );

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: SCENE_RECORD_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const url = new URL(request.url);
          const id = url.searchParams.get('id') ?? '';
          if (sceneJob.state === 'recording') {
            return Response.json(
              { ok: false, error: 'busy', code: 'busy' },
              { status: 409, headers: { 'cache-control': 'no-store' } }
            );
          }
          try {
            await ensureCatalog(false);
            const entry = index.get(id);
            if (entry === undefined) return errorResponse('unknown wallpaper', 404);
            if (entry.type !== 'scene') return errorResponse('not a scene wallpaper', 400);
            startSceneCapture(entry);
            return Response.json(
              { ok: true, id, state: 'recording' },
              { status: 202, headers: { 'cache-control': 'no-store' } }
            );
          } catch (error) {
            return errorResponse(error instanceof Error ? error.message : String(error));
          }
        }
      }),
    'wallpaper-engine: scene record route'
  );

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: SCENE_STATUS_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const url = new URL(request.url);
          const id = url.searchParams.get('id') ?? '';
          if (sceneJob.id === id) {
            return Response.json(
              { ok: true, id, state: sceneJob.state, code: sceneJob.code, message: sceneJob.message, elapsedMs: Date.now() - sceneJob.startedAt },
              { headers: { 'cache-control': 'no-store' } }
            );
          }
          try {
            await ensureCatalog(false);
            const entry = index.get(id);
            return Response.json(
              { ok: true, id, state: entry?.sceneVideoFile === undefined ? 'idle' : 'ready', code: '', message: '' },
              { headers: { 'cache-control': 'no-store' } }
            );
          } catch (error) {
            return errorResponse(error instanceof Error ? error.message : String(error));
          }
        }
      }),
    'wallpaper-engine: scene status route'
  );

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: SCENE_MEDIA_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: async (request) => {
          const url = new URL(request.url);
          const id = url.searchParams.get('id') ?? '';
          try {
            await ensureCatalog(false);
            const entry = index.get(id);
            if (entry?.sceneVideoFile === undefined) {
              return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
            }
            return await serveFile(request, entry.sceneVideoFile);
          } catch (error) {
            return new Response(error instanceof Error ? error.message : String(error), { status: 500 });
          }
        }
      }),
    'wallpaper-engine: scene media route'
  );

  // Web wallpapers consist of many sibling assets, so they need a prefix route
  // on the Web carrier rather than one exact fetch path.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () =>
        webCtx.webServer.register({
          kind: 'prefix',
          path: WEB_PREFIX,
          handler: (req, res) => {
            void serveWebWallpaper(req, res);
          }
        }),
      'wallpaper-engine: web wallpaper assets'
    );
  });

  /**
   * Serve one file of a web wallpaper after Connection's trust checks.
   * @param {import('node:http').IncomingMessage} req - request.
   * @param {import('node:http').ServerResponse} res - response.
   * @returns {Promise<void>} after the response is owned.
   */
  async function serveWebWallpaper(req, res) {
    const rejection = ctx.connection.requestRejection({ headers: req.headers });
    if (rejection !== undefined) {
      textResponse(res, rejection, 'Unauthorized');
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith(WEB_PREFIX + '/')) {
      textResponse(res, 404, 'Not found');
      return;
    }
    let segments;
    try {
      segments = url.pathname
        .slice(WEB_PREFIX.length + 1)
        .split('/')
        .map((segment) => decodeURIComponent(segment));
    } catch {
      textResponse(res, 400, 'Bad request');
      return;
    }
    const id = segments.shift() ?? '';
    if (segments.some((segment) => segment === '..' || segment === '.' || segment.includes('/') || segment.includes('\\') || segment.includes('\0'))) {
      textResponse(res, 403, 'Forbidden');
      return;
    }
    try {
      await ensureCatalog(false);
      const entry = index.get(id);
      if (entry?.webFile === undefined) {
        textResponse(res, 404, 'Not found');
        return;
      }
      const relative = segments.filter((segment) => segment !== '').join('/');
      let file = relative === '' ? entry.webFile : path.resolve(entry.dir, relative);
      const inside = path.relative(entry.dir, file);
      if (inside.startsWith('..') || path.isAbsolute(inside)) {
        textResponse(res, 403, 'Forbidden');
        return;
      }
      let info;
      try {
        info = await stat(file);
      } catch {
        textResponse(res, 404, 'Not found');
        return;
      }
      if (info.isDirectory()) {
        file = path.join(file, 'index.html');
        try {
          info = await stat(file);
        } catch {
          textResponse(res, 404, 'Not found');
          return;
        }
      }
      streamNodeFile(req, res, file, info);
    } catch (error) {
      textResponse(res, 500, error instanceof Error ? error.message : String(error));
    }
  }
}

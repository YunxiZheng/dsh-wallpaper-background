/**
 * Browser half of the wallpaper-engine bundle.
 *
 * Two contributions, one shared store:
 *  1. `shell.overlay` installs the always-mounted backdrop controller. It loads
 *     the Host catalog, then portals a wallpaper layer into the direct child of
 *     the Conversation panel's `data-slot="main.conversation"` anchor. That
 *     layer is absolutely positioned with `z-index:-1` inside an isolated
 *     stacking context, so it paints above the panel's own theme background but
 *     below every header, chat row and composer.
 *  2. `settings.section` contributes the "Wallpaper Engine background" page: the
 *     detected gallery, the selected wallpaper, and the display options.
 *
 * Preferences are small and live in `localStorage`; the wallpaper bytes are
 * served by this package's Host half and never copied into the browser.
 */
window.__ModuleLoader__.load({
  id: 'dsh-wallpaper-background',
  factory: (require) => {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;

    /** Settings dictionary namespace. */
    const NS = 'wallpaper.engine';
    /** Class prefix owned by this plugin. */
    const PREFIX = 'dshwe';
    /** Browser-local preference key. */
    const PREFS_KEY = 'dsh.wallpaper-engine.prefs.v1';
    /** Host catalog endpoint. */
    const CATALOG_URL = '/api/wallpaper-engine/catalog';
    /**
     * The Conversation panel anchor. `SlotOutlet` renders one `data-slot` anchor
     * per slot; its direct child is the ConversationRoot whose background this
     * package paints behind.
     */
    const ANCHOR_SELECTOR = '[data-slot="main.conversation"]';
    const PANEL_SELECTOR = ANCHOR_SELECTOR + '>div';

    /** Fit modes, in Wallpaper Engine's own vocabulary. */
    const FIT_VALUES = ['cover', 'contain', 'fill', 'none'];
    /** Nine alignments; the value is a valid CSS `object-position`. */
    const ANCHOR_VALUES = [
      ['top left', 'anchorTopLeft'],
      ['top', 'anchorTop'],
      ['top right', 'anchorTopRight'],
      ['left', 'anchorLeft'],
      ['center', 'anchorCenter'],
      ['right', 'anchorRight'],
      ['bottom left', 'anchorBottomLeft'],
      ['bottom', 'anchorBottom'],
      ['bottom right', 'anchorBottomRight']
    ];
    const ANCHOR_SET = new Set(ANCHOR_VALUES.map(([value]) => value));

    /** @typedef {{ enabled: boolean, wallpaperId: string, opacity: number, fit: string, zoom: number, anchor: string, rate: number, volume: number, blur: number, brightness: number, parallax: boolean }} Prefs */

    /** Defaults: nothing selected, and an opacity that keeps chat text readable. */
    const DEFAULT_PREFS = {
      enabled: true,
      initialized: false,
      wallpaperId: '',
      opacity: 0.32,
      fit: 'cover',
      zoom: 1,
      anchor: 'center',
      rate: 1,
      volume: 0,
      blur: 0,
      brightness: 1,
      parallax: false
    };

    //#region locale dictionaries
    /** English copy. */
    const en = {
      nav: 'Wallpaper Engine',
      title: 'Wallpaper Engine background',
      intro:
        'Use a wallpaper installed by Wallpaper Engine as the conversation background. Pick one below, then tune how it fills the area, how it moves, and how strongly it shows through so text stays readable.',
      detecting: 'Detecting Wallpaper Engine…',
      detected: 'Wallpaper Engine detected',
      missing: 'No Wallpaper Engine installation found. Install it through Steam and subscribe to at least one wallpaper.',
      refresh: 'Scan again',
      refreshing: 'Scanning…',
      countPrefix: 'Found',
      countUnit: 'wallpapers',
      locationLabel: 'Location',
      scanError: 'Some folders could not be read:',
      galleryTitle: 'Installed wallpapers',
      optionsTitle: 'Display options',
      searchPlaceholder: 'Search by name, tag or type…',
      emptyGallery: 'No wallpaper matches this search.',
      noSelection: 'No wallpaper selected yet. Pick one from the list and it appears behind the conversation immediately.',
      selectedTitle: 'Current wallpaper',
      enabledTitle: 'Show the wallpaper',
      enabledDesc: 'Turn off to restore the default conversation background.',
      opacityTitle: 'Opacity',
      opacityDesc: 'Lower values keep the wallpaper subtle and the text crisp; 20%–50% works well.',
      fitTitle: 'Scaling',
      fitDesc: 'How the wallpaper fills the conversation area.',
      fitCover: 'Fill',
      fitContain: 'Fit',
      fitStretch: 'Stretch',
      fitOriginal: 'Original',
      zoomTitle: 'Zoom',
      zoomDesc: 'Magnify the wallpaper to emphasize a detail.',
      anchorTitle: 'Alignment',
      anchorDesc: 'Anchor used when the wallpaper is cropped or scaled.',
      anchorTopLeft: 'Top left',
      anchorTop: 'Top',
      anchorTopRight: 'Top right',
      anchorLeft: 'Left',
      anchorCenter: 'Center',
      anchorRight: 'Right',
      anchorBottomLeft: 'Bottom left',
      anchorBottom: 'Bottom',
      anchorBottomRight: 'Bottom right',
      parallaxTitle: 'Mouse parallax',
      parallaxDesc: 'Let the wallpaper drift slightly with the pointer, like a live wallpaper.',
      blurTitle: 'Blur',
      blurDesc: 'A little blur can make long text easier to read.',
      brightnessTitle: 'Brightness',
      brightnessDesc: 'Brighten or dim the wallpaper.',
      rateTitle: 'Playback speed',
      rateDesc: 'Video wallpapers only.',
      volumeTitle: 'Volume',
      volumeDesc: 'Video wallpapers only. Silent by default.',
      typeVideo: 'Video',
      typeScene: 'Scene',
      typeWeb: 'Web',
      typeApplication: 'Application',
      typeOther: 'Wallpaper',
      typeImage: 'Image',
      sourceWorkshop: 'Workshop',
      sourceLocal: 'Local project',
      currentBadge: 'On desktop',
      animatedBadge: 'Animated',
      staticBadge: 'Preview',
      sceneNeedsCapture: 'Needs capture',
      sceneReady: 'Recorded',
      sceneRecordTitle: 'Animated scene',
      sceneRecordDesc:
        'Wallpaper Engine renders scene wallpapers itself. Record one short loop: the screen is taken over for about 15 seconds, then the cached animation plays behind the conversation.',
      sceneRecordStart: 'Record animation',
      sceneRerecord: 'Record again',
      sceneRecording: 'Recording with Wallpaper Engine… the screen is in use and returns automatically.',
      sceneRecordConfirm: 'Wallpaper Engine will cover the screen for about 15 seconds while recording this scene. Continue?',
      sceneCachedTitle: 'Animated scene recorded',
      sceneCachedDesc: 'The cached loop plays behind the conversation. Record again after updating this wallpaper in Wallpaper Engine.',
      sceneRecordFailed: 'Recording failed.',
      sceneFfmpegMissing: 'Recording a scene needs ffmpeg. Install it with "winget install Gyan.FFmpeg" and try again.',
      sceneWeNotRunning: 'Start Wallpaper Engine (tray) first, then try again.',
      sceneWindowTimeout: 'Wallpaper Engine did not open the scene window in time.',
      sceneBusy: 'Another scene is being recorded right now.',
      webLive: 'Live web',
      webNote: 'Web wallpapers run live in a sandboxed frame; audio and local storage may be restricted by the browser.',
      webUnavailable: 'This web wallpaper has no HTML entry, so its preview image is shown.',
      webFitNote: 'A web wallpaper lays itself out inside the frame; use zoom to scale it.',
      tagsFilter: 'Filter by tag',
      tagsAll: 'All',
      staticNote:
        'Video wallpapers play directly, web wallpapers run live in a sandboxed frame, and scene wallpapers can be recorded once with Wallpaper Engine for a cached loop.',
      footnote:
        'Wallpaper files are read from this computer only and are never uploaded. The locations above come from the Steam library detected at startup.',
      errorCatalog: 'Could not read the wallpaper catalog.',
      mediaFallback: 'This wallpaper video could not be played here, so its preview image is shown instead.',
      noPreview: 'No preview',
      tagsLabel: 'Tags',
      typeLabel: 'Type'
    };
    /** Simplified Chinese copy, key-set matched to {@link en}. */
    const zh = {
      nav: '壁纸引擎背景',
      title: '壁纸引擎背景',
      intro:
        '把本机 Wallpaper Engine 已安装的壁纸用作对话区域背景。选择下方任意一张壁纸，再调整填充方式、动态效果和显示强度，让文字始终清晰可读。',
      detecting: '正在检测 Wallpaper Engine…',
      detected: '已检测到 Wallpaper Engine',
      missing: '未检测到 Wallpaper Engine。请确认已通过 Steam 安装并订阅至少一张壁纸。',
      refresh: '重新检测',
      refreshing: '检测中…',
      countPrefix: '共',
      countUnit: '张壁纸',
      locationLabel: '位置',
      scanError: '以下目录无法读取：',
      galleryTitle: '已安装的壁纸',
      optionsTitle: '显示选项',
      searchPlaceholder: '按名称、标签或类型搜索…',
      emptyGallery: '没有匹配的壁纸。',
      noSelection: '还没有选择壁纸。从列表中选择一张，它会立即显示在对话区域背后。',
      selectedTitle: '当前壁纸',
      enabledTitle: '显示壁纸背景',
      enabledDesc: '关闭后恢复默认的对话区域背景。',
      opacityTitle: '不透明度',
      opacityDesc: '数值越低壁纸越淡、文字越清晰；建议使用 20%–50%。',
      fitTitle: '填充方式',
      fitDesc: '壁纸如何适配对话区域。',
      fitCover: '裁剪填充',
      fitContain: '完整显示',
      fitStretch: '拉伸',
      fitOriginal: '原始大小',
      zoomTitle: '缩放',
      zoomDesc: '放大壁纸以突出细节。',
      anchorTitle: '对齐位置',
      anchorDesc: '壁纸被裁剪或缩放时的对齐锚点。',
      anchorTopLeft: '左上',
      anchorTop: '上',
      anchorTopRight: '右上',
      anchorLeft: '左',
      anchorCenter: '居中',
      anchorRight: '右',
      anchorBottomLeft: '左下',
      anchorBottom: '下',
      anchorBottomRight: '右下',
      parallaxTitle: '鼠标视差',
      parallaxDesc: '壁纸随鼠标轻微漂移，接近动态壁纸的观感。',
      blurTitle: '模糊',
      blurDesc: '轻微模糊能让长段文字更易读。',
      brightnessTitle: '亮度',
      brightnessDesc: '调整壁纸的明暗。',
      rateTitle: '播放速度',
      rateDesc: '仅对视频壁纸生效。',
      volumeTitle: '音量',
      volumeDesc: '仅对视频壁纸生效，默认静音。',
      typeVideo: '视频',
      typeScene: '场景',
      typeWeb: '网页',
      typeApplication: '应用',
      typeOther: '壁纸',
      typeImage: '图片',
      sourceWorkshop: '创意工坊',
      sourceLocal: '本地项目',
      currentBadge: '桌面正在使用',
      animatedBadge: '动态',
      staticBadge: '预览',
      sceneNeedsCapture: '待录制',
      sceneReady: '已录制',
      sceneRecordTitle: '动态场景',
      sceneRecordDesc:
        '场景壁纸由壁纸引擎本体渲染。录制一次即可：屏幕会被占用约 15 秒，之后缓存的动画会在对话区域背后循环播放。',
      sceneRecordStart: '录制动态画面',
      sceneRerecord: '重新录制',
      sceneRecording: '正在用壁纸引擎录制… 屏幕正在被占用，完成后会自动恢复。',
      sceneRecordConfirm: '开始后壁纸引擎会全屏占用屏幕约 15 秒来录制这张场景壁纸，期间请勿操作。继续吗？',
      sceneCachedTitle: '动态场景已录制',
      sceneCachedDesc: '缓存的循环动画正在对话区域背后播放。如果在壁纸引擎里更新了这张壁纸，可以重新录制。',
      sceneRecordFailed: '录制失败。',
      sceneFfmpegMissing: '录制场景需要 ffmpeg。请先安装（winget install Gyan.FFmpeg）再重试。',
      sceneWeNotRunning: '请先启动壁纸引擎（托盘程序）再重试。',
      sceneWindowTimeout: '壁纸引擎没有及时打开场景窗口。',
      sceneBusy: '另一张场景壁纸正在录制中。',
      webLive: '网页实时',
      webNote: '网页壁纸在沙盒中实时运行；声音和本地存储可能受浏览器限制。',
      webUnavailable: '这张网页壁纸没有 HTML 入口，因此显示预览图。',
      webFitNote: '网页壁纸会在框架内自行布局，可用缩放调整大小。',
      tagsFilter: '按标签筛选',
      tagsAll: '全部',
      staticNote: '视频壁纸直接播放，网页壁纸在沙盒中实时运行；场景壁纸可以用壁纸引擎录制一次，之后循环播放缓存动画。',
      footnote: '壁纸文件只从本机读取，不会上传；上方位置来自启动时检测到的 Steam 库。',
      errorCatalog: '读取壁纸列表失败。',
      mediaFallback: '这张壁纸的视频无法在此播放，已改用预览图显示。',
      noPreview: '无预览图',
      tagsLabel: '标签',
      typeLabel: '类型'
    };
    //#endregion

    //#region store
    /**
     * @param {unknown} value - candidate number.
     * @param {number} min - lower bound.
     * @param {number} max - upper bound.
     * @param {number} fallback - value for a non-number.
     * @returns {number} clamped number.
     */
    function clamp(value, min, max, fallback) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
      return Math.min(max, Math.max(min, value));
    }

    /**
     * Accept only a well-formed preference document; older or hand-edited
     * storage falls back field by field.
     * @param {unknown} input - parsed storage document.
     * @returns {Prefs} a complete preference set.
     */
    function normalizePrefs(input) {
      const next = { ...DEFAULT_PREFS };
      if (input === null || typeof input !== 'object') return next;
      const source = input;
      if (typeof source.enabled === 'boolean') next.enabled = source.enabled;
      if (typeof source.initialized === 'boolean') next.initialized = source.initialized;
      if (typeof source.wallpaperId === 'string') next.wallpaperId = source.wallpaperId;
      next.opacity = clamp(source.opacity, 0, 1, next.opacity);
      if (typeof source.fit === 'string' && FIT_VALUES.includes(source.fit)) next.fit = source.fit;
      next.zoom = clamp(source.zoom, 0.5, 2.5, next.zoom);
      if (typeof source.anchor === 'string' && ANCHOR_SET.has(source.anchor)) next.anchor = source.anchor;
      next.rate = clamp(source.rate, 0.25, 3, next.rate);
      next.volume = clamp(source.volume, 0, 100, next.volume);
      next.blur = clamp(source.blur, 0, 24, next.blur);
      next.brightness = clamp(source.brightness, 0.4, 1.8, next.brightness);
      if (typeof source.parallax === 'boolean') next.parallax = source.parallax;
      return next;
    }

    /**
     * Read saved preferences, tolerating disabled browser storage.
     * @returns {Prefs} saved preferences or the defaults.
     */
    function readPrefs() {
      try {
        const stored = globalThis.localStorage.getItem(PREFS_KEY);
        if (stored === null || stored === '') return normalizePrefs(null);
        return normalizePrefs(JSON.parse(stored));
      } catch {
        return normalizePrefs(null);
      }
    }

    /** @type {{ prefs: Prefs, catalog: { status: string, engine: any, wallpapers: any[], errors: any[], error: string }, mediaFailureId: string, sceneJob: any }} */
    let state = {
      prefs: readPrefs(),
      catalog: { status: 'idle', engine: null, wallpapers: [], errors: [], error: '' },
      mediaFailureId: '',
      sceneJob: null
    };
    const subscribers = new Set();

    /**
     * Replace the store and notify renderers.
     * @param {object} patch - top-level fields to change.
     * @returns {void}
     */
    function setState(patch) {
      state = { ...state, ...patch };
      for (const listener of [...subscribers]) {
        try {
          listener();
        } catch {
          /* one broken subscriber must not keep the store from others */
        }
      }
    }

    /**
     * Subscribe a component to the store.
     * @returns {typeof state} the current snapshot.
     */
    function useStore() {
      const [snapshot, setSnapshot] = React.useState(state);
      React.useEffect(() => {
        setSnapshot(state);
        const listener = () => setSnapshot(state);
        subscribers.add(listener);
        return () => {
          subscribers.delete(listener);
        };
      }, []);
      return snapshot;
    }

    /**
     * Persist preferences. Failure is ignored: the page still works until reload.
     * @returns {void}
     */
    function persistPrefs() {
      try {
        globalThis.localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
      } catch {
        /* storage may be unavailable; keep the in-memory preference */
      }
    }

    /**
     * Commit one preference change.
     * @param {Partial<Prefs>} patch - fields to change.
     * @returns {void}
     */
    function commit(patch) {
      const next = normalizePrefs({ ...state.prefs, ...patch });
      const cleared = next.wallpaperId !== state.prefs.wallpaperId ? '' : state.mediaFailureId;
      state = { ...state, prefs: next, mediaFailureId: cleared };
      persistPrefs();
      setState({});
    }

    /** One in-flight catalog read, so the page and the backdrop share it. */
    let catalogRequest = null;

    /**
     * Read the Host catalog.
     * @param {boolean} force - ask the Host to rescan the disk.
     * @returns {Promise<void>} after the store reflects the result.
     */
    async function loadCatalog(force) {
      if (catalogRequest !== null && !force) return catalogRequest;
      setState({ catalog: { ...state.catalog, status: 'loading', error: '' } });
      catalogRequest = (async () => {
        try {
          const response = await fetch(CATALOG_URL + (force ? '?refresh=1' : ''), {
            credentials: 'same-origin',
            headers: { accept: 'application/json' }
          });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          const payload = await response.json();
          if (payload === null || typeof payload !== 'object' || payload.ok !== true) {
            throw new Error(payload !== null && typeof payload === 'object' && typeof payload.error === 'string' ? payload.error : 'invalid catalog');
          }
          const wallpapers = Array.isArray(payload.wallpapers) ? payload.wallpapers.filter(isWallpaper) : [];
          setState({
            catalog: {
              status: 'ready',
              engine: payload.engine !== null && typeof payload.engine === 'object' ? payload.engine : null,
              wallpapers,
              errors: Array.isArray(payload.errors) ? payload.errors : [],
              error: ''
            }
          });
          // Drop a saved selection that no longer exists on disk.
          if (state.prefs.wallpaperId !== '' && !wallpapers.some((wallpaper) => wallpaper.id === state.prefs.wallpaperId)) {
            commit({ wallpaperId: '' });
          }
          // First run: mirror the wallpaper the desktop currently shows, so the
          // conversation starts with something familiar instead of an empty stage.
          // The Host only reports `currentWallpaperIds` from a build that knows
          // how to read Wallpaper Engine's config; an absent field means this page
          // is talking to an older Host, so leave the first run armed.
          if (!state.prefs.initialized && payload.engine !== null && typeof payload.engine === 'object' && Array.isArray(payload.engine.currentWallpaperIds)) {
            const currentIds = payload.engine.currentWallpaperIds;
            const desktop = currentIds
              .map((id) => wallpapers.find((wallpaper) => wallpaper.id === id))
              .find((wallpaper) => wallpaper !== undefined);
            commit({
              initialized: true,
              ...(desktop === undefined ? {} : { wallpaperId: desktop.id, enabled: true })
            });
          }
          const selectedAfterInit = wallpapers.find((wallpaper) => wallpaper.id === state.prefs.wallpaperId);
          if (selectedAfterInit !== undefined && selectedAfterInit.kind === 'scene' && typeof selectedAfterInit.sceneVideoUrl !== 'string') {
            void resumeSceneStatus(selectedAfterInit.id);
          }
        } catch (error) {
          setState({
            catalog: {
              ...state.catalog,
              status: 'error',
              error: error instanceof Error ? error.message : String(error)
            }
          });
        } finally {
          catalogRequest = null;
        }
      })();
      return catalogRequest;
    }

    /**
     * @param {unknown} value - one catalog row.
     * @returns {boolean} whether it carries the fields the UI needs.
     */
    function isWallpaper(value) {
      if (value === null || typeof value !== 'object') return false;
      const kind = value.kind;
      if (kind !== 'video' && kind !== 'image' && kind !== 'scene' && kind !== 'web') return false;
      const hasMedia =
        typeof value.previewUrl === 'string' ||
        typeof value.videoUrl === 'string' ||
        typeof value.sceneVideoUrl === 'string' ||
        typeof value.webUrl === 'string';
      return (
        typeof value.id === 'string' &&
        typeof value.title === 'string' &&
        typeof value.type === 'string' &&
        hasMedia
      );
    }

    /** @param {number} ms - delay. @returns {Promise<void>} resolves later. */
    function sleep(ms) {
      return new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
    }

    /**
     * Start a one-time scene capture on the Host. The Host owns the Wallpaper
     * Engine window and the ffmpeg recording; the page only polls.
     * @param {any} wallpaper - selected scene wallpaper.
     * @returns {Promise<void>} after the request is accepted.
     */
    async function startSceneRecord(wallpaper) {
      if (state.sceneJob !== null && state.sceneJob.state === 'recording') return;
      setState({ sceneJob: { id: wallpaper.id, state: 'starting', code: '', message: '' } });
      try {
        const response = await fetch('/api/wallpaper-engine/scene/record?id=' + encodeURIComponent(wallpaper.id), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload === null || payload.ok !== true) {
          throw new Error(payload !== null && typeof payload.error === 'string' ? payload.error : 'HTTP ' + response.status);
        }
        setState({ sceneJob: { id: wallpaper.id, state: 'recording', code: '', message: '' } });
        void pollSceneRecord(wallpaper.id);
      } catch (error) {
        setState({
          sceneJob: { id: wallpaper.id, state: 'error', code: '', message: error instanceof Error ? error.message : String(error) }
        });
      }
    }

    /**
     * Re-attach to a capture that was already running when this page loaded.
     * @param {string} id - selected scene wallpaper id.
     * @returns {Promise<void>} after the status read.
     */
    async function resumeSceneStatus(id) {
      if (state.sceneJob !== null) return;
      try {
        const response = await fetch('/api/wallpaper-engine/scene/status?id=' + encodeURIComponent(id), {
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        const payload = await response.json();
        if (payload !== null && typeof payload === 'object' && (payload.state === 'recording' || payload.state === 'starting')) {
          setState({ sceneJob: { id, state: payload.state, code: '', message: '' } });
          void pollSceneRecord(id);
        }
      } catch {
        /* a status read is best effort; the record button still works */
      }
    }

    /**
     * Poll a running scene capture until it settles, then reload the catalog so
     * the new loop URL reaches the selected wallpaper.
     * @param {string} id - wallpaper id.
     * @returns {Promise<void>} after a terminal state.
     */
    async function pollSceneRecord(id) {
      const started = Date.now();
      while (Date.now() - started < 300000) {
        await sleep(1200);
        try {
          const response = await fetch('/api/wallpaper-engine/scene/status?id=' + encodeURIComponent(id), {
            credentials: 'same-origin',
            headers: { accept: 'application/json' }
          });
          const payload = await response.json();
          if (payload === null || typeof payload !== 'object') throw new Error('invalid status');
          if (payload.state === 'ready') {
            setState({ sceneJob: null });
            await loadCatalog(true);
            return;
          }
          if (payload.state === 'error') {
            setState({ sceneJob: { id, state: 'error', code: payload.code ?? '', message: payload.message ?? '' } });
            return;
          }
          if (payload.state === 'idle') {
            setState({ sceneJob: null });
            return;
          }
          setState({ sceneJob: { id, state: payload.state, code: '', message: '' } });
        } catch (error) {
          setState({ sceneJob: { id, state: 'error', code: '', message: error instanceof Error ? error.message : String(error) } });
          return;
        }
      }
      setState({ sceneJob: { id, state: 'error', code: 'timeout', message: 'recording timed out' } });
    }
    //#endregion

    //#region helpers
    /**
     * Localized label for what the wallpaper actually renders as.
     * @param {any} wallpaper - catalog row.
     * @param {(key: string) => string} t - translate.
     * @returns {string} label.
     */
    function kindLabel(wallpaper, t) {
      if (wallpaper.kind === 'video') return t('typeVideo');
      if (wallpaper.kind === 'scene') return t('typeScene');
      if (wallpaper.kind === 'web') return t('typeWeb');
      return t('typeImage');
    }

    /**
     * Localized explanation for a failed scene capture.
     * @param {{code?: string, message?: string}} job - failed job.
     * @param {(key: string) => string} t - translate.
     * @returns {string} message.
     */
    function sceneErrorText(job, t) {
      const code = typeof job.code === 'string' ? job.code : '';
      if (code === 'ffmpeg-missing') return t('sceneFfmpegMissing');
      if (code === 'we-not-running') return t('sceneWeNotRunning');
      if (code === 'scene-window-timeout') return t('sceneWindowTimeout');
      if (code === 'busy') return t('sceneBusy');
      if (code === 'record-failed' || code === 'timeout') return t('sceneRecordFailed');
      return t('sceneRecordFailed') + (typeof job.message === 'string' && job.message !== '' ? ' (' + job.message + ')' : '');
    }

    /**
     * Format a multiplier without trailing zeros.
     * @param {number} value - playback rate.
     * @returns {string} e.g. `1×`.
     */
    function formatRate(value) {
      return (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, '') + '×';
    }

    /**
     * Find the Conversation panel's root element.
     * @returns {HTMLElement | null} portal target.
     */
    function findPanel() {
      const panel = document.querySelector(PANEL_SELECTOR);
      return panel instanceof HTMLElement ? panel : null;
    }

    /**
     * Track the Conversation panel element across Session and panel switches.
     * @returns {HTMLElement | null} the current portal target.
     */
    function useConversationPanel() {
      const [panel, setPanel] = React.useState(null);
      React.useEffect(() => {
        let current = null;
        const resolve = () => {
          const next = findPanel();
          if (next !== current) {
            current = next;
            setPanel(next);
          }
        };
        resolve();
        const observers = [];
        const anchor = document.querySelector(ANCHOR_SELECTOR);
        if (anchor !== null) {
          // The anchor's own child is the panel; the anchor itself can be
          // replaced when the main column switches to another panel.
          const inner = new MutationObserver(resolve);
          inner.observe(anchor, { childList: true });
          observers.push(inner);
          if (anchor.parentElement !== null) {
            const outer = new MutationObserver(resolve);
            outer.observe(anchor.parentElement, { childList: true });
            observers.push(outer);
          }
        } else {
          // Conversation is not mounted yet (another main panel is open).
          const root = document.getElementById('root');
          if (root !== null) {
            const late = new MutationObserver(resolve);
            late.observe(root, { childList: true, subtree: true });
            observers.push(late);
          }
        }
        return () => {
          for (const observer of observers) observer.disconnect();
        };
      }, []);
      return panel;
    }

    /**
     * Publish a video failure so the settings page can explain the fallback.
     * @param {string} id - wallpaper id.
     * @returns {void}
     */
    function reportMediaFailure(id) {
      setState({ mediaFailureId: id });
    }
    //#endregion

    //#region backdrop
    /**
     * Base rules for the layer. The isolation on the panel root is what lets a
     * negative-z-index child paint above that root's own background yet below
     * its header, chat rows and composer.
     */
    const BACKDROP_CSS =
      PANEL_SELECTOR + '{isolation:isolate}' +
      '.' + PREFIX + '-layer{position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none;background:transparent}' +
      '.' + PREFIX + '-media{display:block;width:100%;height:100%;border:0;will-change:transform}' +
      '@media (prefers-reduced-motion:reduce){.' + PREFIX + '-media{will-change:auto}}';

    /**
     * Apply the pointer-parallax drift directly to the media element, so a
     * pointer move does not re-render React.
     * @param {React.RefObject<HTMLElement>} ref - media element.
     * @param {boolean} enabled - whether parallax is on.
     * @param {number} scale - current CSS scale.
     * @returns {void}
     */
    function useParallax(ref, enabled, scale, mediaKey) {
      React.useEffect(() => {
        const element = ref.current;
        if (element === null) return undefined;
        if (!enabled) {
          element.style.transform = 'scale(' + scale + ')';
          return undefined;
        }
        let targetX = 0;
        let targetY = 0;
        let currentX = 0;
        let currentY = 0;
        let frame = 0;
        const tick = () => {
          currentX += (targetX - currentX) * 0.08;
          currentY += (targetY - currentY) * 0.08;
          element.style.transform =
            'translate3d(' + (currentX * 16).toFixed(2) + 'px,' + (currentY * 11).toFixed(2) + 'px,0) scale(' + scale + ')';
          if (Math.abs(targetX - currentX) > 0.001 || Math.abs(targetY - currentY) > 0.001) {
            frame = requestAnimationFrame(tick);
          } else {
            frame = 0;
          }
        };
        const onPointerMove = (event) => {
          targetX = (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
          targetY = (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
          if (frame === 0) frame = requestAnimationFrame(tick);
        };
        window.addEventListener('pointermove', onPointerMove, { passive: true });
        return () => {
          window.removeEventListener('pointermove', onPointerMove);
          if (frame !== 0) cancelAnimationFrame(frame);
        };
      }, [enabled, scale, mediaKey, ref]);
    }

    /**
     * Keep a playing video in sync with the selected speed and volume.
     * @param {React.RefObject<HTMLVideoElement>} ref - video element.
     * @param {boolean} active - whether a video is rendered.
     * @param {string} wallpaperId - current wallpaper id.
     * @param {Prefs} prefs - display preferences.
     * @returns {void}
     */
    function useVideoSync(ref, active, wallpaperId, prefs) {
      React.useEffect(() => {
        const video = ref.current;
        if (!active || video === null) return undefined;
        const sync = () => {
          video.playbackRate = prefs.rate;
          video.volume = Math.min(1, Math.max(0, prefs.volume / 100));
          video.muted = prefs.volume <= 0;
        };
        sync();
        const play = () => {
          const attempt = video.play();
          if (attempt !== undefined && typeof attempt.catch === 'function') {
            attempt.catch(() => {
              // Autoplay with sound may be refused; keep the animation running muted.
              video.muted = true;
              const retry = video.play();
              if (retry !== undefined && typeof retry.catch === 'function') retry.catch(() => {});
            });
          }
        };
        play();
        video.addEventListener('loadedmetadata', sync);
        video.addEventListener('loadeddata', play);
        return () => {
          video.removeEventListener('loadedmetadata', sync);
          video.removeEventListener('loadeddata', play);
        };
      }, [active, wallpaperId, prefs.rate, prefs.volume, ref]);
    }

    /**
     * The wallpaper layer mounted behind the conversation.
     * @param {{ wallpaper: any, prefs: Prefs }} props - selected wallpaper and options.
     * @returns {import('react').ReactElement} the layer.
     */
    function WallpaperLayer(props) {
      const { wallpaper, prefs } = props;
      const [failed, setFailed] = React.useState(false);
      const mediaRef = React.useRef(null);
      const sceneVideoUrl = wallpaper.kind === 'scene' && typeof wallpaper.sceneVideoUrl === 'string' ? wallpaper.sceneVideoUrl : null;
      const videoSource =
        wallpaper.kind === 'video' && typeof wallpaper.videoUrl === 'string' ? wallpaper.videoUrl : sceneVideoUrl;
      const hasVideo = videoSource !== null && !failed;
      const isWeb = !hasVideo && wallpaper.kind === 'web' && typeof wallpaper.webUrl === 'string' && !failed;
      const scale = prefs.zoom * (1 + prefs.blur / 120) * (prefs.parallax ? 1.06 : 1);
      useParallax(mediaRef, prefs.parallax, scale, hasVideo ? 'video' : isWeb ? 'web' : 'image');
      useVideoSync(mediaRef, hasVideo, wallpaper.id, prefs);

      const mediaStyle = {
        objectFit: prefs.fit,
        objectPosition: prefs.anchor,
        transformOrigin: prefs.anchor,
        opacity: prefs.opacity,
        filter: 'blur(' + prefs.blur + 'px) brightness(' + prefs.brightness + ')'
      };

      let media = null;
      if (hasVideo) {
        media = h('video', {
          ref: mediaRef,
          className: PREFIX + '-media',
          src: videoSource,
          autoPlay: true,
          loop: true,
          muted: prefs.volume <= 0,
          playsInline: true,
          preload: 'auto',
          tabIndex: -1,
          'aria-hidden': 'true',
          disablePictureInPicture: true,
          draggable: false,
          style: mediaStyle,
          onError: () => {
            setFailed(true);
            reportMediaFailure(wallpaper.id);
          }
        });
      } else if (isWeb) {
        media = h('iframe', {
          ref: mediaRef,
          className: PREFIX + '-media ' + PREFIX + '-web',
          src: wallpaper.webUrl,
          sandbox: 'allow-scripts',
          allow: 'autoplay; fullscreen',
          referrerPolicy: 'no-referrer',
          loading: 'eager',
          tabIndex: -1,
          title: '',
          'aria-hidden': 'true',
          style: mediaStyle,
          onError: () => setFailed(true)
        });
      } else if (typeof wallpaper.previewUrl === 'string') {
        media = h('img', {
          ref: mediaRef,
          className: PREFIX + '-media',
          src: wallpaper.previewUrl,
          alt: '',
          draggable: false,
          decoding: 'async',
          'aria-hidden': 'true',
          style: mediaStyle
        });
      }

      return h('div', { className: PREFIX + '-layer', 'data-wallpaper-engine': '', 'aria-hidden': 'true' }, media);
    }

    /**
     * Always-mounted controller in `shell.overlay`: loads the catalog and
     * portals the layer into the Conversation panel.
     * @returns {import('react').ReactElement | null} style and portal nodes.
     */
    function BackgroundController() {
      const snapshot = useStore();
      const panel = useConversationPanel();
      React.useEffect(() => {
        if (state.catalog.status === 'idle') void loadCatalog(false);
      }, []);
      const prefs = snapshot.prefs;
      const selected = prefs.wallpaperId === '' ? null : snapshot.catalog.wallpapers.find((entry) => entry.id === prefs.wallpaperId) ?? null;
      const active = prefs.enabled && selected !== null;
      return h(
        React.Fragment,
        null,
        h('style', { key: 'rules' }, BACKDROP_CSS),
        active && panel !== null
          ? ReactDOM.createPortal(h(WallpaperLayer, { key: selected.id, wallpaper: selected, prefs }), panel)
          : null
      );
    }
    //#endregion

    //#region settings page
    /** Page styles, rendered as an element so unmounting removes them. */
    const PAGE_CSS =
      '.' + PREFIX + '-page{max-width:760px;color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:14px}' +
      '.' + PREFIX + '-heading{margin:0;font-size:18px;font-weight:600;line-height:26px}' +
      '.' + PREFIX + '-intro{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}' +
      '.' + PREFIX + '-status{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);font-size:13px;line-height:20px}' +
      '.' + PREFIX + '-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--dsw-alias-state-idle-primary)}' +
      '.' + PREFIX + '-dot[data-state=ready]{background:var(--dsw-alias-state-success-primary)}' +
      '.' + PREFIX + '-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}' +
      '.' + PREFIX + '-dot[data-state=loading]{background:var(--dsw-alias-state-warn-primary)}' +
      '.' + PREFIX + '-statusText{flex:1 1 auto;min-width:0}' +
      '.' + PREFIX + '-statusMeta{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;overflow-wrap:anywhere}' +
      '.' + PREFIX + '-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:34px;padding:0 13px;border:none;border-radius:var(--dsw-radius-md);font:inherit;font-size:13px;line-height:20px;cursor:pointer;color:var(--dsw-alias-label-primary);background:transparent;white-space:nowrap}' +
      '.' + PREFIX + '-btn:disabled{opacity:.4;cursor:not-allowed}' +
      '.' + PREFIX + '-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}' +
      '.' + PREFIX + '-btnSecondary{border:.5px solid var(--dsw-alias-border-l3)}' +
      '.' + PREFIX + '-btnSecondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}' +
      '.' + PREFIX + '-sectionTitle{margin:2px 0 0;font-size:14px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}' +
      '.' + PREFIX + '-toolbar{display:flex;align-items:center;gap:10px}' +
      '.' + PREFIX + '-search{box-sizing:border-box;flex:1 1 auto;min-width:0;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}' +
      '.' + PREFIX + '-search::placeholder{color:var(--dsw-alias-label-tertiary)}' +
      '.' + PREFIX + '-search:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}' +
      '.' + PREFIX + '-count{flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}' +
      '.' + PREFIX + '-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px;max-height:352px;overflow:auto;padding:2px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);scrollbar-gutter:stable}' +
      '.' + PREFIX + '-card{position:relative;display:flex;flex-direction:column;gap:0;padding:0;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);overflow:hidden;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;font:inherit}' +
      '.' + PREFIX + '-card:hover{border-color:var(--dsw-alias-border-l3)}' +
      '.' + PREFIX + '-card:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}' +
      '.' + PREFIX + '-cardActive{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary) inset}' +
      '.' + PREFIX + '-cardThumb{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;background:var(--dsw-alias-bg-layer-2)}' +
      '.' + PREFIX + '-cardEmpty{display:grid;place-items:center;width:100%;aspect-ratio:16/9;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:11px}' +
      '.' + PREFIX + '-cardBody{display:flex;flex-direction:column;gap:2px;padding:7px 8px 8px;min-width:0}' +
      '.' + PREFIX + '-cardName{font-size:12px;line-height:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}' +
      '.' + PREFIX + '-cardMeta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary)}' +
      '.' + PREFIX + '-cardTags{font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.' + PREFIX + '-tags{display:flex;flex-wrap:wrap;align-items:center;gap:6px}' +
      '.' + PREFIX + '-tagsLabel{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-right:2px}' +
      '.' + PREFIX + '-tag{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l2);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}' +
      '.' + PREFIX + '-tag:hover{border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary)}' +
      '.' + PREFIX + '-tag:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}' +
      '.' + PREFIX + '-tagActive{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);color:var(--dsw-alias-label-primary)}' +
      '.' + PREFIX + '-tagCount{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}' +
      '.' + PREFIX + '-record{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}' +
      '.' + PREFIX + '-recordBody{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 auto}' +
      '.' + PREFIX + '-recordProgress{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary)}' +
      '.' + PREFIX + '-badge{padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:15px;white-space:nowrap}' +
      '.' + PREFIX + '-selected{display:flex;align-items:center;gap:14px;padding:12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}' +
      '.' + PREFIX + '-selectedThumb{flex:none;width:150px;aspect-ratio:16/9;border-radius:var(--dsw-radius-sm);overflow:hidden;background:var(--dsw-alias-bg-layer-2)}' +
      '.' + PREFIX + '-selectedImg{display:block;width:100%;height:100%;object-fit:cover}' +
      '.' + PREFIX + '-selectedBody{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:4px}' +
      '.' + PREFIX + '-selectedTitle{font-size:14px;font-weight:600;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.' + PREFIX + '-selectedMeta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}' +
      '.' + PREFIX + '-empty{padding:18px 16px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;text-align:center}' +
      '.' + PREFIX + '-options{display:flex;flex-direction:column}' +
      '.' + PREFIX + '-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:14px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}' +
      '.' + PREFIX + '-row:last-child{border-bottom:none}' +
      '.' + PREFIX + '-rowText{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1 1 auto;padding-right:32px}' +
      '.' + PREFIX + '-rowTitle{font-size:14px;line-height:20px}' +
      '.' + PREFIX + '-rowDesc{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}' +
      '.' + PREFIX + '-rowDisabled{opacity:.45}' +
      '.' + PREFIX + '-control{display:inline-flex;align-items:center;gap:9px;flex:none}' +
      '.' + PREFIX + '-slider{width:190px;height:20px;margin:0;cursor:pointer;accent-color:var(--dsw-alias-brand-primary)}' +
      '.' + PREFIX + '-slider:disabled{cursor:not-allowed;opacity:.4}' +
      '.' + PREFIX + '-slider:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:4px;border-radius:var(--dsw-radius-sm)}' +
      '.' + PREFIX + '-value{min-width:46px;text-align:right;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}' +
      '.' + PREFIX + '-seg{display:inline-flex;align-items:center;padding:2px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);gap:2px}' +
      '.' + PREFIX + '-segBtn{box-sizing:border-box;height:28px;padding:0 10px;border:none;border-radius:calc(var(--dsw-radius-md) - 2px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}' +
      '.' + PREFIX + '-segBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}' +
      '.' + PREFIX + '-segBtn:disabled{cursor:not-allowed;opacity:.4}' +
      '.' + PREFIX + '-segBtnActive{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 .5px var(--dsw-alias-border-l3)}' +
      '.' + PREFIX + '-segBtn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}' +
      '.' + PREFIX + '-switch{box-sizing:border-box;position:relative;flex:none;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer;display:inline-flex;align-items:center}' +
      '.' + PREFIX + '-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}' +
      '.' + PREFIX + '-switch:disabled{cursor:not-allowed;opacity:.4}' +
      '.' + PREFIX + '-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}' +
      '.' + PREFIX + '-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground);transition:transform .12s ease}' +
      '.' + PREFIX + '-switch[aria-checked=true] .' + PREFIX + '-thumb{transform:translateX(16px)}' +
      '.' + PREFIX + '-switch[aria-checked=false] .' + PREFIX + '-thumb{background:var(--dsw-alias-switch-thumb)}' +
      '.' + PREFIX + '-anchor{display:grid;grid-template-columns:repeat(3,22px);grid-template-rows:repeat(3,22px);gap:2px;padding:2px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}' +
      '.' + PREFIX + '-anchorBtn{display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:calc(var(--dsw-radius-sm) - 1px);background:transparent;cursor:pointer}' +
      '.' + PREFIX + '-anchorBtn:disabled{cursor:not-allowed;opacity:.4}' +
      '.' + PREFIX + '-anchorBtn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:0}' +
      '.' + PREFIX + '-anchorDot{display:block;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}' +
      '.' + PREFIX + '-anchorBtn[aria-pressed=true]{background:var(--dsw-alias-bg-base)}' +
      '.' + PREFIX + '-anchorBtn[aria-pressed=true] .' + PREFIX + '-anchorDot{width:9px;height:9px;background:var(--dsw-alias-brand-primary)}' +
      '.' + PREFIX + '-notice{margin:0;padding:9px 12px;border-radius:var(--dsw-radius-md);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent)}' +
      '.' + PREFIX + '-error{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary)}' +
      '.' + PREFIX + '-footnote{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}' +
      '.' + PREFIX + '-mono{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}' +
      '@media (max-width:640px){.' + PREFIX + '-row{flex-direction:column;align-items:flex-start;gap:10px}.' + PREFIX + '-rowText{padding-right:0}.' + PREFIX + '-slider{width:170px}.' + PREFIX + '-selected{flex-direction:column;align-items:stretch}.' + PREFIX + '-selectedThumb{width:100%}.' + PREFIX + '-record{flex-direction:column;align-items:stretch}}' +
      '@media (prefers-reduced-motion:reduce){.' + PREFIX + '-thumb{transition:none}}';

    /**
     * One settings row with a title, a description, and a control.
     * @param {{ title: string, desc: string, disabled?: boolean, children?: any }} props - row content.
     * @returns {import('react').ReactElement} the row.
     */
    function SettingRow(props) {
      return h(
        'div',
        { className: PREFIX + '-row' + (props.disabled ? ' ' + PREFIX + '-rowDisabled' : '') },
        h(
          'div',
          { className: PREFIX + '-rowText' },
          h('div', { className: PREFIX + '-rowTitle' }, props.title),
          h('div', { className: PREFIX + '-rowDesc' }, props.desc)
        ),
        h('div', { className: PREFIX + '-control' }, props.children)
      );
    }

    /**
     * Accessible switch matching the host's own control.
     * @param {{ checked: boolean, onChange: (next: boolean) => void, label: string, disabled?: boolean }} props - switch props.
     * @returns {import('react').ReactElement} the switch.
     */
    function Toggle(props) {
      return h(
        'button',
        {
          type: 'button',
          className: PREFIX + '-switch',
          role: 'switch',
          'aria-checked': props.checked ? 'true' : 'false',
          'aria-label': props.label,
          disabled: props.disabled === true,
          onClick: () => props.onChange(!props.checked)
        },
        h('span', { className: PREFIX + '-thumb' })
      );
    }

    /**
     * Range input with a value readout.
     * @param {{ label: string, value: number, min: number, max: number, step: number, disabled?: boolean, format: (value: number) => string, onChange: (value: number) => void }} props - slider props.
     * @returns {import('react').ReactElement} the slider.
     */
    function Slider(props) {
      return h(
        'div',
        { className: PREFIX + '-control' },
        h('input', {
          className: PREFIX + '-slider',
          type: 'range',
          min: props.min,
          max: props.max,
          step: props.step,
          value: props.value,
          disabled: props.disabled === true,
          'aria-label': props.label,
          onChange: (event) => props.onChange(Number(event.target.value))
        }),
        h('span', { className: PREFIX + '-value' }, props.format(props.value))
      );
    }

    /**
     * Segmented choice used for the fit mode.
     * @param {{ label: string, value: string, options: Array<{value: string, label: string}>, disabled?: boolean, onChange: (value: string) => void }} props - segmented props.
     * @returns {import('react').ReactElement} the control.
     */
    function Segmented(props) {
      return h(
        'div',
        { className: PREFIX + '-seg', role: 'group', 'aria-label': props.label },
        props.options.map((option) =>
          h(
            'button',
            {
              key: option.value,
              type: 'button',
              className: PREFIX + '-segBtn' + (option.value === props.value ? ' ' + PREFIX + '-segBtnActive' : ''),
              'aria-pressed': option.value === props.value ? 'true' : 'false',
              disabled: props.disabled === true,
              onClick: () => props.onChange(option.value)
            },
            option.label
          )
        )
      );
    }

    /**
     * Nine-point alignment picker.
     * @param {{ t: (key: string) => string, value: string, disabled?: boolean, onChange: (value: string) => void }} props - anchor props.
     * @returns {import('react').ReactElement} the control.
     */
    function AnchorGrid(props) {
      return h(
        'div',
        { className: PREFIX + '-anchor', role: 'group', 'aria-label': props.t('anchorTitle') },
        ANCHOR_VALUES.map(([value, labelKey]) =>
          h(
            'button',
            {
              key: value,
              type: 'button',
              className: PREFIX + '-anchorBtn',
              'aria-label': props.t(labelKey),
              'aria-pressed': props.value === value ? 'true' : 'false',
              title: props.t(labelKey),
              disabled: props.disabled === true,
              onClick: () => props.onChange(value)
            },
            h('span', { className: PREFIX + '-anchorDot' })
          )
        )
      );
    }

    /**
     * One gallery card.
     * @param {{ t: (key: string) => string, wallpaper: any, active: boolean, onSelect: (wallpaper: any) => void }} props - card props.
     * @returns {import('react').ReactElement} the card.
     */
    function WallpaperCard(props) {
      const { t, wallpaper, active } = props;
      const thumb =
        typeof wallpaper.previewUrl === 'string'
          ? h('img', { className: PREFIX + '-cardThumb', src: wallpaper.previewUrl, alt: '', loading: 'lazy', decoding: 'async' })
          : h('span', { className: PREFIX + '-cardEmpty' }, t('noPreview'));
      return h(
        'button',
        {
          type: 'button',
          className: PREFIX + '-card' + (active ? ' ' + PREFIX + '-cardActive' : ''),
          title: wallpaper.title,
          'aria-pressed': active ? 'true' : 'false',
          onClick: () => props.onSelect(wallpaper)
        },
        thumb,
        h(
          'span',
          { className: PREFIX + '-cardBody' },
          h('span', { className: PREFIX + '-cardName' }, wallpaper.title),
          Array.isArray(wallpaper.tags) && wallpaper.tags.length > 0
            ? h('span', { className: PREFIX + '-cardTags' }, wallpaper.tags.slice(0, 2).map((tag) => '#' + tag).join(' '))
            : null,
          h(
            'span',
            { className: PREFIX + '-cardMeta' },
            h('span', { className: PREFIX + '-badge' }, kindLabel(wallpaper, t)),
            props.isCurrent === true ? h('span', { className: PREFIX + '-badge' }, t('currentBadge')) : null,
            wallpaper.kind === 'scene'
              ? h(
                  'span',
                  { className: PREFIX + '-badge' },
                  typeof wallpaper.sceneVideoUrl === 'string' ? t('sceneReady') : t('sceneNeedsCapture')
                )
              : wallpaper.kind === 'web'
                ? h('span', { className: PREFIX + '-badge' }, t('webLive'))
                : wallpaper.kind === 'video' || wallpaper.animatedPreview === true
                  ? h('span', { className: PREFIX + '-badge' }, t('animatedBadge'))
                  : h('span', { className: PREFIX + '-badge' }, t('staticBadge'))
          )
        )
      );
    }

    /**
     * The Settings page.
     * @param {{ t?: (key: string) => string }} props - slot props.
     * @returns {import('react').ReactElement} the page.
     */
    function WallpaperSettingsPage(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key;
      const snapshot = useStore();
      const prefs = snapshot.prefs;
      const catalog = snapshot.catalog;
      const wallpapers = catalog.wallpapers;
      const selected = prefs.wallpaperId === '' ? null : wallpapers.find((entry) => entry.id === prefs.wallpaperId) ?? null;
      const [query, setQuery] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [activeTags, setActiveTags] = React.useState([]);

      const tagCounts = React.useMemo(() => {
        const counts = new Map();
        for (const wallpaper of wallpapers) {
          for (const tag of Array.isArray(wallpaper.tags) ? wallpaper.tags : []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
        return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
      }, [wallpapers]);

      React.useEffect(() => {
        setActiveTags((previous) =>
          previous.filter((tag) => wallpapers.some((wallpaper) => Array.isArray(wallpaper.tags) && wallpaper.tags.includes(tag)))
        );
      }, [wallpapers]);

      const filtered = React.useMemo(() => {
        const needle = query.trim().toLowerCase();
        return wallpapers.filter((wallpaper) => {
          if (
            activeTags.length > 0 &&
            !activeTags.every((tag) => Array.isArray(wallpaper.tags) && wallpaper.tags.includes(tag))
          ) {
            return false;
          }
          if (needle === '') return true;
          if (wallpaper.title.toLowerCase().includes(needle)) return true;
          if (wallpaper.type.toLowerCase().includes(needle)) return true;
          return Array.isArray(wallpaper.tags) && wallpaper.tags.some((tag) => String(tag).toLowerCase().includes(needle));
        });
      }, [query, wallpapers, activeTags]);

      const toggleTag = (tag) => {
        setActiveTags((previous) => (previous.includes(tag) ? previous.filter((item) => item !== tag) : [...previous, tag]));
      };

      const refresh = () => {
        setBusy(true);
        void loadCatalog(true).finally(() => setBusy(false));
      };

      const select = (wallpaper) => {
        commit({ wallpaperId: wallpaper.id, enabled: true });
      };

      const loading = catalog.status === 'idle' || catalog.status === 'loading';
      const currentIds =
        catalog.engine !== null && catalog.engine !== undefined && Array.isArray(catalog.engine.currentWallpaperIds)
          ? catalog.engine.currentWallpaperIds
          : [];
      const engineLocation =
        catalog.engine !== null && catalog.engine !== undefined && Array.isArray(catalog.engine.projectRoots) && catalog.engine.projectRoots.length > 0
          ? String(catalog.engine.projectRoots[0])
          : '';

      const statusDotState = loading ? 'loading' : catalog.status === 'error' ? 'error' : (catalog.engine && catalog.engine.installed) ? 'ready' : 'idle';
      const statusText = loading
        ? t('detecting')
        : catalog.status === 'error'
          ? t('errorCatalog') + ' ' + catalog.error
          : catalog.engine !== null && catalog.engine !== undefined && catalog.engine.installed
            ? t('detected') + ' · ' + t('countPrefix') + ' ' + wallpapers.length + ' ' + t('countUnit')
            : t('missing');

      const status = h(
        'div',
        { className: PREFIX + '-status' },
        h('span', { className: PREFIX + '-dot', 'data-state': statusDotState }),
        h(
          'div',
          { className: PREFIX + '-statusText' },
          h('div', null, statusText),
          engineLocation === '' ? null : h('div', { className: PREFIX + '-statusMeta ' + PREFIX + '-mono' }, t('locationLabel') + ': ' + engineLocation)
        ),
        h(
          'button',
          { type: 'button', className: PREFIX + '-btn ' + PREFIX + '-btnSecondary', onClick: refresh, disabled: busy },
          busy ? t('refreshing') : t('refresh')
        )
      );

      const scanErrors =
        Array.isArray(catalog.errors) && catalog.errors.length > 0
          ? h('p', { className: PREFIX + '-error' }, t('scanError') + ' ' + catalog.errors.map((error) => error.path).join(', '))
          : null;

      const selectedBlock =
        selected === null
          ? h('p', { className: PREFIX + '-empty' }, t('noSelection'))
          : h(
              'div',
              { className: PREFIX + '-selected' },
              h(
                'div',
                { className: PREFIX + '-selectedThumb' },
                typeof selected.previewUrl === 'string'
                  ? h('img', { className: PREFIX + '-selectedImg', src: selected.previewUrl, alt: '' })
                  : h('span', { className: PREFIX + '-cardEmpty' }, t('noPreview'))
              ),
              h(
                'div',
                { className: PREFIX + '-selectedBody' },
                h('div', { className: PREFIX + '-selectedTitle', title: selected.title }, selected.title),
                h(
                  'div',
                  { className: PREFIX + '-selectedMeta' },
                  h('span', { className: PREFIX + '-badge' }, kindLabel(selected, t)),
                  h('span', { className: PREFIX + '-badge' }, selected.source === 'workshop' ? t('sourceWorkshop') : t('sourceLocal')),
                  currentIds.includes(selected.id) ? h('span', { className: PREFIX + '-badge' }, t('currentBadge')) : null,
                  selected.kind === 'scene'
                    ? h(
                        'span',
                        { className: PREFIX + '-badge' },
                        typeof selected.sceneVideoUrl === 'string' ? t('sceneReady') : t('sceneNeedsCapture')
                      )
                    : selected.kind === 'web'
                      ? h('span', { className: PREFIX + '-badge' }, t('webLive'))
                      : selected.animatedPreview === true || selected.kind === 'video'
                        ? h('span', { className: PREFIX + '-badge' }, t('animatedBadge'))
                        : null,
                  Array.isArray(selected.tags) && selected.tags.length > 0
                    ? h('span', { className: PREFIX + '-rowDesc' }, selected.tags.slice(0, 4).join(' · '))
                    : null
                )
              ),
              h(Toggle, {
                checked: prefs.enabled,
                label: t('enabledTitle'),
                onChange: (next) => commit({ enabled: next })
              })
            );

      const sceneJob = snapshot.sceneJob;
      const sceneBusy = sceneJob !== null && (sceneJob.state === 'recording' || sceneJob.state === 'starting');
      const sceneJobForSelected = sceneJob !== null && selected !== null && sceneJob.id === selected.id ? sceneJob : null;
      const sceneCached = selected !== null && typeof selected.sceneVideoUrl === 'string';

      const globalRecordNotice =
        sceneBusy && sceneJobForSelected === null ? h('p', { className: PREFIX + '-notice', role: 'status' }, t('sceneBusy')) : null;

      const sceneCard =
        selected !== null && selected.kind === 'scene'
          ? h(
              'div',
              { className: PREFIX + '-record' },
              h(
                'div',
                { className: PREFIX + '-recordBody' },
                h('div', { className: PREFIX + '-rowTitle' }, sceneCached ? t('sceneCachedTitle') : t('sceneRecordTitle')),
                h('div', { className: PREFIX + '-rowDesc' }, sceneCached ? t('sceneCachedDesc') : t('sceneRecordDesc')),
                sceneJobForSelected !== null && sceneJobForSelected.state === 'error'
                  ? h('div', { className: PREFIX + '-error' }, sceneErrorText(sceneJobForSelected, t))
                  : null,
                sceneBusy && sceneJobForSelected !== null
                  ? h('div', { className: PREFIX + '-recordProgress' }, t('sceneRecording'))
                  : null
              ),
              h(
                'div',
                { className: PREFIX + '-control' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: PREFIX + '-btn ' + PREFIX + '-btnSecondary',
                    disabled: sceneBusy,
                    onClick: () => {
                      const confirm =
                        typeof globalThis.confirm === 'function' ? globalThis.confirm(t('sceneRecordConfirm')) : true;
                      if (confirm) void startSceneRecord(selected);
                    }
                  },
                  sceneCached ? t('sceneRerecord') : t('sceneRecordStart')
                )
              )
            )
          : null;

      const webNote =
        selected !== null && selected.kind === 'web'
          ? h('p', { className: PREFIX + '-footnote' }, typeof selected.webUrl === 'string' ? t('webNote') : t('webUnavailable'))
          : null;

      const fitOptions = [
        { value: 'cover', label: t('fitCover') },
        { value: 'contain', label: t('fitContain') },
        { value: 'fill', label: t('fitStretch') },
        { value: 'none', label: t('fitOriginal') }
      ];
      const disabled = selected === null;
      const isVideo = selected !== null && selected.kind === 'video';
      const isWeb = selected !== null && selected.kind === 'web';

      const options = h(
        'div',
        { className: PREFIX + '-options' },
        h(
          SettingRow,
          { title: t('enabledTitle'), desc: t('enabledDesc'), disabled },
          h(Toggle, { checked: prefs.enabled, label: t('enabledTitle'), disabled, onChange: (next) => commit({ enabled: next }) })
        ),
        h(
          SettingRow,
          { title: t('opacityTitle'), desc: t('opacityDesc'), disabled },
          h(Slider, {
            label: t('opacityTitle'),
            value: Math.round(prefs.opacity * 100),
            min: 0,
            max: 100,
            step: 1,
            disabled,
            format: (value) => Math.round(value) + '%',
            onChange: (value) => commit({ opacity: value / 100 })
          })
        ),
        h(
          SettingRow,
          { title: t('fitTitle'), desc: isWeb ? t('webFitNote') : t('fitDesc'), disabled: disabled || isWeb },
          h(Segmented, { label: t('fitTitle'), value: prefs.fit, options: fitOptions, disabled: disabled || isWeb, onChange: (value) => commit({ fit: value }) })
        ),
        h(
          SettingRow,
          { title: t('zoomTitle'), desc: t('zoomDesc'), disabled },
          h(Slider, {
            label: t('zoomTitle'),
            value: Math.round(prefs.zoom * 100),
            min: 50,
            max: 250,
            step: 5,
            disabled,
            format: (value) => Math.round(value) + '%',
            onChange: (value) => commit({ zoom: value / 100 })
          })
        ),
        h(
          SettingRow,
          { title: t('anchorTitle'), desc: t('anchorDesc'), disabled: disabled || isWeb },
          h(AnchorGrid, { t, value: prefs.anchor, disabled: disabled || isWeb, onChange: (value) => commit({ anchor: value }) })
        ),
        h(
          SettingRow,
          { title: t('parallaxTitle'), desc: t('parallaxDesc'), disabled },
          h(Toggle, { checked: prefs.parallax, label: t('parallaxTitle'), disabled, onChange: (next) => commit({ parallax: next }) })
        ),
        h(
          SettingRow,
          { title: t('blurTitle'), desc: t('blurDesc'), disabled },
          h(Slider, {
            label: t('blurTitle'),
            value: prefs.blur,
            min: 0,
            max: 24,
            step: 1,
            disabled,
            format: (value) => Math.round(value) + ' px',
            onChange: (value) => commit({ blur: value })
          })
        ),
        h(
          SettingRow,
          { title: t('brightnessTitle'), desc: t('brightnessDesc'), disabled },
          h(Slider, {
            label: t('brightnessTitle'),
            value: Math.round(prefs.brightness * 100),
            min: 40,
            max: 180,
            step: 5,
            disabled,
            format: (value) => Math.round(value) + '%',
            onChange: (value) => commit({ brightness: value / 100 })
          })
        ),
        isVideo
          ? h(
              SettingRow,
              { title: t('rateTitle'), desc: t('rateDesc') },
              h(Slider, {
                label: t('rateTitle'),
                value: prefs.rate,
                min: 0.25,
                max: 2,
                step: 0.05,
                format: (value) => formatRate(value),
                onChange: (value) => commit({ rate: value })
              })
            )
          : null,
        isVideo
          ? h(
              SettingRow,
              { title: t('volumeTitle'), desc: t('volumeDesc') },
              h(Slider, {
                label: t('volumeTitle'),
                value: prefs.volume,
                min: 0,
                max: 100,
                step: 1,
                format: (value) => Math.round(value) + '%',
                onChange: (value) => commit({ volume: value })
              })
            )
          : null
      );

      const fallbackNotice =
        selected !== null && snapshot.mediaFailureId === selected.id
          ? h('p', { className: PREFIX + '-notice', role: 'status' }, t('mediaFallback'))
          : null;

      return h(
        React.Fragment,
        null,
        h('style', { key: 'styles' }, PAGE_CSS),
        h(
          'div',
          { key: 'page', className: PREFIX + '-page' },
          h('h2', { className: PREFIX + '-heading' }, t('title')),
          h('p', { className: PREFIX + '-intro' }, t('intro')),
          status,
          scanErrors,
          h('h3', { className: PREFIX + '-sectionTitle' }, t('selectedTitle')),
          selectedBlock,
          sceneCard,
          webNote,
          globalRecordNotice,
          fallbackNotice,
          h('h3', { className: PREFIX + '-sectionTitle' }, t('galleryTitle')),
          h(
            'div',
            { className: PREFIX + '-toolbar' },
            h('input', {
              className: PREFIX + '-search',
              type: 'search',
              value: query,
              placeholder: t('searchPlaceholder'),
              'aria-label': t('searchPlaceholder'),
              onChange: (event) => setQuery(event.target.value)
            }),
            h('span', { className: PREFIX + '-count' }, filtered.length + ' / ' + wallpapers.length)
          ),
          tagCounts.length === 0
            ? null
            : h(
                'div',
                { className: PREFIX + '-tags', role: 'group', 'aria-label': t('tagsFilter') },
                h('span', { className: PREFIX + '-tagsLabel' }, t('tagsFilter')),
                h(
                  'button',
                  {
                    type: 'button',
                    className: PREFIX + '-tag' + (activeTags.length === 0 ? ' ' + PREFIX + '-tagActive' : ''),
                    'aria-pressed': activeTags.length === 0 ? 'true' : 'false',
                    onClick: () => setActiveTags([])
                  },
                  t('tagsAll')
                ),
                tagCounts.map(([tag, count]) =>
                  h(
                    'button',
                    {
                      key: tag,
                      type: 'button',
                      className: PREFIX + '-tag' + (activeTags.includes(tag) ? ' ' + PREFIX + '-tagActive' : ''),
                      'aria-pressed': activeTags.includes(tag) ? 'true' : 'false',
                      onClick: () => toggleTag(tag)
                    },
                    tag,
                    h('span', { className: PREFIX + '-tagCount' }, String(count))
                  )
                )
              ),
          filtered.length === 0
            ? h('p', { className: PREFIX + '-empty' }, t('emptyGallery'))
            : h(
                'div',
                { className: PREFIX + '-gallery' },
                filtered.map((wallpaper) =>
                  h(WallpaperCard, {
                    key: wallpaper.id,
                    t,
                    wallpaper,
                    active: wallpaper.id === prefs.wallpaperId,
                    isCurrent: currentIds.includes(wallpaper.id),
                    onSelect: select
                  })
                )
              ),
          h('h3', { className: PREFIX + '-sectionTitle' }, t('optionsTitle')),
          options,
          h('p', { className: PREFIX + '-footnote' }, t('staticNote')),
          h('p', { className: PREFIX + '-footnote' }, t('footnote'))
        )
      );
    }
    //#endregion

    /**
     * Client plugin body: shared dictionary, backdrop controller, settings page.
     * @param {import('@deepseek-ai/cordis').Context} ctx - browser plugin context.
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(
        () =>
          ctx.locale.register(NS, {
            zh,
            en
          }),
        'wallpaper-engine: settings dictionaries'
      );
      // `shell.overlay` is mounted for the whole page lifetime, so the catalog
      // loads and the backdrop stays live before Settings is ever opened.
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            name: 'shell.overlay',
            id: 'wallpaper-engine-backdrop',
            order: 140
          },
          BackgroundController
        )
      );
      ctx.slots.inject('settings.section', () =>
        ctx.slots.register(
          {
            name: 'settings.section',
            id: 'wallpaper-engine',
            order: 17,
            label: () => t('nav'),
            locale: NS
          },
          WallpaperSettingsPage
        )
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply
    };
  }
});

# 壁纸引擎背景 · DSH Wallpaper Engine Background

把本机 Wallpaper Engine 已安装的壁纸用作 DeepSeek Harness 对话区域的动态背景，并提供类似壁纸引擎的显示选项。

## 功能

- 启动时自动定位 Steam 库中的 Wallpaper Engine，扫描创意工坊壁纸与本地项目。
- 首次启用会镜像桌面当前正在使用的壁纸（可随时更换）。
- **视频壁纸**直接播放，支持播放速度、音量、循环。
- **网页壁纸**在沙盒 iframe 中实时运行，页面和资源由本机认证路由提供。
- **场景壁纸**可用 Wallpaper Engine 一次性录制为高清循环视频（约 15 秒全屏占用），之后像视频一样播放。
- 支持按壁纸标签（Anime、Game、Nature…）筛选，可多选组合。
- 可调：不透明度、填充方式、缩放、九宫格对齐、鼠标视差、模糊、亮度。
- 壁纸文件只在本机读取，不会上传。

## 系统要求

- Windows（Wallpaper Engine 的 Steam 版，播放窗口需要桌面版）
- DeepSeek Harness >=0.2.1-rc.5 及以上
- 已通过 Steam 安装 Wallpaper Engine，并至少订阅一张壁纸
- 场景录制需要 ffmpeg 在 PATH 中，或通过 `FFMPEG_PATH` 指定；可用 `winget install Gyan.FFmpeg` 安装

## 安装

### 从本地文件夹安装（推荐给室友）

1. 解压发布包，得到 `dsh-wallpaper-background` 文件夹。
2. 打开 DSH 的插件页，选择「安装插件」，指向该文件夹（或使用 `file:` 加绝对路径）。
3. 如果没有自动加载，重启一次 DSH。
4. 打开 设置 → 壁纸引擎背景，选择壁纸并调整选项。

> 如果已安装过 `@local/dsh-wallpaper-engine`，请先移除它。两个包使用同一个插件行 id，只能安装其中一个。

### 从 npm 安装

在 DSH 的插件安装框中填入 `dsh-wallpaper-background@1.1.0`。

## 已知限制

- 场景壁纸不能由插件直接渲染；本插件通过 Wallpaper Engine 官方的“窗口内播放”能力录制一次高清循环。录制期间屏幕会被壁纸引擎全屏占用约 15 秒，循环可能带接缝，录制结果为静音视频。
- 网页壁纸运行在沙盒 iframe 中：没有同源 Cookie/localStorage，部分依赖这些能力的网页壁纸会降级；声音受浏览器自动播放策略限制。
- 「应用」类壁纸仍使用预览图；「图片」类使用原图。
- 视频编码（如部分 HEVC/MKV）若 Chromium 不支持，会自动回退到预览图。
- 不接受壁纸引擎内部的场景自定义属性，只暴露本插件自己的显示选项。
- 场景缓存位于 `~/.dsh/wallpaper-engine-cache/scenes/`，可手动删除以释放空间。

## 发布

### npm

```sh
npm login
npm publish --access public
```

或在包目录执行 `npm publish`。

### DSH 插件市场

1. 将 `market/index.json` 与 `market/icon.svg` 放到同一个 https 静态目录（索引地址不能发生重定向）。
2. DSH → 设置 → 插件 → Discover → 索引源，添加该 `index.json` 的 URL。
3. 搜索 “Wallpaper Engine” 即可安装。

使用 Git 源时，把 `market/index.git.template.json` 中的仓库地址、40 位 commit 与包目录替换好，再重命名为 `index.json` 托管。

## License

MIT
